/**
 * The files a chapter touches, as reviews and Work Orders list them. Pure, safe on server and client.
 */
import { chapterFileGroups } from "@/lib/player/diff";
import type { Chapter, Replay } from "@/lib/replay/schema";

export interface ChapterFile {
  path: string;
  /** `@@ -a,b +c,d @@` of each of the chapter's hunks in this file, in patch order. Empty for diffless files. */
  ranges: string[];
  additions: number;
  deletions: number;
  /** A file without hunks (binary, rename, too large), placed in the chapter by path. */
  noDiff: boolean;
}

/** The `@@ -a,b +c,d @@` part of a hunk header, without the trailing context. */
export function hunkRange(header: string): string {
  return header.match(/^@@ [^@]* @@/)?.[0] ?? header.trim();
}

/**
 * A chapter's files: those with hunks first, in the chapter's build order (the diff viewer's order),
 * then its diffless files.
 */
export function chapterFiles(replay: Pick<Replay, "hunks" | "files">, chapter: Pick<Chapter, "hunkIds" | "files">): ChapterFile[] {
  const withHunks: ChapterFile[] = chapterFileGroups(replay, chapter).map((group) => ({
    path: group.path,
    ranges: group.hunks.map((h) => hunkRange(h.header)),
    additions: group.additions,
    deletions: group.deletions,
    noDiff: false,
  }));
  const seen = new Set(withHunks.map((f) => f.path));
  const diffless: ChapterFile[] = [];
  for (const path of chapter.files ?? []) {
    if (seen.has(path)) continue;
    seen.add(path);
    const file = replay.files.find((f) => f.path === path);
    diffless.push({ path, ranges: [], additions: file?.additions ?? 0, deletions: file?.deletions ?? 0, noDiff: true });
  }
  return [...withHunks, ...diffless];
}

/** `9f3c2a71e4…` → `9f3c2a7`. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}
