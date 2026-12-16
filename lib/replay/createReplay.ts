import "server-only";

import { IngestError, ingestPr, readPrHead, type IngestErrorCode } from "@/lib/github/ingest";
import { parsePrUrl, type PrRef } from "@/lib/github/parsePrUrl";
import type { Plan } from "@/lib/planner/planSchema";
import {
  PLANNER_DEADLINE_MS,
  PLANNER_ERROR_MESSAGES,
  PlannerError,
  planWithClaude,
  type PlanResult,
} from "@/lib/planner/plan";
import { buildPlannerPrompt, promptBytes } from "@/lib/planner/prompt";
import { planningScope } from "@/lib/planner/scope";
import { buildReplay, hasPlannedChapters } from "@/lib/planner/validate";
import { DEMO_MODE_MESSAGE, REPLAY_ERROR_STATUS, type CreateReplayResponse, type ReplayErrorCode } from "./api";
import { replayId, type Ingestion, type PrMeta } from "./schema";
import { SingleFlight, dailyLimitFromEnv, getReplayStore, type ReplayStore } from "./store";

/**
 * Size cap, checked before any Claude call. Lines count only NON-filler hunks: filler bodies never
 * reach the model, so a 20,000-line lockfile bump next to a small change is still replayable.
 * Files count every changed file, filler included (they are all listed in the prompt).
 */
export const MAX_PLANNED_LINES = 6_000;
export const MAX_CHANGED_FILES = 300;
/**
 * Most non-filler hunks. The model lists every hunk id in its answer; past this, the ids, the copy
 * and the thinking may not fit in PLANNER_MAX_TOKENS. A 6,000-line PR usually has a few hundred.
 */
export const MAX_PLANNED_HUNKS = 1_000;
/**
 * Most UTF-8 bytes in the planner prompt. A token always covers at least one byte, so a prompt
 * under this stays far inside claude-opus-5-5's 1M-token context whatever it holds (long lines,
 * minified code the filler rules missed, base64), and the input cost of one call stays bounded.
 */
export const MAX_PROMPT_BYTES = 500_000;

/**
 * Time budget of one request, from its first GitHub call to its answer. The route's maxDuration
 * is 300 s; past it Vercel stops the function with a non-JSON 504, after Claude was paid for.
 */
export const REQUEST_BUDGET_MS = 285_000;
/** Kept free after the Claude call for the cache write and the lock release (10 s Redis timeout each). */
export const AFTER_PLAN_RESERVE_MS = 20_000;
/** A Claude call isn't started (or paid for) with less time than this left: it would likely time out. */
export const MIN_PLANNER_MS = 60_000;
/** How often a request waiting on another request's plan looks for the replay. */
export const PLAN_POLL_MS = 2_000;

/** Model id recorded on a replay that needed no planning (nothing but filler changed). */
export const NO_PLANNER_MODEL = "none";

const n = (value: number) => value.toLocaleString("en-US");
const kb = (bytes: number) => n(Math.ceil(bytes / 1000));

const github = (code: IngestErrorCode) => new IngestError(code).message;

const SIZE_LIMIT = `The limit is ${n(MAX_PLANNED_LINES)} lines or ${n(MAX_CHANGED_FILES)} files.`;

/**
 * Default friendly message per code. GitHub and planner failures reuse their own module's wording;
 * a size error from the cap carries the PR's numbers instead (see checkSize).
 */
export const REPLAY_ERROR_MESSAGES: Record<ReplayErrorCode, string> = {
  invalid_url: "Paste a GitHub pull request link, like https://github.com/owner/repo/pull/123.",
  not_found: github("not_found"),
  rate_limited: github("rate_limited"),
  unauthorized: github("unauthorized"),
  github_unavailable: github("github_unavailable"),
  too_large: `This PR is too big to replay. ${SIZE_LIMIT}`,
  daily_limit: "Today's new replays are used up. Try again after midnight UTC; replays already made still load.",
  refused: PLANNER_ERROR_MESSAGES.refused,
  planner_failed: PLANNER_ERROR_MESSAGES.planner_failed,
  demo_mode: DEMO_MODE_MESSAGE,
};

