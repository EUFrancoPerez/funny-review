import "server-only";

import type { Octokit } from "@octokit/rest";
import { getOctokit, resolveGithubToken } from "@/lib/github/client";
import { isDeployed } from "@/lib/replay/demoMode";
import { replayId, type PrMeta, type Replay } from "@/lib/replay/schema";
import { getReplayStore, upstashConfigFromEnv, type ReplayStore } from "@/lib/replay/store";
import {
  REVIEW_COPY,
  REVIEW_ERROR_STATUS,
  type PostReviewRequest,
  type PostReviewResponse,
  type ReviewErrorCode,
  type ReviewStatus,
} from "./api";
import { isRepoAllowed, reviewPostsPerDay, type Env } from "./gate";
import { reviewMarkdown } from "./markdown";
import { findPreloadedReplay, findReplay } from "./replays";
import { reviewEvent, sanitizeVerdicts, sortedChapters, summarizeVerdicts, type ReviewEvent } from "./verdicts";

/*
 * Posting a review as the server's GitHub token, behind these gates (cheapest first):
 *   0. a deployed site has Upstash: without it the day's count is per instance and caps nothing,
 *      so posting stays off (like demo mode for new replays), whatever the allowlist says,
 *   1. the repo is in REVIEW_POST_REPOS and REVIEW_POSTS_PER_DAY isn't 0 (no call at all otherwise),
 *   2. the server has the replay (a shipped one or the replay cache), still no GitHub call,
 *   3. today's REVIEW_POSTS_PER_DAY isn't used up: checked before any GitHub read, and a slot is
 *      reserved atomically right before the post,
 *   4. the token can write to the repo (GET /repos → permissions.push / maintain / admin),
 *   5. the PR's head is still the replay's head SHA (pulls.get); a shipped example whose PR moved
 *      on is a snapshot that can never match again, and says so (no "replay it again"),
 *   6. the token's account didn't write the PR, or else a rejection posts as COMMENT.
 * GitHub reads are reused for a minute (write access per repo, a PR's head), so anonymous status
 * checks can't drain the token's hourly quota, which replay creation shares.
 * The body is built here from the replay the server has, never taken from the browser.
 */

/** The slice of Octokit this module uses, so tests can hand in a fake. */
export type ReviewOctokit = {
  rest: {
    repos: Pick<Octokit["rest"]["repos"], "get">;
    users: Pick<Octokit["rest"]["users"], "getAuthenticated">;
    pulls: Pick<Octokit["rest"]["pulls"], "get" | "createReview">;
  };
};

export interface ReviewDeps {
  octokit: ReviewOctokit;
  /** False when the server has no GitHub token at all (posting is off). */
  hasToken: boolean;
  store: Pick<ReplayStore, "get" | "reserveReviewPost" | "releaseReviewPost" | "reviewPostsUsed">;
  /** The replay for a replay id: a shipped one, else the replay cache. */
  findReplay: (id: string) => Promise<Replay | null>;
  /** True for a replay the site ships (an example): a snapshot, never planned again. */
  isShipped: (id: string) => boolean;
  env: Env;
  now: () => Date;
}

/** The replay a review is about: its PR and the head SHA it was made from. */
export type ReviewRef = Pick<PrMeta, "owner" | "repo" | "number" | "headSha">;

const MESSAGES: Record<ReviewErrorCode, string> = {
  invalid_request: REVIEW_COPY.invalid,
  posting_off: REVIEW_COPY.off,
  no_access: "This server can't write to this repo.",
  no_verdicts: REVIEW_COPY.noVerdicts,
  replay_missing: REVIEW_COPY.replayMissing,
  head_changed: REVIEW_COPY.headChanged,
  daily_limit: REVIEW_COPY.dailyLimit,
  github_failed: REVIEW_COPY.githubFailed,
  unavailable: "Posting isn't available right now. Your verdicts are safe: try again, or copy the review.",
};

const RATE_LIMITED = "GitHub's rate limit is used up for now. Your verdicts are safe: try again later, or copy the review.";

/** A refused or failed post, with a short message that is safe to show as-is. */
export class ReviewError extends Error {
  readonly code: ReviewErrorCode;

  constructor(code: ReviewErrorCode, message: string = MESSAGES[code], options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = "ReviewError";
    this.code = code;
  }

  get status(): number {
    return REVIEW_ERROR_STATUS[this.code];
  }
}

function resolveDeps(overrides: Partial<ReviewDeps>): ReviewDeps {
  const store = overrides.store ?? getReplayStore();
  return {
    octokit: overrides.octokit ?? getOctokit(),
    hasToken: overrides.hasToken ?? Boolean(resolveGithubToken()),
    store,
    findReplay: overrides.findReplay ?? ((id) => findReplay(id, store)),
    isShipped: overrides.isShipped ?? ((id) => findPreloadedReplay(id) !== null),
    env: overrides.env ?? process.env,
    now: overrides.now ?? (() => new Date()),
  };
}

