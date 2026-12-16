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
/** A real request is a few KB (8 chapters × a 300-character reason); anything far bigger is refused. */
export const MAX_BODY_BYTES = 32_000;

/**
 * The request body as text, or null once it passes `limit` bytes. A declared Content-Length over
 * the limit is refused unread; otherwise the stream is counted as it arrives and cancelled at the
 * limit, so a huge or endless body is never buffered (self-hosted Node puts no cap on it).
 */
export async function readBodyText(request: Request, limit: number = MAX_BODY_BYTES): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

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

/** GET /api/reviews?owner&repo&number&headSha → ReviewStatus. */
export async function handleReviewStatus(request: Request, deps: Partial<ReviewDeps> = {}): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const ref = toRef(params.get("owner"), params.get("repo"), params.get("number"));
  const headSha = PostReviewRequestSchema.shape.headSha.safeParse(params.get("headSha"));
  if (!ref || !headSha.success) return errorResponse("invalid_request");
  return Response.json(await reviewStatus({ ...ref, headSha: headSha.data }, deps), { status: 200, headers: NO_STORE });
}

/** POST /api/reviews { owner, repo, number, headSha, verdicts } → { url, event, note? }. */
export async function handlePostReview(request: Request, deps: Partial<ReviewDeps> = {}): Promise<Response> {
  let json: unknown;
  try {
    const text = await readBodyText(request);
    if (text === null) return errorResponse("invalid_request");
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