/** planner_failed, when another request held the planning lock and no replay came of it in time. */
export const BUSY_MESSAGE = "Someone else is replaying this PR right now and it isn't ready yet. Try again in a minute.";

/** A failure of POST /api/replays: a contract error code and a short, friendly message. */
export class ReplayError extends Error {
  readonly code: ReplayErrorCode;

  constructor(code: ReplayErrorCode, message: string = REPLAY_ERROR_MESSAGES[code], options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = "ReplayError";
    this.code = code;
  }

  get status(): number {
    return REPLAY_ERROR_STATUS[this.code];
  }
}

export interface CreateReplayDeps {
  /** One GitHub call: the PR's metadata (canonical owner/repo, head SHA, file count). */
  head: (ref: PrRef) => Promise<PrMeta>;
  /** The whole PR (every file page). Only read on a cache miss under the file cap. */
  ingest: (ref: PrRef) => Promise<Ingestion>;
  /** `timeoutMs` is what is left of the request's budget for the call. */
  planner: (ingestion: Ingestion, options: { timeoutMs: number }) => Promise<PlanResult>;
  store: ReplayStore;
  now: () => Date;
  /** New (planned) replays allowed per UTC day. */
  dailyLimit: number;
  /** Shares one planning run between concurrent requests for the same replay id. */
  flights: SingleFlight<CreateReplayResponse>;
  /** Waits between looks at another request's plan. */
  sleep: (ms: number) => Promise<void>;
}

const sharedFlights = new SingleFlight<CreateReplayResponse>();

/** Fills in the real GitHub, Claude, store, clock and env limit for anything not injected. */
function resolveDeps(overrides: Partial<CreateReplayDeps>): CreateReplayDeps {
  return {
    head: overrides.head ?? ((ref) => readPrHead(ref)),
    ingest: overrides.ingest ?? ((ref) => ingestPr(ref)),
    planner: overrides.planner ?? ((ingestion, options) => planWithClaude(ingestion, options)),
    store: overrides.store ?? getReplayStore(),
    now: overrides.now ?? (() => new Date()),
    dailyLimit: overrides.dailyLimit ?? dailyLimitFromEnv(),
    flights: overrides.flights ?? sharedFlights,
    sleep: overrides.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  };
}

function log(event: string, fields: Record<string, unknown>): void {
  console.error(`[replays] ${event}`, JSON.stringify(fields));
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : typeof err);

/** Runs a GitHub read and turns its failures into ReplayErrors. */
async function fromGitHub<T>(ref: PrRef, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    // IngestError codes map 1:1 onto the API's codes, and their messages are already friendly.
    if (err instanceof IngestError) throw new ReplayError(err.code, err.message, { cause: err });
    log("github read failed", { ref, error: err instanceof Error ? err.name : typeof err });
    throw new ReplayError("github_unavailable", undefined, { cause: err });
  }
}

/** The file cap from the PR's metadata alone, so a huge PR is turned down before its file pages are read. */
function checkFileCount(head: PrMeta): void {
  if (head.changedFiles <= MAX_CHANGED_FILES) return;
  const message = `This PR is too big to replay: ${n(head.changedFiles)} changed files. ${SIZE_LIMIT}`;
  throw new ReplayError("too_large", message);
}

/**
 * Throws too_large when the PR is over the size cap, or when what Claude would have to read or
 * write doesn't fit in one call. Nothing is ever cut to make it fit. Pure: no I/O, no Claude.
 */
export function checkSize(ingestion: Ingestion): void {
  const scope = planningScope(ingestion);
  const files = ingestion.files.length;
  if (scope.lines > MAX_PLANNED_LINES || files > MAX_CHANGED_FILES) {
    throw new ReplayError(
      "too_large",
      `This PR is too big to replay: ${n(scope.lines)} changed lines across ${n(files)} files. ${SIZE_LIMIT}`,
    );
  }
  if (scope.hunks.length > MAX_PLANNED_HUNKS) {
    throw new ReplayError(
      "too_large",
      `This PR is too big to replay: ${n(scope.hunks.length)} separate changes (hunks) to sort into chapters. ` +
        `The limit is ${n(MAX_PLANNED_HUNKS)}.`,
    );
  }
  const bytes = promptBytes(buildPlannerPrompt(ingestion));
  if (bytes > MAX_PROMPT_BYTES) {
    throw new ReplayError(
      "too_large",
      `This PR's diff is too long for one Claude call: ${kb(bytes)} KB of text to read. ` +
        `The limit is ${kb(MAX_PROMPT_BYTES)} KB.`,
    );
  }
}

