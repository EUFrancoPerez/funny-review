/**
 * What the Credits screen lists besides the verdicts. Pure functions, safe on server and client.
 */
import type { Chapter, FileChange, PlotTwist, Replay } from "@/lib/replay/schema";

export const STARRING_COUNT = 5;

export interface StarringFile {
  path: string;
  additions: number;
  deletions: number;
  /** additions + deletions. */
  lines: number;
}

/**
 * "Starring": the most-touched non-filler files by changed lines (additions + deletions), most
 * first. Ties keep GitHub's file order. Files without changed lines (binary, plain renames) are out.
 */
export function starringFiles(replay: Pick<Replay, "files">, count: number = STARRING_COUNT): StarringFile[] {
  return replay.files
    .filter((f: FileChange) => !f.isFiller && f.additions + f.deletions > 0)
    .map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions, lines: f.additions + f.deletions }))
    .sort((a, b) => b.lines - a.lines)
    .slice(0, Math.max(0, count));
}

export interface CreditsTwist {
  chapter: Chapter;
  twist: PlotTwist;
}

/** "Plot twists": every chapter's plot twist, in the order of the chapters given. */
export function plotTwists(chapters: readonly Chapter[]): CreditsTwist[] {
  return chapters.flatMap((chapter) => (chapter.risk.plotTwist ? [{ chapter, twist: chapter.risk.plotTwist }] : []));
}

/**
 * What the reviewer did with a plot twist's chapter: rejected it (`caught`), approved it anyway, or
 * gave it no verdict.
 */
export type TwistOutcome = "caught" | "approvedAnyway" | "notReviewed";

export function twistOutcome(verdict: { status: "approved" | "rejected" } | undefined): TwistOutcome {
  if (verdict?.status === "rejected") return "caught";
  if (verdict?.status === "approved") return "approvedAnyway";
  return "notReviewed";
}

/**
 * The warning above the Credits' actions when plot twists slipped through: `2 plot twists not
 * reviewed`, `1 plot twist approved anyway`, or both (`·`-joined). Null when every twist was caught.
 */
export function twistWarning(outcomes: readonly TwistOutcome[]): string | null {
  const count = (o: TwistOutcome) => outcomes.filter((x) => x === o).length;
  const twists = (n: number) => `${n} plot ${n === 1 ? "twist" : "twists"}`;
  const parts = [
    ...(count("notReviewed") > 0 ? [`${twists(count("notReviewed"))} not reviewed`] : []),
    ...(count("approvedAnyway") > 0 ? [`${twists(count("approvedAnyway"))} approved anyway`] : []),
  ];
  return parts.length > 0 ? parts.join(" · ") : null;
}
