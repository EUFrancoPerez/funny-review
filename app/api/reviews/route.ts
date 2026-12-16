import { handlePostReview, handleReviewStatus } from "@/lib/review/handler";

/*
 * GET  /api/reviews?owner&repo&number&headSha — can this server post a review on that replay? ({ canPost, reason, mode })
 * POST /api/reviews — posts the review built from the server's replay and the client's verdicts.
 * See lib/review/api.ts for the contract and lib/review/post.ts for the gates. Node runtime for Octokit.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  return handleReviewStatus(request);
}

export async function POST(request: Request): Promise<Response> {
  return handlePostReview(request);
}
