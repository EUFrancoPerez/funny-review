/**
 * "Time in the replay": when a replay first rendered in this tab, kept in sessionStorage per replay
 * id, so a reload or a trip to the Credits and back keeps counting from the same moment.
 */
import { useEffect } from "react";

export function replayClockKey(replayId: string): string {
  return `funny-review:started:${replayId}`;
}

/** Starts sessionStorage couldn't keep (blocked in private mode, or full), for this page view. */
const memoryStarts = new Map<string, number>();

/**
 * When the replay first rendered in this tab (epoch ms), or null if it hasn't. sessionStorage is
 * the source of truth; the in-memory copy answers when storage can't be read or doesn't have the
 * start (its write failed because storage was full).
 */
export function readReplayStart(replayId: string): number | null {
  let value = NaN;
  try {
    const raw = window.sessionStorage.getItem(replayClockKey(replayId));
    if (raw !== null) value = Number(raw);
  } catch {
    // Blocked: memory below.
  }
  return Number.isFinite(value) && value > 0 ? value : (memoryStarts.get(replayId) ?? null);
}

/** Records `now` as the replay's start, unless it already has one. Returns the start. */
export function markReplayStart(replayId: string, now: number = Date.now()): number {
  const existing = readReplayStart(replayId);
  if (existing !== null) return existing;
  try {
    window.sessionStorage.setItem(replayClockKey(replayId), String(now));
  } catch {
    memoryStarts.set(replayId, now);
  }
  return now;
}

/** Milliseconds since the replay's start, 0 when it has none (or the clock went backwards). */
export function elapsedInReplay(replayId: string, now: number = Date.now()): number {
  const start = readReplayStart(replayId);
  return start === null ? 0 : Math.max(0, now - start);
}

/** Starts the replay's clock when it first renders (an effect, so it never runs during SSR). */
export function useReplayClock(replayId: string): void {
  useEffect(() => {
    markReplayStart(replayId);
  }, [replayId]);
}

/**
 * `252_000` → `"4 min 12 s"`, `45_000` → `"45 s"`, `3_720_000` → `"1 h 2 min"`. Whole seconds,
 * rounded down. Each number and its unit are joined by a no-break space (U+00A0), so a narrow line
 * never strands the unit ("29" / "s"); the parts are separated by plain spaces, so a line can still
 * break between "4 min" and "12 s". `nbsp: false` joins them with plain spaces instead.
 */
export function formatDuration(ms: number, { nbsp = true }: { nbsp?: boolean } = {}): string {
  const unit = (n: number, u: string) => `${n}${nbsp ? "\u00a0" : " "}${u}`;
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${unit(h, "h")} ${unit(m, "min")}` : unit(h, "h");
  if (m > 0) return s > 0 ? `${unit(m, "min")} ${unit(s, "s")}` : unit(m, "min");
  return unit(s, "s");
}
