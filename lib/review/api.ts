/**
 * HTTP contract for `/api/reviews`, shared by the route (server) and the Credits screen (client).
 *
 * GET  ?owner&repo&number&headSha → 200 `ReviewStatus`: can this server post a review on that
 *      replay, and if not, a one-line reason to show next to the disabled button.
 * POST `PostReviewRequest` → 200 `PostReviewResponse` with the review's link, or non-2xx
 *      `ReviewErrorBody`. The server builds the review body itself from the replay it has; only
 *      verdict statuses and reasons come from the client.
 */
import { z } from "zod";

/**
 * - `off`: posting is turned off here (repo not in REVIEW_POST_REPOS, REVIEW_POSTS_PER_DAY=0, no token,
 *   or a deployed site without Upstash), or the replay is a shipped example whose PR has moved on.
 * - `replay_missing`: the server doesn't have this replay (any more), so it can't build the review.
 * - `read_only`: the server's token can't write to the repo.
 * - `daily_limit`: today's review posts are used up.
 * - `unavailable`: GitHub or the store didn't answer, so it couldn't be checked.
 * - `review`: posting works; a rejection requests changes.
 * - `self`: posting works, but the token's account wrote the PR, so a rejection posts as a comment.
 */
export const REVIEW_POST_MODES = ["off", "replay_missing", "read_only", "daily_limit", "unavailable", "review", "self"] as const;
export const ReviewPostModeSchema = z.enum(REVIEW_POST_MODES);
export type ReviewPostMode = z.infer<typeof ReviewPostModeSchema>;

export const ReviewStatusSchema = z.object({
  canPost: z.boolean(),
  /** One short line, safe to show as-is. */
  reason: z.string(),
  mode: ReviewPostModeSchema,
});
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;

export const ReviewEventSchema = z.enum(["REQUEST_CHANGES", "COMMENT"]);

export const PostReviewRequestSchema = z.object({
  owner: z.string().min(1).max(100),
  repo: z.string().min(1).max(100),
  number: z.int().positive(),
  /** The head SHA the replay was made from. The server refuses if the PR has moved on. */
  headSha: z.string().regex(/^[0-9a-f]{7,64}$/),
  /** Chapter id → `{ status, reason? }`. Anything else in here, or in the body, is ignored. */
  verdicts: z.record(z.string(), z.unknown()),
});
export type PostReviewRequest = z.infer<typeof PostReviewRequestSchema>;

export const PostReviewResponseSchema = z.object({
  /** The review on GitHub. */
  url: z.url(),
  event: ReviewEventSchema,
  /** Set when the event isn't the one the verdicts asked for (self-review), saying why. */
  note: z.string().optional(),
});
export type PostReviewResponse = z.infer<typeof PostReviewResponseSchema>;

export const REVIEW_ERROR_CODES = [
  "invalid_request",
  "posting_off",
  "no_access",
  "no_verdicts",
  "replay_missing",
  "head_changed",
  "daily_limit",
  "github_failed",
  "unavailable",
] as const;
export const ReviewErrorCodeSchema = z.enum(REVIEW_ERROR_CODES);
export type ReviewErrorCode = z.infer<typeof ReviewErrorCodeSchema>;

export const ReviewErrorBodySchema = z.object({
  error: z.object({ code: ReviewErrorCodeSchema, message: z.string().min(1) }),
});
export type ReviewErrorBody = z.infer<typeof ReviewErrorBodySchema>;

export const REVIEW_ERROR_STATUS: Record<ReviewErrorCode, number> = {
  invalid_request: 400,
  posting_off: 403,
  no_access: 403,
  no_verdicts: 400,
  replay_missing: 404,
  head_changed: 409,
  daily_limit: 429,
  github_failed: 502,
  unavailable: 503,
};

/** User-facing copy, shared so the UI and the tests use the same words. */
export const REVIEW_COPY = {
  off: "The public demo doesn't post to GitHub. Copy the review markdown and paste it in the PR.",
  noToken: "This server has no GitHub token, so it can't post. Copy the review instead.",
  readOnly: (repo: string) => `This server can't write to ${repo}.`,
  dailyLimit: "Today's review posts are used up. Copy the review instead.",
  unavailable: "Couldn't check GitHub just now. Copy the review instead.",
  ready: (login: string) => `Posts as @${login}.`,
  selfPreview: "This server's account wrote this PR, so rejections post as a comment.",
  selfNote: "GitHub doesn't let you request changes on your own PR, so this was posted as a comment.",
  headChanged: "The PR changed since this replay. Replay it again to review the new version.",
  snapshot: "This example is a snapshot of an older version of the PR, so it can't be posted. Copy the review instead.",
  replayMissing: "This server doesn't have this replay anymore. Replay the PR again, then post.",
  noVerdicts: "Give at least one chapter a verdict first.",
  githubFailed: "GitHub didn't take the review. Your verdicts are safe: try again, or copy it.",
  invalid: "That review request doesn't look right. Reload the replay and try again.",
  network: "Couldn't reach the server. Your verdicts are safe: try again, or copy the review.",
} as const;
