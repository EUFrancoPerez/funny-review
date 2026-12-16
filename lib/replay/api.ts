/**
 * HTTP contract for `POST /api/replays`, shared by the planner route (WO2) and the player (WO3).
 *
 * Request:  `{ url: "https://github.com/{owner}/{repo}/pull/{n}" }`
 * Success:  200 with `CreateReplayResponse` (`cached` is true when no Claude call was made).
 * Failure:  non-2xx with `ReplayErrorBody`. `message` is short, friendly, and safe to show as-is.
 */
import { z } from "zod";
import { ReplaySchema } from "./schema";

export const CreateReplayRequestSchema = z.object({
  url: z.string().min(1),
});
export type CreateReplayRequest = z.infer<typeof CreateReplayRequestSchema>;

export const CreateReplayResponseSchema = z.object({
  replay: ReplaySchema,
  cached: z.boolean(),
});
export type CreateReplayResponse = z.infer<typeof CreateReplayResponseSchema>;

export const REPLAY_ERROR_CODES = [
  /** Not a github.com PR URL. */
  "invalid_url",
  /** PR missing, private, or not readable (from ingestion). */
  "not_found",
  /** GitHub's rate limit is used up (from ingestion). */
  "rate_limited",
  /** GitHub rejected the server's token (from ingestion). */
  "unauthorized",
  /** GitHub failed or kept changing mid-read (from ingestion). */
  "github_unavailable",
  /**
   * Over the size cap (more than 6,000 changed lines, 300 files or 1,000 hunks), or a diff too long
   * for one Claude call. Checked before any Claude call; `message` says which.
   */
  "too_large",
  /** The public site already planned its 20 new replays today (UTC). Cached replays still load. */
  "daily_limit",
  /** Claude declined to plan this PR (stop_reason "refusal"). */
  "refused",
  /** Planning failed: no parsed output, an API error, a timeout, or another request still planning this PR. */
  "planner_failed",
  /**
   * The server only plays the preloaded examples (a deployed site without Upstash, or
   * FUNNY_REVIEW_DEMO_MODE=1). Answered before any GitHub or Claude call.
   */
  "demo_mode",
] as const;
export const ReplayErrorCodeSchema = z.enum(REPLAY_ERROR_CODES);
export type ReplayErrorCode = z.infer<typeof ReplayErrorCodeSchema>;

export const ReplayErrorBodySchema = z.object({
  error: z.object({
    code: ReplayErrorCodeSchema,
    message: z.string().min(1),
  }),
});
export type ReplayErrorBody = z.infer<typeof ReplayErrorBodySchema>;

/** HTTP status for each error code. */
export const REPLAY_ERROR_STATUS: Record<ReplayErrorCode, number> = {
  invalid_url: 400,
  not_found: 404,
  rate_limited: 429,
  unauthorized: 502,
  github_unavailable: 502,
  too_large: 413,
  daily_limit: 429,
  refused: 422,
  planner_failed: 502,
  demo_mode: 503,
};

/** The `demo_mode` message. The player's error card lists the examples under it. */
export const DEMO_MODE_MESSAGE =
  "This demo server only plays the examples. Try one below, or run Funny Review locally to replay any PR.";

/** The player's URL for a PR, e.g. `/r/vercel/next.js/123`. */
export function playerPath(ref: { owner: string; repo: string; number: number }): string {
  return `/r/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/${ref.number}`;
}
