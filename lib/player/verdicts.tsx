"use client";

/**
 * Chapter verdicts for one replay: the player (WO3) writes them, the Credits screen (WO5) reads them.
 *
 * Usage (anywhere under <VerdictsProvider replayId={replay.id}>):
 *
 *   const { verdicts, approve, reject, clear } = useVerdicts();
 *   verdicts["c4"]; // { status: "rejected", reason: "Retries charge twice" } | undefined
 *
 * - Keys are chapter ids (`Chapter.id`). No entry means "no verdict yet".
 * - `approve(id)` sets ✅. `reject(id, reason)` sets ❌ and needs a one-line reason: it is trimmed,
 *   and an empty one is ignored. `clear(id)` removes the verdict (undo).
 * - State is kept per tab in sessionStorage under `verdictsStorageKey(replay.id)`, so a reload keeps
 *   it and a new session starts clean. `readStoredVerdicts(replayId)` reads it outside React.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type VerdictStatus = "approved" | "rejected";

export interface Verdict {
  status: VerdictStatus;
  /** Set for rejections: the reviewer's one-line reason. */
  reason?: string;
}

/** Chapter id → verdict. */
export type Verdicts = Record<string, Verdict>;

export interface VerdictsApi {
  verdicts: Verdicts;
  approve: (chapterId: string) => void;
  reject: (chapterId: string, reason: string) => void;
  clear: (chapterId: string) => void;
}

export function verdictsStorageKey(replayId: string): string {
  return `funny-review:verdicts:${replayId}`;
}

function isVerdict(value: unknown): value is Verdict {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (v.status === "approved") return v.reason === undefined || typeof v.reason === "string";
  return v.status === "rejected" && typeof v.reason === "string" && v.reason.trim().length > 0;
}

/** Verdicts saved for a replay in this tab. Unreadable or malformed entries are dropped. */
export function readStoredVerdicts(replayId: string): Verdicts {
  try {
    const raw = window.sessionStorage.getItem(verdictsStorageKey(replayId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => isVerdict(v))) as Verdicts;
  } catch {
    return {};
  }
}

function writeStoredVerdicts(replayId: string, verdicts: Verdicts): void {
  try {
    window.sessionStorage.setItem(verdictsStorageKey(replayId), JSON.stringify(verdicts));
  } catch {
    // Storage full or blocked (private mode): verdicts still work for this page view.
  }
}

const VerdictsContext = createContext<VerdictsApi | null>(null);

export function VerdictsProvider({ replayId, children }: { replayId: string; children: ReactNode }) {
  const [verdicts, setVerdicts] = useState<Verdicts>({});
  // Which replay's stored verdicts are loaded. Saving waits for it, so the empty first render
  // (sessionStorage doesn't exist during SSR) never overwrites what the tab already saved.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    setVerdicts(readStoredVerdicts(replayId));
    setLoadedFor(replayId);
  }, [replayId]);

  useEffect(() => {
    if (loadedFor === replayId) writeStoredVerdicts(replayId, verdicts);
  }, [verdicts, loadedFor, replayId]);

  const approve = useCallback((id: string) => {
    setVerdicts((prev) => ({ ...prev, [id]: { status: "approved" } }));
  }, []);

  const reject = useCallback((id: string, reason: string) => {
    const oneLine = reason.replace(/\s+/g, " ").trim();
    if (!oneLine) return;
    setVerdicts((prev) => ({ ...prev, [id]: { status: "rejected", reason: oneLine } }));
  }, []);

  const clear = useCallback((id: string) => {
    setVerdicts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const value = useMemo(() => ({ verdicts, approve, reject, clear }), [verdicts, approve, reject, clear]);

  return <VerdictsContext value={value}>{children}</VerdictsContext>;
}

export function useVerdicts(): VerdictsApi {
  const api = useContext(VerdictsContext);
  if (!api) throw new Error("useVerdicts() must be used inside <VerdictsProvider>.");
  return api;
}
