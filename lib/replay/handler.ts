import "server-only";

import {
  CreateReplayRequestSchema,
  REPLAY_ERROR_STATUS,
  type CreateReplayResponse,
  type ReplayErrorBody,
  type ReplayErrorCode,
} from "./api";
import { REPLAY_ERROR_MESSAGES, ReplayError, createReplay, type CreateReplayDeps } from "./createReplay";
import { frontDoor, type FrontDoorOptions } from "./frontDoor";

/*
 * The HTTP layer of POST /api/replays, kept out of app/api/replays/route.ts so tests can inject
 * deps (a route file may only export Next's route fields). Errors are answered with a code and a
 * short message; stack traces, prompts and secrets stay in the server log.
 */

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(code: ReplayErrorCode, message: string = REPLAY_ERROR_MESSAGES[code]): Response {
  const body: ReplayErrorBody = { error: { code, message } };
  return Response.json(body, { status: REPLAY_ERROR_STATUS[code], headers: NO_STORE });
}

export async function handleCreateReplay(
  request: Request,
  deps: Partial<CreateReplayDeps> = {},
  options: FrontDoorOptions = {},
): Promise<Response> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return errorResponse("invalid_url");
  }

  const parsed = CreateReplayRequestSchema.safeParse(json);
  if (!parsed.success) return errorResponse("invalid_url");

  // Preloaded examples and demo mode are answered here, before any GitHub or Claude call.
  const early = frontDoor(parsed.data.url, options);
  if (early.kind === "replay") return Response.json(early.response, { status: 200, headers: NO_STORE });
  if (early.kind === "error") return errorResponse(early.code);

  try {
    const result: CreateReplayResponse = await createReplay(parsed.data.url, deps);
    return Response.json(result, { status: 200, headers: NO_STORE });
  } catch (err) {
    if (err instanceof ReplayError) return errorResponse(err.code, err.message);
    console.error("[replays] unexpected failure", err instanceof Error ? `${err.name}: ${err.message}` : typeof err);
    return errorResponse("planner_failed");
  }
}