function log(event: string, fields: Record<string, unknown>): void {
  console.error(`[reviews] ${event}`, JSON.stringify(fields));
}

/** GitHub's HTTP status on an Octokit error, if it answered at all. */
function httpStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

function isRateLimited(err: unknown): boolean {
  const status = httpStatus(err);
  const message = err instanceof Error ? err.message : "";
  return status === 429 || (status === 403 && /rate limit/i.test(message));
}

/** GitHub refusing REQUEST_CHANGES because the token's account wrote the PR. */
function isOwnPrRefusal(err: unknown): boolean {
  return httpStatus(err) === 422 && err instanceof Error && /own pull request/i.test(err.message);
}

/** GitHub refusing to pin the review to `commit_id`: the PR no longer has that commit (a force-push). */
function isUnknownCommit(err: unknown): boolean {
  return httpStatus(err) === 422 && err instanceof Error && /commit/i.test(err.message) && !isOwnPrRefusal(err);
}

/** How long a GitHub read (write access to a repo, a PR's head) is reused. */
export const GITHUB_READ_TTL_MS = 60_000;
/** Cached reads kept per Octokit; the oldest go first past this. */
const MAX_CACHED_READS = 500;

interface CachedRead {
  expires: number;
  value: Promise<unknown>;
}
const readCaches = new WeakMap<object, Map<string, CachedRead>>();

function readCache(octokit: object): Map<string, CachedRead> {
  let cache = readCaches.get(octokit);
  if (!cache) readCaches.set(octokit, (cache = new Map()));
  return cache;
}

/** A read of `key` from the last GITHUB_READ_TTL_MS, if there is one (possibly still in flight). */
function recentRead<T>(octokit: object, key: string, now: number): Promise<T> | undefined {
  const hit = readCache(octokit).get(key);
  return hit && hit.expires > now ? (hit.value as Promise<T>) : undefined;
}

/**
 * `load()` at most once per key per GITHUB_READ_TTL_MS for this Octokit (callers at the same time
 * share one request); `fresh` loads anyway and keeps the new answer. Failures are not kept.
 */
function cachedRead<T>(octokit: object, key: string, now: number, load: () => Promise<T>, fresh = false): Promise<T> {
  const recent = fresh ? undefined : recentRead<T>(octokit, key, now);
  if (recent) return recent;
  const cache = readCache(octokit);
  const entry: CachedRead = { expires: now + GITHUB_READ_TTL_MS, value: Promise.resolve().then(load) };
  cache.delete(key);
  cache.set(key, entry);
  for (const oldest of cache.keys()) {
    if (cache.size <= MAX_CACHED_READS) break;
    cache.delete(oldest);
  }
  entry.value.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  return entry.value as Promise<T>;
}

type RepoAccess = "write" | "read_only";

/**
 * permissions.push (or maintain/admin) on the repo for the server's token. A repo the token can't
 * see (403/404) is read-only; rate limits and other failures throw.
 */
function repoAccess(deps: ReviewDeps, repo: { owner: string; repo: string }): Promise<RepoAccess> {
  const key = `repo:${repo.owner}/${repo.repo}`.toLowerCase();
  return cachedRead(deps.octokit, key, deps.now().getTime(), async (): Promise<RepoAccess> => {
    try {
      const { data } = await deps.octokit.rest.repos.get({ owner: repo.owner, repo: repo.repo });
      const p = data.permissions;
      return p && (p.push || p.maintain || p.admin) ? "write" : "read_only";
    } catch (err) {
      const status = httpStatus(err);
      if ((status === 403 || status === 404) && !isRateLimited(err)) return "read_only";
      throw err;
    }
  });
}

interface PullHead {
  sha: string;
  author: string | undefined;
}

/**
 * The PR's head and author as GitHub has them now. A head that didn't match the replay within the
 * last minute is answered from the cache (it won't match now either); otherwise it's read again,
 * because the review is about to be pinned to it.
 */
async function livePull(deps: ReviewDeps, ref: ReviewRef): Promise<PullHead> {
  const key = `pull:${ref.owner}/${ref.repo}#${ref.number}`.toLowerCase();
  const now = deps.now().getTime();
  const seen = await recentRead<PullHead>(deps.octokit, key, now)?.catch(() => undefined);
  if (seen && seen.sha !== ref.headSha) return seen;
  const load = async (): Promise<PullHead> => {
    const { data } = await deps.octokit.rest.pulls.get({ owner: ref.owner, repo: ref.repo, pull_number: ref.number });
    return { sha: data.head.sha, author: data.user?.login };
  };
  return cachedRead(deps.octokit, key, now, load, true);
}

