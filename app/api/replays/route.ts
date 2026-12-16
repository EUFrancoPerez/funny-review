import { handleCreateReplay } from "@/lib/replay/handler";

/*
 * POST /api/replays — { url } → a validated replay (see lib/replay/api.ts for the contract).
 * Node runtime for the Anthropic SDK and Octokit; planning a big PR can take minutes.
 */
export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleCreateReplay(request);
}
