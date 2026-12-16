/**
 * Chiron Work Orders for rejected chapters: ready-to-paste messages for Chiron's Plan chat.
 * Deterministic templates from the replay and the rejection reason (no model call). Pure, safe on
 * server and client. Chiron is reached by copy-paste only; nothing is sent anywhere from here.
 */
import type { Verdicts } from "@/lib/player/verdicts";
import type { Replay } from "@/lib/replay/schema";
import { chapterFiles, shortSha, type ChapterFile } from "./files";
import { oneLine, sanitizeVerdicts, sortedChapters, summarizeVerdicts } from "./verdicts";

export interface ChironWorkOrder {
  chapterId: string;
  /** 1-based chapter position. */
  order: number;
  /** `Fix: <reason> (ch <n>: <chapter title>)`, the reason cut at TITLE_REASON_LIMIT characters. */
  title: string;
  /** The rejection reason, one line. */
  reason: string;
  /** The whole message, starting with "Create a Work Order:". Plain markdown. */
  text: string;
}

/** Separates Work Orders in "Copy all". */
export const WORK_ORDER_SEPARATOR = "\n\n---\n\n";

/** Longest part of the rejection reason a Work Order's title carries, in characters. */
export const TITLE_REASON_LIMIT = 80;

/**
 * The Work Order's title says what to fix (the reviewer's reason), then where: `Fix: Retries must
 * reuse the idempotency key (ch 4: Retry transient payment failures)`. The chapter title alone read
 * as if the feature itself were the bug.
 */
export function workOrderTitle(reason: string, chapter: { order: number; title: string }): string {
  const chars = Array.from(oneLine(reason));
  const what =
    chars.length <= TITLE_REASON_LIMIT ? chars.join("") : `${chars.slice(0, TITLE_REASON_LIMIT - 1).join("").trimEnd()}…`;
  return `Fix: ${what} (ch ${chapter.order}: ${oneLine(chapter.title)})`;
}

function fileLine(file: ChapterFile): string {
  if (file.noDiff) return `  - ${file.path} (no diff)`;
  return `  - ${file.path} ${file.ranges.join(", ")}`;
}

/**
 * One Work Order per rejected chapter, in build order: Title, Problem (the chapter's why and the
 * reason in quotes), Requirements, Acceptance criteria from the reason, and Context (PR link,
 * chapter n/N, files with their @@ ranges, the plot twist if there is one).
 */
export function chironWorkOrders(replay: Replay, verdicts: Verdicts): ChironWorkOrder[] {
  const { pr } = replay;
  const chapters = sortedChapters(replay);
  const { rejected } = summarizeVerdicts(chapters, sanitizeVerdicts(replay, verdicts));

  return rejected.map(({ chapter, reason }) => {
    const title = workOrderTitle(reason, chapter);
    const files = chapterFiles(replay, chapter);
    const others = chapters.length - 1;
    const twist = chapter.risk.plotTwist;

    const text = [
      "Create a Work Order:",
      "",
      `Title: ${title}`,
      "",
      "Problem:",
      oneLine(chapter.why),
      `A reviewer rejected this chapter of PR #${pr.number}: "${reason}"`,
      "",
      "Requirements:",
      `- Fix what the reviewer flagged: ${reason}`,
      "- Keep the change inside this chapter's files unless the fix needs more",
      others > 0
        ? `- Leave the other ${others === 1 ? "chapter" : `${others} chapters`} of the PR as they are`
        : "- Keep the rest of the PR as it is",
      "",
      "Acceptance criteria:",
      `- The issue is fixed: ${reason}`,
      "- A test covers it",
      "- Other chapters' behavior is unchanged",
      "",
      "Context:",
      `- PR: ${pr.url} (${pr.headRef} → ${pr.baseRef}, head ${shortSha(pr.headSha)})`,
      `- Chapter ${chapter.order}/${chapters.length}: ${oneLine(chapter.title)}`,
      ...(files.length > 0 ? ["- Files touched:", ...files.map(fileLine)] : []),
      ...(twist ? [`- Plot twist: ${oneLine(twist.text)}`] : []),
    ].join("\n");

    return { chapterId: chapter.id, order: chapter.order, title, reason, text };
  });
}

/** Every Work Order in one paste, separated by `---`. */
export function allWorkOrdersText(workOrders: readonly ChironWorkOrder[]): string {
  return workOrders.map((wo) => wo.text).join(WORK_ORDER_SEPARATOR);
}