const EMPTY_PLAN: Plan = { chapters: [], modules: [], edges: [] };

async function readCache(store: ReplayStore, id: string) {
  return store.get(id).catch((err: unknown) => {
    log("cache read failed", { id, error: errorMessage(err) });
    return null;
  });
}

async function save(store: ReplayStore, replay: CreateReplayResponse["replay"]): Promise<void> {
  try {
    await store.put(replay);
  } catch (err) {
    // The replay is still good: answer with it. The next request for this id plans again.
    log("cache write failed", { id: replay.id, error: errorMessage(err) });
  }
}

/**
 * Cache, today's slots, file cap, then the full read and planning. Runs once per replay id at a
 * time (per instance).
 */
async function loadOrPlan(
  ref: PrRef,
  head: PrMeta,
  deps: CreateReplayDeps,
  deadline: number,
): Promise<CreateReplayResponse> {
  const id = replayId(head);
  const cached = await readCache(deps.store, id);
  if (cached) return { replay: cached, cached: true };

  // Today's planning slots are gone: say so before the full read (up to ~10 GitHub calls), so
  // requests past the cap can't drain the token's hourly quota. One cheap read; the slot itself is
  // still reserved atomically right before Claude. A PR that only changes filler would need no slot,
  // but nothing is known about it yet, and it gets the same answer.
  let used: number;
  try {
    used = await deps.store.dailySlotsUsed(deps.now());
  } catch (err) {
    // Fail closed, like the reservation itself.
    log("daily counter failed", { id, error: errorMessage(err) });
    throw new ReplayError("planner_failed", undefined, { cause: err });
  }
  if (used >= deps.dailyLimit) throw new ReplayError("daily_limit");

  checkFileCount(head);
  const ingestion = await fromGitHub(ref, () => deps.ingest(ref));
  const ingestedId = replayId(ingestion.pr);
  if (ingestedId !== id) {
    // Pushed to since the first read: the new head may already have a replay.
    const latest = await readCache(deps.store, ingestedId);
    if (latest) return { replay: latest, cached: true };
  }
  return plan(ingestion, deps, deadline);
}

/** Size cap, planning lock, then Claude (or the other lock holder's replay). */
async function plan(ingestion: Ingestion, deps: CreateReplayDeps, deadline: number): Promise<CreateReplayResponse> {
  const id = replayId(ingestion.pr);
  const { store } = deps;

  checkSize(ingestion);

  const scope = planningScope(ingestion);
  if (scope.hunks.length === 0 && scope.diffless.length === 0) {
    // Only filler changed (e.g. a lockfile refresh): nothing for Claude to plan, no slot used. Not
    // cached either: it costs no slot, so caching it would let anyone fill the store (lockfile
    // hunks and all, kept for 90 days) with public Dependabot PRs. Building it again is cheap.
    const replay = buildReplay(ingestion, EMPTY_PLAN, { model: NO_PLANNER_MODEL, now: deps.now() });
    return { replay, cached: false };
  }

  // Across instances, one request plans a replay id; the others wait for its replay.
  let locked: boolean;
  try {
    locked = await store.lockPlanning(id);
  } catch (err) {
    // Fail closed, like the daily counter: never plan without knowing nobody else is.
    log("planning lock failed", { id, error: errorMessage(err) });
    throw new ReplayError("planner_failed", undefined, { cause: err });
  }
  if (!locked) return waitForOtherPlanner(id, deps, deadline);

  try {
    // The previous holder may have finished between the first cache read and the lock.
    const cached = await readCache(store, id);
    if (cached) return { replay: cached, cached: true };
    return await planWithLock(ingestion, deps, deadline);
  } finally {
    // If this fails, the lock still expires by itself (PLAN_LOCK_TTL_SECONDS).
    await store.unlockPlanning(id).catch((err: unknown) => {
      log("planning unlock failed", { id, error: errorMessage(err) });
    });
  }
}

