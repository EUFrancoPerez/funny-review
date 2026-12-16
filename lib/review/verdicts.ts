/**
 * Verdicts → what a review says. Pure functions, no React, safe on server and client.
 *
 * The Credits screen, the review markdown, the Chiron Work Orders and the posting route all read
 * verdicts through these helpers, so the copied review and the posted one always agree.
 */
import type { Verdict, Verdicts } from "@/lib/player/verdicts";
import type { Chapter, Replay } from "@/lib/replay/schema";

/** Longest rejection reason a review carries, in characters (the player's input stops at 200). */
export const REASON_LIMIT = 300;

export type ReviewEvent = "REQUEST_CHANGES" | "COMMENT";

/** Collapses every run of whitespace (newlines included) to one space and trims. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** A reason as a review carries it: one line, at most REASON_LIMIT characters (code points). */
export function cleanReason(text: string): string {
  const line = oneLine(text);
  const chars = Array.from(line);
  return chars.length <= REASON_LIMIT ? line : chars.slice(0, REASON_LIMIT).join("").trimEnd();
}

/** Chapters in build order (`order`), whatever order the replay lists them in. */
export function sortedChapters(replay: Pick<Replay, "chapters">): Chapter[] {
  return [...replay.chapters].sort((a, b) => a.order - b.order);
}

/**
 * Keeps only what a review may use from untrusted verdicts (a request body, sessionStorage):
 * a status per KNOWN chapter id, and for rejections a one-line reason capped at REASON_LIMIT.
 * Unknown chapter ids, other fields, approvals' reasons and rejections without a reason are dropped.
 */
export function sanitizeVerdicts(replay: Pick<Replay, "chapters">, raw: unknown): Verdicts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const input = raw as Record<string, unknown>;
  const clean: Verdicts = {};
  for (const chapter of replay.chapters) {
    if (!Object.hasOwn(input, chapter.id)) continue;
    const value = input[chapter.id];
    if (!value || typeof value !== "object") continue;
    const { status, reason } = value as Record<string, unknown>;
    if (status === "approved") {
      clean[chapter.id] = { status: "approved" };
    } else if (status === "rejected" && typeof reason === "string") {
      const line = cleanReason(reason);
      if (line) clean[chapter.id] = { status: "rejected", reason: line };
    }
  }
  return clean;
}

export interface RejectedChapter {
  chapter: Chapter;
  reason: string;
}

export interface VerdictSummary {
  approved: Chapter[];
  rejected: RejectedChapter[];
  /** Chapters without a verdict. They count neither as approved nor as rejected. */
  notReviewed: Chapter[];
}

/** Splits chapters (in the order given) by verdict. Verdicts for other ids are ignored. */
export function summarizeVerdicts(chapters: readonly Chapter[], verdicts: Verdicts): VerdictSummary {
  const summary: VerdictSummary = { approved: [], rejected: [], notReviewed: [] };
  for (const chapter of chapters) {
    const verdict: Verdict | undefined = Object.hasOwn(verdicts, chapter.id) ? verdicts[chapter.id] : undefined;
    if (verdict?.status === "approved") summary.approved.push(chapter);
    else if (verdict?.status === "rejected") summary.rejected.push({ chapter, reason: verdict.reason ?? "" });
    else summary.notReviewed.push(chapter);
  }
  return summary;
}

/** REQUEST_CHANGES when any chapter was rejected, otherwise COMMENT. Never APPROVE. */
export function reviewEvent(summary: Pick<VerdictSummary, "rejected">): ReviewEvent {
  return summary.rejected.length > 0 ? "REQUEST_CHANGES" : "COMMENT";
}
