import "server-only";

import { IngestError, ingestPr, type IngestErrorCode } from "@/lib/github/ingest";
import { parsePrUrl, type PrRef } from "@/lib/github/parsePrUrl";
import type { Plan } from "@/lib/planner/planSchema";
import { PLANNER_ERROR_MESSAGES, PlannerError, planWithClaude, type PlanResult } from "@/lib/planner/plan";
import { planningScope } from "@/lib/planner/scope";
import { buildReplay, hasPlannedChapters } from "@/lib/planner/validate";
import { REPLAY_ERROR_STATUS, type CreateReplayResponse, type ReplayErrorCode } from "./api";
import { replayId, type Ingestion } from "./schema";
import { SingleFlight, dailyLimitFromEnv, getReplayStore, type ReplayStore } from "./store";

/**
 * Size cap, checked before any Claude call. Lines count only NON-filler hunks: filler bodies never
 * reach the model, so a 20,000-line lockfile bump next to a small change is still replayable.
 * Files count every changed file, filler included (they are all listed in the prompt).
 */
export const MAX_PLANNED_LINES = 6_000;
export const MAX_CHANGED_FILES = 300;

/** Model id recorded on a replay that needed no planning (nothing but filler changed). */
export const NO_PLANNER_MODEL = "none";

const n = (value: number) => value.toLocaleString("en-US");

const github = (code: IngestErrorCode) => new IngestError(code).message;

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
  too_large: `This PR is too big to replay. The limit is ${n(MAX_PLANNED_LINES)} lines or ${n(MAX_CHANGED_FILES)} files.`,
  daily_limit: "Today's new replays are used up. Try again after midnight UTC; replays already made still load.",
  refused: PLANNER_ERROR_MESSAGES.refused,
  planner_failed: PLANNER_ERROR_MESSAGES.planner_failed,
};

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
  ingest: (ref: PrRef) => Promise<Ingestion>;
  planner: (ingestion: Ingestion) => Promise<PlanResult>;
  store: ReplayStore;
  now: () => Date;
  /** New (planned) replays allowed per UTC day. */
  dailyLimit: number;
  /** Shares one planning run between concurrent requests for the same replay id. */
  flights: SingleFlight<CreateReplayResponse>;
}

const sharedFlights = new SingleFlight<CreateReplayResponse>();

/** Fills in the real GitHub, Claude, store, clock and env limit for anything not injected. */
function resolveDeps(overrides: Partial<CreateReplayDeps>): CreateReplayDeps {
  return {
    ingest: overrides.ingest ?? ((ref) => ingestPr(ref)),
    planner: overrides.planner ?? ((ingestion) => planWithClaude(ingestion)),
    store: overrides.store ?? getReplayStore(),
    now: overrides.now ?? (() => new Date()),
    dailyLimit: overrides.dailyLimit ?? dailyLimitFromEnv(),
    flights: overrides.flights ?? sharedFlights,
  };
}

function log(event: string, fields: Record<string, unknown>): void {
  console.error(`[replays] ${event}`, JSON.stringify(fields));
}

async function ingest(ref: PrRef, deps: CreateReplayDeps): Promise<Ingestion> {
  try {
    return await deps.ingest(ref);
  } catch (err) {
    // IngestError codes map 1:1 onto the API's codes, and their messages are already friendly.
    if (err instanceof IngestError) throw new ReplayError(err.code, err.message, { cause: err });
    log("ingest failed", { ref, error: err instanceof Error ? err.name : typeof err });
    throw new ReplayError("github_unavailable", undefined, { cause: err });
  }
}

/** Throws too_large when the PR is over the size cap. Pure: no I/O, no Claude. */
export function checkSize(ingestion: Ingestion): void {
  const { lines } = planningScope(ingestion);
  const files = ingestion.files.length;
  if (lines <= MAX_PLANNED_LINES && files <= MAX_CHANGED_FILES) return;
  throw new ReplayError(
    "too_large",
    `This PR is too big to replay: ${n(lines)} changed lines across ${n(files)} files. ` +
      `The limit is ${n(MAX_PLANNED_LINES)} lines or ${n(MAX_CHANGED_FILES)} files.`,
  );
}

const EMPTY_PLAN: Plan = { chapters: [], modules: [], edges: [] };

async function save(store: ReplayStore, replay: CreateReplayResponse["replay"]): Promise<void> {
  try {
    await store.put(replay);
  } catch (err) {
    // The replay is still good: answer with it. The next request for this id plans again.
    log("cache write failed", { id: replay.id, error: err instanceof Error ? err.message : typeof err });
  }
}

/** Cache, size cap, daily cap, Claude, validator, cache. Runs once per replay id at a time. */
async function planOrLoad(ingestion: Ingestion, deps: CreateReplayDeps): Promise<CreateReplayResponse> {
  const id = replayId(ingestion.pr);
  const { store } = deps;

  const cached = await store.get(id).catch((err: unknown) => {
    log("cache read failed", { id, error: err instanceof Error ? err.message : typeof err });
    return null;
  });
  if (cached) return { replay: cached, cached: true };

  checkSize(ingestion);

  const scope = planningScope(ingestion);
  if (scope.hunks.length === 0 && scope.diffless.length === 0) {
    // Only filler changed (e.g. a lockfile refresh): nothing for Claude to plan, no slot used.
    const replay = buildReplay(ingestion, EMPTY_PLAN, { model: NO_PLANNER_MODEL, now: deps.now() });
    await save(store, replay);
    return { replay, cached: false };
  }

  // Reserve before the call, so concurrent misses can't overshoot the cap. The slot is given back
  // only when Claude certainly produced nothing billable (see PlannerError.spent).
  const day = deps.now();
  let reserved: boolean;
  try {
    reserved = await store.reserveDailySlot(day, deps.dailyLimit);
  } catch (err) {
    // Fail closed: never spend on Claude without counting it.
    log("daily counter failed", { id, error: err instanceof Error ? err.message : typeof err });
    throw new ReplayError("planner_failed", undefined, { cause: err });
  }
  if (!reserved) throw new ReplayError("daily_limit");

  let result: PlanResult;
  try {
    result = await deps.planner(ingestion);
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
 * POST /api/replays, minus HTTP: PR URL → validated replay.
 *
 * parse URL → ingest → cache hit? → size cap → daily cap → Claude → validator → cache.
 * Throws ReplayError (code + friendly message) on every failure.
 */
export async function createReplay(
  url: string,
  overrides: Partial<CreateReplayDeps> = {},
): Promise<CreateReplayResponse> {
  const parsed = parsePrUrl(url);
  if (!parsed.ok) throw new ReplayError("invalid_url", parsed.error.message);

  const deps = resolveDeps(overrides);
  const ingestion = await ingest(parsed.ref, deps);
  return deps.flights.run(replayId(ingestion.pr), () => planOrLoad(ingestion, deps));
}