/** Daily cap, Claude, validator, cache. The caller holds the planning lock. */
async function planWithLock(
  ingestion: Ingestion,
  deps: CreateReplayDeps,
  deadline: number,
): Promise<CreateReplayResponse> {
  const id = replayId(ingestion.pr);
  const { store } = deps;
  const timeLeft = () => deadline - AFTER_PLAN_RESERVE_MS - deps.now().getTime();

  if (timeLeft() < MIN_PLANNER_MS) {
    // GitHub or Redis were slow: a call started now would likely be cut off after it was paid for.
    log("planning failed", { id, code: "planner_failed", detail: `only ${timeLeft()} ms left` });
    throw new ReplayError("planner_failed");
  }

  // Reserve before the call, so concurrent misses can't overshoot the cap. The slot is given back
  // only when Claude certainly produced nothing billable (see PlannerError.spent).
  const day = deps.now();
  let reserved: boolean;
  try {
    reserved = await store.reserveDailySlot(day, deps.dailyLimit);
  } catch (err) {
    // Fail closed: never spend on Claude without counting it.
    log("daily counter failed", { id, error: errorMessage(err) });
    throw new ReplayError("planner_failed", undefined, { cause: err });
  }
  if (!reserved) throw new ReplayError("daily_limit");

  let result: PlanResult;
  try {
    result = await deps.planner(ingestion, { timeoutMs: Math.min(PLANNER_DEADLINE_MS, timeLeft()) });
  } catch (err) {
    const planner = err instanceof PlannerError ? err : null;
    if (planner && !planner.spent) await store.releaseDailySlot(day).catch(() => {});
    log("planning failed", {
      id,
      code: planner?.code ?? "planner_failed",
      detail: planner?.detail ?? (err instanceof Error ? err.name : typeof err),
    });
    throw new ReplayError(planner?.code ?? "planner_failed", undefined, { cause: err });
  }

  const replay = buildReplay(ingestion, result.plan, { model: result.model, now: deps.now() });
  if (!hasPlannedChapters(replay)) {
    // Claude answered, but placed nothing we could keep. Don't cache an all-"Unsorted" replay.
    log("planning failed", { id, code: "planner_failed", detail: "plan placed no hunk or file" });
    throw new ReplayError("planner_failed");
  }
  await save(store, replay);
  return { replay, cached: false };
}

/**
 * Another request (likely on another instance) holds the planning lock for this replay id: wait
 * for its replay instead of paying for a second plan. Gives up when that request lets go of the
 * lock without a replay, or when this request runs out of time.
 */
async function waitForOtherPlanner(
  id: string,
  deps: CreateReplayDeps,
  deadline: number,
): Promise<CreateReplayResponse> {
  const polls = Math.max(0, Math.floor((deadline - AFTER_PLAN_RESERVE_MS - deps.now().getTime()) / PLAN_POLL_MS));
  for (let i = 0; i < polls; i++) {
    await deps.sleep(PLAN_POLL_MS);
    // Lock first, then cache: the holder writes its replay before it lets go of the lock.
    const planning = await deps.store.isPlanning(id).catch(() => false);
    const replay = await readCache(deps.store, id);
    if (replay) return { replay, cached: true };
    if (!planning) break;
  }
  log("planning failed", { id, code: "planner_failed", detail: "another request held the planning lock" });
  throw new ReplayError("planner_failed", BUSY_MESSAGE);
}

/**
 * POST /api/replays, minus HTTP: PR URL → validated replay.
 *
 * parse URL → PR metadata (one GitHub call) → cache hit? → today's slots left? → file cap → full
 * read → size cap → planning lock → daily slot → Claude → validator → cache. Throws ReplayError
 * (code + friendly message) on every failure.
 */
export async function createReplay(
  url: string,
  overrides: Partial<CreateReplayDeps> = {},
): Promise<CreateReplayResponse> {
  const parsed = parsePrUrl(url);
  if (!parsed.ok) throw new ReplayError("invalid_url", parsed.error.message);

  const deps = resolveDeps(overrides);
  const deadline = deps.now().getTime() + REQUEST_BUDGET_MS;
  const head = await fromGitHub(parsed.ref, () => deps.head(parsed.ref));
  return deps.flights.run(replayId(head), () => loadOrPlan(parsed.ref, head, deps, deadline));
}
