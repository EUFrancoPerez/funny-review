/**
 * Client side of `POST /api/replays` (contract in lib/replay/api.ts).
 *
 * Never throws: every outcome is a `ReplayLoadResult`. Error messages are safe to show as-is:
 * the API's own `ReplayErrorBody.message`, or a generic friendly line when the network fails or
 * the answer isn't the JSON we expect.
 */
import {
  CreateReplayResponseSchema,
  ReplayErrorBodySchema,
  type CreateReplayRequest,
  type ReplayErrorCode,
} from "@/lib/replay/api";
import type { Replay } from "@/lib/replay/schema";

/** API error codes, plus `network` for a failed request or an unreadable answer. */
export type ReplayLoadErrorCode = ReplayErrorCode | "network";

export interface ReplayLoadError {
  code: ReplayLoadErrorCode;
  message: string;
}

export type ReplayLoadResult = { ok: true; replay: Replay; cached: boolean } | { ok: false; error: ReplayLoadError };

export const REPLAYS_ENDPOINT = "/api/replays";

export const NETWORK_ERROR_MESSAGE = "We couldn't reach the replay booth. Check your connection and try again.";

const networkError = (): ReplayLoadResult => ({ ok: false, error: { code: "network", message: NETWORK_ERROR_MESSAGE } });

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
    return networkError();
  }

  if (!res.ok) {
    const parsed = ReplayErrorBodySchema.safeParse(body);
    return parsed.success ? { ok: false, error: parsed.data.error } : networkError();
  }

  const parsed = CreateReplayResponseSchema.safeParse(body);
  return parsed.success ? { ok: true, replay: parsed.data.replay, cached: parsed.data.cached } : networkError();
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
