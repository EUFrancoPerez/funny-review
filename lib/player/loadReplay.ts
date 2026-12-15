/**
 * Client side of `POST /api/replays` (contract in lib/replay/api.ts).
 *
 * Never throws: every outcome is a `ReplayLoadResult`. Error messages are safe to show as-is:
 * the API's own `ReplayErrorBody.message`, or a generic friendly line when the request never got
 * an answer (`network`) or the server answered with something we can't read (`bad_response`).
 */
import {
  CreateReplayResponseSchema,
  ReplayErrorBodySchema,
  type CreateReplayRequest,
  type ReplayErrorCode,
} from "@/lib/replay/api";
import type { Replay } from "@/lib/replay/schema";

/**
 * API error codes, plus two of our own: `network` when fetch itself failed (offline, DNS, CORS),
 * `bad_response` when the server answered but not with the contract's JSON (an HTML 404 or 502,
 * a gateway timeout, a body of the wrong shape).
 */
export type ReplayLoadErrorCode = ReplayErrorCode | "network" | "bad_response";

export interface ReplayLoadError {
  code: ReplayLoadErrorCode;
  message: string;
  /** HTTP status of an unreadable answer (`bad_response` only). For debugging, not shown. */
  status?: number;
}

export type ReplayLoadResult = { ok: true; replay: Replay; cached: boolean } | { ok: false; error: ReplayLoadError };

export const REPLAYS_ENDPOINT = "/api/replays";

export const NETWORK_ERROR_MESSAGE = "We couldn't reach the replay booth. Check your connection and try again.";

export const BAD_RESPONSE_MESSAGE = "The server sent back something we couldn't play. Big PRs can time out, so try again in a moment.";

const networkError = (): ReplayLoadResult => ({ ok: false, error: { code: "network", message: NETWORK_ERROR_MESSAGE } });

const badResponse = (status: number): ReplayLoadResult => ({
  ok: false,
  error: { code: "bad_response", message: BAD_RESPONSE_MESSAGE, status },
});

/** One POST to the planner. Use `loadReplay` from components so duplicate calls share a request. */
export async function requestReplay(url: string): Promise<ReplayLoadResult> {
  let res: Response;
  try {
    res = await fetch(REPLAYS_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ url } satisfies CreateReplayRequest),
    });
  } catch {
    return networkError();
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return badResponse(res.status);
  }

  if (!res.ok) {
    const parsed = ReplayErrorBodySchema.safeParse(body);
    return parsed.success ? { ok: false, error: parsed.data.error } : badResponse(res.status);
  }

  const parsed = CreateReplayResponseSchema.safeParse(body);
  return parsed.success ? { ok: true, replay: parsed.data.replay, cached: parsed.data.cached } : badResponse(res.status);
}

const inflight = new Map<string, Promise<ReplayLoadResult>>();

/**
 * `requestReplay`, deduplicated per PR URL while a request is in flight. React Strict Mode runs
 * effects twice in development; without this, one page load would plan the same PR twice (two
 * Claude calls, two ticks of the daily cap).
 */
export function loadReplay(url: string): Promise<ReplayLoadResult> {
  let pending = inflight.get(url);
  if (!pending) {
    pending = requestReplay(url).finally(() => inflight.delete(url));
    inflight.set(url, pending);
  }
  return pending;
}
