/**
 * The review this tab posted for a replay, kept in sessionStorage per replay id. Going Back and
 * pressing Finish again (or reloading) then shows "Posted ✓" and the link, instead of an enabled
 * button that would post the same review twice.
 */
import { PostReviewResponseSchema, type PostReviewResponse } from "@/lib/review/api";

export function postedReviewKey(replayId: string): string {
  return `funny-review:posted:${replayId}`;
}

/** Posts sessionStorage couldn't keep (blocked, full), for the rest of this page view. */
const unstored = new Map<string, PostReviewResponse>();

/** The review posted for this replay in this tab, or null. */
export function readPostedReview(replayId: string): PostReviewResponse | null {
  try {
    const raw = window.sessionStorage.getItem(postedReviewKey(replayId));
    if (raw !== null) {
      const parsed = PostReviewResponseSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    }
  } catch {
    // Blocked storage or junk in it: fall back to this page view's memory.
  }
  return unstored.get(replayId) ?? null;
}

/** Remembers the review posted for this replay. */
export function savePostedReview(replayId: string, review: PostReviewResponse): void {
  try {
    window.sessionStorage.setItem(postedReviewKey(replayId), JSON.stringify(review));
  } catch {
    unstored.set(replayId, review);
  }
}
