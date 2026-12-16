import "server-only";

import { parsePrUrl, type PrRef } from "@/lib/github/parsePrUrl";
import {
  PostReviewRequestSchema,
  REVIEW_ERROR_STATUS,
  type ReviewErrorBody,
  type ReviewErrorCode,
} from "./api";
import { ReviewError, postReview, reviewStatus, type ReviewDeps } from "./post";

/*
 * The HTTP layer of /api/reviews, kept out of the route file so tests can inject deps (a route file
 * may only export Next's route fields). Errors answer with a code and a short message; stack
 * traces and the token stay on the server.
 */

const NO_STORE = { "Cache-Control": "no-store" };
/** A real request is a few KB (8 chapters × a 300-character reason); anything far bigger is refused unread. */
export const MAX_BODY_BYTES = 32_000;

function errorResponse(code: ReviewErrorCode, message?: string): Response {
  const body: ReviewErrorBody = { error: { code, message: message ?? new ReviewError(code).message } };
  return Response.json(body, { status: REVIEW_ERROR_STATUS[code], headers: NO_STORE });
}

/** The PR a request names, under the same rules as a pasted PR link, or null. */
function toRef(owner: unknown, repo: unknown, number: unknown): PrRef | null {
  if (typeof owner !== "string" || typeof repo !== "string") return null;
  const n = typeof number === "number" ? number : typeof number === "string" && /^\d+$/.test(number) ? Number(number) : NaN;
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const parsed = parsePrUrl(`https://github.com/${owner}/${repo}/pull/${n}`);
  if (!parsed.ok) return null;
  const { ref } = parsed;
  return ref.owner === owner && ref.repo === repo && ref.number === n ? ref : null;
}

/** GET /api/reviews?owner&repo&number → ReviewStatus. */
export async function handleReviewStatus(request: Request, deps: Partial<ReviewDeps> = {}): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const ref = toRef(params.get("owner"), params.get("repo"), params.get("number"));
  if (!ref) return errorResponse("invalid_request");
  return Response.json(await reviewStatus(ref, deps), { status: 200, headers: NO_STORE });
}

/** POST /api/reviews { owner, repo, number, headSha, verdicts } → { url, event, note? }. */
export async function handlePostReview(request: Request, deps: Partial<ReviewDeps> = {}): Promise<Response> {
  let json: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return errorResponse("invalid_request");
    json = JSON.parse(text);
  } catch {
    return errorResponse("invalid_request");
  }

  const parsed = PostReviewRequestSchema.safeParse(json);
  if (!parsed.success || !toRef(parsed.data.owner, parsed.data.repo, parsed.data.number)) {
    return errorResponse("invalid_request");
  }

  try {
    return Response.json(await postReview(parsed.data, deps), { status: 200, headers: NO_STORE });
  } catch (err) {
    if (err instanceof ReviewError) return errorResponse(err.code, err.message);
    console.error("[reviews] unexpected failure", err instanceof Error ? `${err.name}: ${err.message}` : typeof err);
    return errorResponse("github_failed");
  }
}
