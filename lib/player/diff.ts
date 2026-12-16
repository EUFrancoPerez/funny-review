/**
 * Turns replay hunks into rows the diff viewer can draw. The text always comes from `Hunk.text`
 * (GitHub's patch), never from model output.
 */
import { parseHunkHeader } from "@/lib/diff/hunks";
import type { Chapter, FileChange, Hunk, Replay } from "@/lib/replay/schema";

export type DiffRowKind = "add" | "del" | "context" | "meta";

export interface DiffRow {
  kind: DiffRowKind;
  /** The raw patch line, prefix included (`+`, `-`, ` ` or `\`), without a trailing `\r`. */
  text: string;
  /** Line number in the old file, or null for added and meta lines. */
  oldNo: number | null;
  /** Line number in the new file, or null for removed and meta lines. */
  newNo: number | null;
}

export interface ParsedHunk {
  /** The `@@ -a,b +c,d @@ context` line. */
  header: string;
  rows: DiffRow[];
}

const stripCr = (line: string) => (line.endsWith("\r") ? line.slice(0, -1) : line);

/**
 * Splits a hunk's text into rows with old/new line numbers counted from its `@@` header.
 * Splits at `/\r?\n/` and drops a trailing `\r`, so CRLF files render like LF ones.
 * `\ No newline at end of file` is a meta row with no line numbers.
 */
export function parseHunkText(text: string): ParsedHunk {
  const [first = "", ...rest] = text.split(/\r?\n/);
  const header = stripCr(first);
  const range = parseHunkHeader(header);
  let oldNo = range?.oldStart ?? 0;
  let newNo = range?.newStart ?? 0;

  const rows = rest.map((raw): DiffRow => {
    const line = stripCr(raw);
    switch (line[0]) {
      case "+":
        return { kind: "add", text: line, oldNo: null, newNo: newNo++ };
      case "-":
        return { kind: "del", text: line, oldNo: oldNo++, newNo: null };
      case "\\":
        return { kind: "meta", text: line, oldNo: null, newNo: null };
      default:
        // " " context, or an empty line from a tool that trimmed the leading space.
        return { kind: "context", text: line, oldNo: oldNo++, newNo: newNo++ };
    }
  });

  return { header, rows };
}

export interface FileGroup {
  path: string;
  /** The file entry, when the replay lists it (it always should). */
  file?: FileChange;
  hunks: Hunk[];
  additions: number;
  deletions: number;
}

/**
 * A chapter's hunks, grouped by file.
 *
 * Files come in the order the chapter first mentions them (the planner's build order, not
 * GitHub's alphabetical order). Hunks inside a file follow replay order (patch order), so line
 * numbers only ever go down the page. Unknown and repeated hunk IDs are skipped.
 */
export function chapterFileGroups(replay: Pick<Replay, "hunks" | "files">, chapter: Pick<Chapter, "hunkIds">): FileGroup[] {
  const position = new Map(replay.hunks.map((h, i) => [h.id, i]));
  const files = new Map(replay.files.map((f) => [f.path, f]));
  const groups = new Map<string, Hunk[]>();

  for (const id of new Set(chapter.hunkIds)) {
    const at = position.get(id);
    if (at === undefined) continue;
    const hunk = replay.hunks[at]!;
    const list = groups.get(hunk.file);
    if (list) list.push(hunk);
    else groups.set(hunk.file, [hunk]);
  }

  return [...groups].map(([path, hunks]) => {
    hunks.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
    return {
      path,
      file: files.get(path),
      hunks,
      additions: hunks.reduce((s, h) => s + h.additions, 0),
      deletions: hunks.reduce((s, h) => s + h.deletions, 0),
    };
  });
}