/** The PR's head, reusing a read from the last minute (for the status check, which pins nothing). */
function recentPull(deps: ReviewDeps, ref: ReviewRef): Promise<PullHead> {
  const key = `pull:${ref.owner}/${ref.repo}#${ref.number}`.toLowerCase();
  return cachedRead(deps.octokit, key, deps.now().getTime(), async (): Promise<PullHead> => {
    const { data } = await deps.octokit.rest.pulls.get({ owner: ref.owner, repo: ref.repo, pull_number: ref.number });
    return { sha: data.head.sha, author: data.user?.login };
  });
}

/**
 * True when review posts are capped across the whole deployment: anywhere but a Vercel deployment
 * (one process, its memory counter is the cap), or a deployment with Upstash (one shared counter).
 */
function postsAreCapped(env: Env): boolean {
  return !isDeployed(env) || upstashConfigFromEnv(env) !== null;
}

/** The token's login, read once per Octokit (the token never changes in a process). */
const logins = new WeakMap<object, Promise<string>>();
function tokenLogin(octokit: ReviewOctokit): Promise<string> {
  let login = logins.get(octokit);
  if (!login) {
    login = octokit.rest.users.getAuthenticated().then(({ data }) => data.login);
    login.catch(() => logins.delete(octokit));
    logins.set(octokit, login);
  }
  return login;
}

const sameLogin = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/**
 * The server's own replay for this request, or null. Defense in depth: only a replay stored under
 * its own PR's id, which is the id asked for, on an allowlisted repo, counts, so a stray cache entry
 * can never send a review somewhere the allowlist didn't check.
 */
async function serverReplay(deps: ReviewDeps, ref: ReviewRef): Promise<Replay | null> {
  const id = replayId(ref);
  const replay = await deps.findReplay(id);
  if (!replay || replay.id !== id || replayId(replay.pr) !== id || !isRepoAllowed(replay.pr, deps.env)) return null;
  return replay;
}

/**
 * GET /api/reviews: can this server post on this replay? Never throws. Off with no GitHub call
 * unless the repo is allowlisted, posting isn't capped at 0, there's a token and the server has the
 * replay; then today's count and write access (cached for a minute) are checked. Authorship comes
 * from the replay, so this costs at most one GitHub read per repo per minute.
 */
export async function reviewStatus(ref: ReviewRef, overrides: Partial<ReviewDeps> = {}): Promise<ReviewStatus> {
  const env = overrides.env ?? process.env;
  const limit = reviewPostsPerDay(env);
  if (!isRepoAllowed(ref, env) || limit === 0 || !postsAreCapped(env)) {
    return { canPost: false, mode: "off", reason: REVIEW_COPY.off };
  }

  const deps = resolveDeps(overrides);
  const unavailable: ReviewStatus = { canPost: false, mode: "unavailable", reason: REVIEW_COPY.unavailable };
  if (!deps.hasToken) return { canPost: false, mode: "off", reason: REVIEW_COPY.noToken };

  let replay: Replay | null;
  try {
    replay = await serverReplay(deps, ref);
    if (!replay) return { canPost: false, mode: "replay_missing", reason: REVIEW_COPY.replayMissing };
    if ((await deps.store.reviewPostsUsed(deps.now())) >= limit) {
      return { canPost: false, mode: "daily_limit", reason: REVIEW_COPY.dailyLimit };
    }
  } catch {
    return unavailable;
  }

  const { owner, repo, author } = replay.pr;
  try {
    if ((await repoAccess(deps, { owner, repo })) !== "write") {
      return { canPost: false, mode: "read_only", reason: REVIEW_COPY.readOnly(`${owner}/${repo}`) };
    }
    // A shipped example is a snapshot of one head: once its PR moves on, it can never be posted
    // (replaying it serves the same snapshot), so say so here rather than after a click.
    if (deps.isShipped(replay.id) && (await recentPull(deps, replay.pr)).sha !== replay.pr.headSha) {
      return { canPost: false, mode: "off", reason: REVIEW_COPY.snapshot };
    }
  } catch {
    return unavailable;
  }

  const login = await tokenLogin(deps.octokit).catch(() => null);
  if (sameLogin(login, author)) return { canPost: true, mode: "self", reason: REVIEW_COPY.selfPreview };
  return { canPost: true, mode: "review", reason: login ? REVIEW_COPY.ready(login) : "Posts a review on the PR." };
}

