/**
 * The GitHub review body for a replay and its verdicts. Pure, safe on server and client: the
 * Credits screen copies exactly what the posting route posts.
 */
import { pluralize } from "@/lib/player/format";
import type { Verdicts } from "@/lib/player/verdicts";
import type { Replay } from "@/lib/replay/schema";
import { chapterFiles, shortSha } from "./files";
import { oneLine, sanitizeVerdicts, sortedChapters, summarizeVerdicts } from "./verdicts";

export const REVIEW_HEADER = "Reviewed with Funny Review: Don't read the PR. Replay it.";

/** A chapter lists this many files at most; the rest become "and N more". */
export const MAX_FILES_PER_CHAPTER = 10;
const MAX_FILLER_LISTED = 5;

export const VERDICT_MARK = { approved: "✅", rejected: "❌", notReviewed: "⏭" } as const;

/** Word joiner (U+2060): invisible, and it stops GitHub from seeing a mention, reference or link. */
const WJ = "\u2060";
/** Bidi embeddings, overrides and isolates, which can make text display differently from what it says. */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * Free text (titles from the planner, reasons from the reviewer) as inert inline markdown: one line,
 * no emphasis, links, images, HTML, entities or tables. A posted review speaks as the server's
 * account, so it must not ping anyone, reference other issues or carry links nobody meant to post.
 * A word joiner breaks up what GitHub would otherwise turn into one:
 * - `@user` / `@org/team` mentions (and `a@b.co` email links),
 * - `#12`, `owner/repo#12` and `GH-12` references (a cross-repo one adds "mentioned this" to that issue),
 * - `https://…` and `www.…` autolinks.
 * `&` is escaped so `&#64;user` or `&commat;user` stay literal instead of decoding into a mention.
 */
export function mdInline(text: string): string {
  return oneLine(text)
    .replace(BIDI_CONTROLS, "")
    .replace(/[\\`*_[\]<>|~&]/g, "\\$&")
    .replace(/@(?=[A-Za-z0-9])/g, `@${WJ}`)
    .replace(/#(?=\d)/g, `#${WJ}`)
    .replace(/(GH)-(?=\d)/gi, `$1${WJ}-`)
    .replace(/:\/\//g, `${WJ}://`)
    .replace(/(www)\./gi, `$1${WJ}.`);
}

/** Text as a code span, with a fence longer than any backtick run inside it. */
export function codeSpan(text: string): string {
  const line = oneLine(text);
  const longest = Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = line.startsWith("`") || line.endsWith("`") ? " " : "";
  return `${fence}${pad}${line}${pad}${fence}`;
}

function fileList(paths: string[], limit: number): string {
  const shown = paths.slice(0, limit).map(codeSpan).join(", ");
  const more = paths.length - limit;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

/**
 * Every chapter in build order with its verdict (✅ / ❌ / ⏭), the rejection reason, the plot twist
 * and the chapter's files, under a header line and a link back to the PR. Verdicts go through
 * sanitizeVerdicts first, so reasons are one line and unknown chapter ids are ignored.
 */
export function reviewMarkdown(replay: Replay, verdicts: Verdicts): string {
  const { pr } = replay;
  const chapters = sortedChapters(replay);
  const clean = sanitizeVerdicts(replay, verdicts);
  const summary = summarizeVerdicts(chapters, clean);
  const total = chapters.length;

  const lines: string[] = [
    `### 🎬 ${REVIEW_HEADER}`,
    "",
    `**[${mdInline(`${pr.owner}/${pr.repo}`)}#${pr.number}](${pr.url})** · ${mdInline(pr.title)} · at \`${shortSha(pr.headSha)}\``,
    "",
    `**${summary.approved.length} ${VERDICT_MARK.approved} approved · ${summary.rejected.length} ${VERDICT_MARK.rejected} rejected · ${summary.notReviewed.length} ${VERDICT_MARK.notReviewed} not reviewed** (${pluralize(total, "chapter")})`,
    "",
  ];

  for (const chapter of chapters) {
    const verdict = clean[chapter.id];
    const mark = verdict ? VERDICT_MARK[verdict.status] : VERDICT_MARK.notReviewed;
    const label = verdict?.status === "approved" ? "approved" : verdict?.status === "rejected" ? "rejected" : "not reviewed";
    lines.push(`- ${mark} **${chapter.order}/${total} · ${mdInline(chapter.title)}** · ${label}`);
    if (verdict?.status === "rejected" && verdict.reason) lines.push(`  - Reason: ${mdInline(verdict.reason)}`);
    if (chapter.risk.plotTwist) lines.push(`  - 💥 Plot twist: ${mdInline(chapter.risk.plotTwist.text)}`);
    const paths = chapterFiles(replay, chapter).map((f) => f.path);
    if (paths.length > 0) lines.push(`  - Files: ${fileList(paths, MAX_FILES_PER_CHAPTER)}`);
  }

  if (replay.filler.files.length > 0) {
    lines.push(
      "",
      `_Filler not replayed: ${fileList(replay.filler.files, MAX_FILLER_LISTED)} (${pluralize(replay.filler.lines, "line")})._`,
    );
  }

  return lines.join("\n");
}
