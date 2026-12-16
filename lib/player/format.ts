/**
 * Display helpers for the player. Pure functions, no React, safe on server and client.
 */
import type { Chapter, FileChange, Intent, Replay, ReplayStats, RiskLevel } from "@/lib/replay/schema";

const numberFormat = new Intl.NumberFormat("en-US");

/** `2431` → `"2,431"` (en-US separators, whatever the visitor's locale, so SSR and client agree). */
export function formatCount(n: number): string {
  return numberFormat.format(n);
}

/** `pluralize(1, "file")` → `"1 file"`, `pluralize(17, "file")` → `"17 files"`. */
export function pluralize(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/** Estimated watch time, never below a minute: `~4 min`. */
export function minutesLabel(estMinutes: number): string {
  return `~${Math.max(1, Math.round(estMinutes))} min`;
}

/** The header's headline: `2,144 code lines → 7 chapters` (filler lines aren't counted). */
export function linesToChaptersLabel(replay: Pick<Replay, "chapters" | "stats">): string {
  const lines = replay.stats.totalLines;
  return `${formatCount(lines)} code ${lines === 1 ? "line" : "lines"} → ${pluralize(replay.chapters.length, "chapter")}`;
}

/**
 * Under the headline: `~6 min review · 419 filler lines skipped`. The minutes are the estimated
 * time to review the replay (Play alone is shorter). No filler part when nothing was skipped.
 */
export function reviewTimeLabel(replay: Pick<Replay, "stats" | "filler">): string {
  const time = `${minutesLabel(replay.stats.estMinutes)} review`;
  return replay.filler.lines > 0 ? `${time} · ${pluralize(replay.filler.lines, "filler line")} skipped` : time;
}

/**
 * `Plot twist 2 of 3`, counted in build order (just `Plot twist` when the replay has only one), or
 * null when the chapter has no plot twist.
 */
export function plotTwistLabel(chapters: readonly Pick<Chapter, "id" | "order" | "risk">[], chapterId: string): string | null {
  const twisted = chapters.filter((c) => c.risk.plotTwist).sort((a, b) => a.order - b.order);
  const at = twisted.findIndex((c) => c.id === chapterId);
  if (at === -1) return null;
  return twisted.length === 1 ? "Plot twist" : `Plot twist ${at + 1} of ${twisted.length}`;
}

/** Whole percent of changed lines a chapter covers. Rounds down, so it never claims 100% early. */
export function coveragePercent(stats: Pick<ReplayStats, "totalLines" | "coveredLines">): number {
  if (stats.totalLines <= 0) return 100;
  return Math.max(0, Math.min(100, Math.floor((stats.coveredLines / stats.totalLines) * 100)));
}

/** Coverage meter text: `100% of 2,431 lines covered`. */
export function coverageLabel(stats: Pick<ReplayStats, "totalLines" | "coveredLines">): string {
  return `${coveragePercent(stats)}% of ${pluralize(stats.totalLines, "line")} covered`;
}

export interface IconMeta {
  emoji: string;
  label: string;
}

export const INTENT_META: Record<Intent, IconMeta> = {
  data: { emoji: "🗄️", label: "Data" },
  api: { emoji: "🌐", label: "API" },
  logic: { emoji: "🧠", label: "Logic" },
  ui: { emoji: "🎨", label: "UI" },
  tests: { emoji: "🧪", label: "Tests" },
  config: { emoji: "⚙️", label: "Config" },
  docs: { emoji: "📝", label: "Docs" },
  refactor: { emoji: "♻️", label: "Refactor" },
  other: { emoji: "📦", label: "Other" },
};

export const UNSORTED_META: IconMeta = { emoji: "🧺", label: "Unsorted" };

/** The icon a chapter shows: its intent, or the catch-all basket for the Unsorted chapter. */
export function chapterIcon(chapter: Pick<Chapter, "intent" | "unsorted">): IconMeta {
  return chapter.unsorted ? UNSORTED_META : INTENT_META[chapter.intent];
}

export const RISK_LABEL: Record<RiskLevel, string> = {
  none: "No risk",
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

/** `1` → `"01"`. */
export function chapterNumber(order: number): string {
  return String(order).padStart(2, "0");
}

/** Why a file shows no diff, worded from what GitHub tells us (see NoDiffReason). */
export function noDiffReason(file: FileChange | undefined): string {
  if (!file) return "GitHub sent no patch for this file.";
  if (file.noDiffReason === "too_large") {
    return `Too large for GitHub to show (${pluralize(file.additions + file.deletions, "changed line")}).`;
  }
  if ((file.status === "renamed" || file.status === "copied") && file.previousPath) {
    return `${file.status === "renamed" ? "Renamed" : "Copied"} from ${file.previousPath}, no line changes.`;
  }
  if (file.status === "added") return "New binary or empty file, no text to show.";
  if (file.status === "removed") return "Deleted binary or empty file, no text to show.";
  return "Binary file or mode change, no line changes.";
}
