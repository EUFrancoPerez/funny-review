/**
 * Browser side of `/api/reviews`. Never throws: every answer the server didn't send in the agreed
 * shape becomes a friendly fallback, so the Credits screen always has something to say.
 */
import type { Verdicts } from "@/lib/player/verdicts";
import type { PrMeta } from "@/lib/replay/schema";
import {
  PostReviewResponseSchema,
  REVIEW_COPY,
  ReviewErrorBodySchema,
  ReviewStatusSchema,
  type PostReviewRequest,
  type PostReviewResponse,
  type ReviewErrorCode,
  type ReviewStatus,
} from "./api";

const UNAVAILABLE: ReviewStatus = { canPost: false, mode: "unavailable", reason: REVIEW_COPY.unavailable };

/** Asks the server whether it can post a review on this replay (the PR at its head SHA). */
export async function fetchReviewStatus(
  pr: Pick<PrMeta, "owner" | "repo" | "number" | "headSha">,
  fetchImpl: typeof fetch = fetch,
): Promise<ReviewStatus> {
  const query = new URLSearchParams({ owner: pr.owner, repo: pr.repo, number: String(pr.number), headSha: pr.headSha });
  try {
    const res = await fetchImpl(`/api/reviews?${query}`, { cache: "no-store" });
    if (!res.ok) return UNAVAILABLE;
    const parsed = ReviewStatusSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : UNAVAILABLE;
  } catch {
    return UNAVAILABLE;
  }
}

export type SubmitReviewResult =
  | { ok: true; review: PostReviewResponse }
  | { ok: false; code: ReviewErrorCode | "network" | "bad_response"; message: string };

/** Posts the verdicts. Only statuses and reasons are sent; the server writes the review itself. */
export async function submitReview(
  pr: Pick<PrMeta, "owner" | "repo" | "number" | "headSha">,
  verdicts: Verdicts,
  fetchImpl: typeof fetch = fetch,
): Promise<SubmitReviewResult> {
  const payload: PostReviewRequest = {
    owner: pr.owner,
    repo: pr.repo,
    number: pr.number,
    headSha: pr.headSha,
    verdicts: Object.fromEntries(
      Object.entries(verdicts).map(([id, v]) => [id, v.status === "rejected" ? { status: v.status, reason: v.reason } : { status: v.status }]),
    ),
  };

  let res: Response;
  try {
    res = await fetchImpl("/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
  } catch {
    return { ok: false, code: "network", message: REVIEW_COPY.network };
  }

  const json: unknown = await res.json().catch(() => null);
  if (res.ok) {
    const parsed = PostReviewResponseSchema.safeParse(json);
    if (parsed.success) return { ok: true, review: parsed.data };
    // A 2xx we can't read may still mean the review went up, so don't invite a blind retry.
    return { ok: false, code: "bad_response", message: UNREADABLE_SUCCESS };
  }
  const parsed = ReviewErrorBodySchema.safeParse(json);
  if (parsed.success) return { ok: false, code: parsed.data.error.code, message: parsed.data.error.message };
  return { ok: false, code: "bad_response", message: REVIEW_COPY.githubFailed };
}

const UNREADABLE_SUCCESS = "The server answered, but not clearly. Check the PR on GitHub before posting again.";
