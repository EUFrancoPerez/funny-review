import type { FileChange, Hunk, Ingestion } from "@/lib/replay/schema";

/** Changed lines of a hunk or file: additions plus deletions. */
export const changedLines = (x: { additions: number; deletions: number }): number => x.additions + x.deletions;

/** What the planner works on: everything a chapter can own. Filler is listed, never planned. */
export interface PlanningScope {
  /** Paths of filler files (lockfiles, snapshots, generated, minified, vendored). */
  fillerPaths: ReadonlySet<string>;
  /** Filler files, in GitHub file order. Their bodies never go to the model. */
  fillerFiles: FileChange[];
  /** Non-filler hunks, in H order. Each one belongs in exactly one chapter. */
  hunks: Hunk[];
  /** Non-filler files without hunks (`noDiff`), in file order. Placed in chapters by path. */
  diffless: FileChange[];
  /** Changed lines in non-filler hunks: what the model actually reads, and what the size cap counts. */
  lines: number;
}

export function planningScope(ingestion: Ingestion): PlanningScope {
  // Trust both signals: the per-file flag and the filler bucket (they agree for ingested PRs).
  const fillerPaths = new Set([
    ...ingestion.filler.files,
    ...ingestion.files.filter((f) => f.isFiller).map((f) => f.path),
  ]);
  const hunks = ingestion.hunks.filter((h) => !fillerPaths.has(h.file));
  return {
    fillerPaths,
    fillerFiles: ingestion.files.filter((f) => fillerPaths.has(f.path)),
    hunks,
    diffless: ingestion.files.filter((f) => f.noDiff && !fillerPaths.has(f.path)),
    lines: hunks.reduce((sum, h) => sum + changedLines(h), 0),
  };
}