/**
 * POST /api/reviews: posts the review and returns its link. Throws ReviewError with a friendly
 * message when a gate says no or GitHub fails; the caller's verdicts are untouched either way.
 */
export async function postReview(input: PostReviewRequest, overrides: Partial<ReviewDeps> = {}): Promise<PostReviewResponse> {
  const env = overrides.env ?? process.env;
  const limit = reviewPostsPerDay(env);
  if (!isRepoAllowed(input, env) || limit === 0 || !postsAreCapped(env)) throw new ReviewError("posting_off");

  const deps = resolveDeps(overrides);
  if (!deps.hasToken) throw new ReviewError("posting_off", REVIEW_COPY.noToken);

  let replay: Replay | null;
  try {
    replay = await serverReplay(deps, input);
  } catch (err) {
    log("replay lookup failed", { error: err instanceof Error ? err.name : typeof err });
    throw new ReviewError("unavailable", undefined, { cause: err });
  }
  if (!replay) throw new ReviewError("replay_missing");

  // Only statuses and one-line reasons for this replay's chapters survive; the body is built here.
  const verdicts = sanitizeVerdicts(replay, input.verdicts);
  const summary = summarizeVerdicts(sortedChapters(replay), verdicts);
  if (summary.approved.length + summary.rejected.length === 0) throw new ReviewError("no_verdicts");

  // Once today's posts are used up, refuse before spending any GitHub read on it.
  let used: number;
  try {
    used = await deps.store.reviewPostsUsed(deps.now());
  } catch (err) {
    log("review counter failed", { error: err instanceof Error ? err.name : typeof err });
    throw new ReviewError("unavailable", undefined, { cause: err });
  }
  if (used >= limit) throw new ReviewError("daily_limit");

  const { owner, repo, number, headSha } = replay.pr;
  const github = deps.octokit.rest;

  let access: RepoAccess;
  try {
    access = await repoAccess(deps, { owner, repo });
  } catch (err) {
    throw new ReviewError("github_failed", isRateLimited(err) ? RATE_LIMITED : undefined, { cause: err });
  }
  if (access !== "write") throw new ReviewError("no_access", REVIEW_COPY.readOnly(`${owner}/${repo}`));

  let pull: PullHead;
  try {
    pull = await livePull(deps, replay.pr);
  } catch (err) {
    throw new ReviewError("github_failed", isRateLimited(err) ? RATE_LIMITED : undefined, { cause: err });
  }
  // A shipped example can't be replayed at the new head: it's a snapshot, so don't suggest that.
  const headChanged = (options: { cause?: unknown } = {}) =>
    new ReviewError("head_changed", deps.isShipped(replay.id) ? REVIEW_COPY.snapshot : undefined, options);
  if (pull.sha !== headSha) throw headChanged();

  const wanted: ReviewEvent = reviewEvent(summary);
  const login = await tokenLogin(deps.octokit).catch(() => null);
  let event: ReviewEvent = wanted === "REQUEST_CHANGES" && sameLogin(login, pull.author) ? "COMMENT" : wanted;

  const at = deps.now();
  let reserved: boolean;
  try {
    reserved = await deps.store.reserveReviewPost(at, limit);
  } catch (err) {
    log("review counter failed", { error: err instanceof Error ? err.name : typeof err });
    throw new ReviewError("unavailable", undefined, { cause: err });
  }
  if (!reserved) throw new ReviewError("daily_limit");

  const body = reviewMarkdown(replay, verdicts);
  const create = (e: ReviewEvent) =>
    github.pulls.createReview({ owner, repo, pull_number: number, commit_id: headSha, body, event: e });

  try {
    let response: Awaited<ReturnType<typeof create>>;
    try {
      response = await create(event);
    } catch (err) {
      // The login check missed (e.g. an app token can't read /user): GitHub says it's the author's own PR.
      if (event !== "REQUEST_CHANGES" || !isOwnPrRefusal(err)) throw err;
      event = "COMMENT";
      response = await create(event);
    }
    return { url: response.data.html_url, event, ...(event !== wanted ? { note: REVIEW_COPY.selfNote } : {}) };
  } catch (err) {
    const status = httpStatus(err);
    // GitHub refused the request (4xx), so nothing was posted: give the day's post back. A 5xx, a
    // network failure or a timeout keep it, because the review may have gone up anyway.
    if (status !== undefined && status >= 400 && status < 500) await deps.store.releaseReviewPost(at).catch(() => {});
    log("post failed", { repo: `${owner}/${repo}`, number, status: status ?? null });
    // The PR was force-pushed between the head check and the post.
    if (isUnknownCommit(err)) throw headChanged({ cause: err });
    throw new ReviewError("github_failed", isRateLimited(err) ? RATE_LIMITED : undefined, { cause: err });
  }
}
