import type { Hunk } from "@/lib/replay/schema";

/** A hunk before it gets its H-number. */
export type HunkDraft = Omit<Hunk, "id">;

export interface HunkRange {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
}

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Parses the ranges of a `@@ -a,b +c,d @@` line. A missing count means 1, as in unified diff. */
export function parseHunkHeader(line: string): HunkRange | null {
  const m = HEADER.exec(line);
  if (!m) return null;
  return {
    oldStart: Number(m[1]),
    oldLines: m[2] === undefined ? 1 : Number(m[2]),
    newStart: Number(m[3]),
    newLines: m[4] === undefined ? 1 : Number(m[4]),
  };
}

interface Line {
  /** Offset of the first character of the line. */
  start: number;
  /** Offset of the line's `\n`, or patch length. A `\r` before it stays part of the line. */
  end: number;
}

/**
 * The patch's lines, split at `\n` only. Git ends every patch line with `\n`; a `\r` before it is
 * the file's own CRLF content, so it stays in the line (and in the hunk text).
 */
function* lines(patch: string): Generator<Line> {
  let start = 0;
  while (start < patch.length) {
    const nl = patch.indexOf("\n", start);
    const end = nl === -1 ? patch.length : nl;
    yield { start, end };
    start = end + 1;
  }
}

/**
 * Splits one file's GitHub patch into hunks at its `@@` lines.
 *
 * Each hunk's `text` is the exact slice of the patch from its `@@` line up to, but not including,
 * the `\n` before the next `@@` line, so `hunks.map(h => h.text).join("\n")` rebuilds the patch
 * byte for byte, CRLF content included. Anything before the first `@@` line is not part of a hunk.
 */
export function splitPatch(file: string, patch: string | null | undefined): HunkDraft[] {
  if (!patch) return [];

  const drafts: HunkDraft[] = [];
  let current: { header: string; range: HunkRange; start: number; end: number; additions: number; deletions: number } | null =
    null;

  const close = () => {
    if (!current) return;
    drafts.push({
      file,
      header: current.header,
      ...current.range,
      text: patch.slice(current.start, current.end),
      additions: current.additions,
      deletions: current.deletions,
    });
  };

  for (const line of lines(patch)) {
    const content = patch.slice(line.start, line.end);
    const range = content.startsWith("@@") ? parseHunkHeader(content) : null;
    if (range) {
      close();
      const header = content.endsWith("\r") ? content.slice(0, -1) : content;
      current = { header, range, start: line.start, end: line.end, additions: 0, deletions: 0 };
      continue;
    }
    if (!current) continue;
    current.end = line.end;
    if (content.startsWith("+")) current.additions++;
    else if (content.startsWith("-")) current.deletions++;
  }
  close();

  return drafts;
}

/** Numbers hunks H1..Hn in the order given: file order first, then patch order within a file. */
export function numberHunks(perFile: ReadonlyArray<ReadonlyArray<HunkDraft>>): Hunk[] {
  let n = 0;
  return perFile.flatMap((drafts) => drafts.map((draft) => ({ id: `H${++n}`, ...draft })));
}

/** Splits every file's patch and numbers the hunks H1..Hn. Deterministic for the same input. */
export function buildHunks(files: ReadonlyArray<{ path: string; patch?: string | null }>): Hunk[] {
  return numberHunks(files.map((f) => splitPatch(f.path, f.patch)));
}
