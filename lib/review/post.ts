import "server-only";

import type { Octokit } from "@octokit/rest";
import { getOctokit, resolveGithubToken } from "@/lib/github/client";
import type { PrRef } from "@/lib/github/parsePrUrl";
import { replayId, type Replay } from "@/lib/replay/schema";
import { getReplayStore, type ReplayStore } from "@/lib/replay/store";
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
import { findReplay } from "./replays";
import { reviewEvent, sanitizeVerdicts, sortedChapters, summarizeVerdicts, type ReviewEvent } from "./verdicts";

/*
 * Posting a review as the server's GitHub token, behind five gates (cheapest first):
 *   1. the repo is in REVIEW_POST_REPOS (no GitHub call at all otherwise),
 *   2. the token can write to the repo (GET /repos → permissions.push / maintain / admin),
 *   3. the PR's head is still the replay's head SHA (pulls.get),
 *   4. today's REVIEW_POSTS_PER_DAY isn't used up (store counter, reserved right before the post),
 *   5. the token's account didn't write the PR, or else a rejection posts as COMMENT.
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
  env: Env;
  now: () => Date;
}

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

/** permissions.push (or maintain/admin) on the repo, for the server's token. */
async function canWrite(octokit: ReviewOctokit, repo: { owner: string; repo: string }): Promise<boolean> {
  const { data } = await octokit.rest.repos.get({ owner: repo.owner, repo: repo.repo });
  const p = data.permissions;
  return Boolean(p && (p.push || p.maintain || p.admin));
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
 * GET /api/reviews: can this server post on the PR? Never throws. Off (and no GitHub call) unless
 * the repo is allowlisted; then the token, today's count, write access and authorship are checked.
 */
export async function reviewStatus(ref: PrRef, overrides: Partial<ReviewDeps> = {}): Promise<ReviewStatus> {
  const env = overrides.env ?? process.env;
  if (!isRepoAllowed(ref, env)) return { canPost: false, mode: "off", reason: REVIEW_COPY.off };

  const deps = resolveDeps(overrides);
  const unavailable: ReviewStatus = { canPost: false, mode: "unavailable", reason: REVIEW_COPY.unavailable };
  const readOnly: ReviewStatus = { canPost: false, mode: "read_only", reason: REVIEW_COPY.readOnly(`${ref.owner}/${ref.repo}`) };
  if (!deps.hasToken) return { canPost: false, mode: "off", reason: REVIEW_COPY.noToken };

  try {
    if ((await deps.store.reviewPostsUsed(deps.now())) >= reviewPostsPerDay(env)) {
      return { canPost: false, mode: "daily_limit", reason: REVIEW_COPY.dailyLimit };
    }
  } catch {
    return unavailable;
  }

  try {
    if (!(await canWrite(deps.octokit, ref))) return readOnly;
  } catch (err) {
    const status = httpStatus(err);
    return (status === 403 || status === 404) && !isRateLimited(err) ? readOnly : unavailable;
  }

  let author: string | undefined;
  try {
    const { data } = await deps.octokit.rest.pulls.get({ owner: ref.owner, repo: ref.repo, pull_number: ref.number });
    author = data.user?.login;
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
  if (!isRepoAllowed(input, env)) throw new ReviewError("posting_off");

  const deps = resolveDeps(overrides);
  if (!deps.hasToken) throw new ReviewError("posting_off", REVIEW_COPY.noToken);

  let replay: Replay | null;
  try {
    replay = await deps.findReplay(replayId(input));
  } catch (err) {
    log("replay lookup failed", { error: err instanceof Error ? err.name : typeof err });
    throw new ReviewError("unavailable", undefined, { cause: err });
  }
  if (!replay) throw new ReviewError("replay_missing");

  // Only statuses and one-line reasons for this replay's chapters survive; the body is built here.
  const verdicts = sanitizeVerdicts(replay, input.verdicts);
  const summary = summarizeVerdicts(sortedChapters(replay), verdicts);
  if (summary.approved.length + summary.rejected.length === 0) throw new ReviewError("no_verdicts");

  const { owner, repo, number, headSha } = replay.pr;
  const github = deps.octokit.rest;

  let writable = false;
  try {
    writable = await canWrite(deps.octokit, { owner, repo });
  } catch (err) {
    const status = httpStatus(err);
    if (isRateLimited(err)) throw new ReviewError("github_failed", RATE_LIMITED, { cause: err });
    if (status !== 403 && status !== 404) throw new ReviewError("github_failed", undefined, { cause: err });
  }
  if (!writable) throw new ReviewError("no_access", REVIEW_COPY.readOnly(`${owner}/${repo}`));

  let pull: Awaited<ReturnType<typeof github.pulls.get>>["data"];
  try {
    ({ data: pull } = await github.pulls.get({ owner, repo, pull_number: number }));
  } catch (err) {
    throw new ReviewError("github_failed", isRateLimited(err) ? RATE_LIMITED : undefined, { cause: err });
  }
  if (pull.head.sha !== headSha) throw new ReviewError("head_changed");

  const wanted: ReviewEvent = reviewEvent(summary);
  const login = await tokenLogin(deps.octokit).catch(() => null);
  let event: ReviewEvent = wanted === "REQUEST_CHANGES" && sameLogin(login, pull.user?.login) ? "COMMENT" : wanted;

  const at = deps.now();
  let reserved: boolean;
  try {
    reserved = await deps.store.reserveReviewPost(at, reviewPostsPerDay(env));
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
    // GitHub answered with an error, so nothing was posted: give the day's post back. A network
    // failure or timeout keeps it, because the review may have gone through.
    if (httpStatus(err) !== undefined) await deps.store.releaseReviewPost(at).catch(() => {});
    log("post failed", { repo: `${owner}/${repo}`, number, status: httpStatus(err) ?? null });
    throw new ReviewError("github_failed", isRateLimited(err) ? RATE_LIMITED : undefined, { cause: err });
  }
}
