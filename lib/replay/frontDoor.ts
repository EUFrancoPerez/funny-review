import "server-only";

import { parsePrUrl, type PrRef } from "@/lib/github/parsePrUrl";
import type { CreateReplayResponse, ReplayErrorCode } from "./api";
import { isDemoMode } from "./demoMode";
import { findPreloaded } from "./preloaded";
import type { Replay } from "./schema";

/*
 * What POST /api/replays can answer before it touches GitHub or Claude:
 * 1. a preloaded example → `{ replay, cached: true }` (no keys needed, no daily slot used);
 * 2. demo mode → `demo_mode` (503) for every other PR.
 * Anything else (including a URL that doesn't parse) goes on to createReplay.
 */

export interface FrontDoorOptions {
  /** Environment variables for demo mode; `process.env` by default. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Preloaded replay lookup; lib/replay/preloaded.ts by default. */
  preloaded?: (ref: PrRef) => Replay | undefined;
}

export type FrontDoorResult =
  | { kind: "replay"; response: CreateReplayResponse }
  | { kind: "error"; code: ReplayErrorCode }
  | { kind: "pass" };

export function frontDoor(url: string, options: FrontDoorOptions = {}): FrontDoorResult {
  const parsed = parsePrUrl(url);
  // createReplay answers a bad URL with the parser's friendly message, still before any I/O.
  if (!parsed.ok) return { kind: "pass" };
  const replay = (options.preloaded ?? findPreloaded)(parsed.ref);
  if (replay) return { kind: "replay", response: { replay, cached: true } };
  if (isDemoMode(options.env ?? process.env)) return { kind: "error", code: "demo_mode" };
  return { kind: "pass" };
}
