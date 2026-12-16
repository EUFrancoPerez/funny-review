import { describe, expect, it } from "vitest";
import type { Chapter, FileChange } from "@/lib/replay/schema";
import {
  chapterIcon,
  chapterNumber,
  coverageLabel,
  coveragePercent,
  linesToChaptersLabel,
  minutesLabel,
  noDiffReason,
  plotTwistLabel,
  pluralize,
  reviewTimeLabel,
} from "./format";

const file = (over: Partial<FileChange>): FileChange => ({
  path: "a.png",
  status: "added",
  additions: 0,
  deletions: 0,
  isFiller: false,
  noDiff: true,
  noDiffReason: "no_line_changes",
  ...over,
});

describe("player format helpers", () => {
  it("formats the coverage meter with en-US separators", () => {
    expect(coverageLabel({ totalLines: 2431, coveredLines: 2431 })).toBe("100% of 2,431 lines covered");
    expect(coverageLabel({ totalLines: 1, coveredLines: 1 })).toBe("100% of 1 line covered");
  });

  it("never rounds coverage up to 100% while lines are uncovered", () => {
    expect(coveragePercent({ totalLines: 1000, coveredLines: 999 })).toBe(99);
    expect(coveragePercent({ totalLines: 0, coveredLines: 0 })).toBe(100);
  });

  it("headlines code lines → chapters, with the review time and the skipped filler under it", () => {
    const stats = { totalLines: 2144, coveredLines: 2144, estMinutes: 6.1 };
    expect(linesToChaptersLabel({ chapters: new Array(7), stats })).toBe("2,144 code lines → 7 chapters");
    expect(linesToChaptersLabel({ chapters: new Array(1), stats: { ...stats, totalLines: 1 } })).toBe("1 code line → 1 chapter");
    expect(reviewTimeLabel({ stats, filler: { files: ["package-lock.json"], lines: 419 } })).toBe(
      "~6 min review · 419 filler lines skipped",
    );
    expect(reviewTimeLabel({ stats: { ...stats, estMinutes: 0 }, filler: { files: [], lines: 0 } })).toBe("~1 min review");
    expect(minutesLabel(0.2)).toBe("~1 min");
  });

  it("numbers plot twists in build order, and says just \"Plot twist\" when there's one", () => {
    const twist = { text: "Boom.", hunkId: "H1" };
    const ch = (id: string, order: number, hasTwist: boolean) =>
      ({ id, order, risk: { level: "high", ...(hasTwist ? { plotTwist: twist } : {}) } }) as Pick<Chapter, "id" | "order" | "risk">;
    const chapters = [ch("c6", 6, true), ch("c1", 1, false), ch("c4", 4, true), ch("c5", 5, true)];
    expect(plotTwistLabel(chapters, "c4")).toBe("Plot twist 1 of 3");
    expect(plotTwistLabel(chapters, "c5")).toBe("Plot twist 2 of 3");
    expect(plotTwistLabel(chapters, "c6")).toBe("Plot twist 3 of 3");
    expect(plotTwistLabel(chapters, "c1")).toBeNull();
    expect(plotTwistLabel([ch("c1", 1, false), ch("c2", 2, true)], "c2")).toBe("Plot twist");
  });

  it("pluralizes and pads", () => {
    expect(pluralize(17, "file")).toBe("17 files");
    expect(pluralize(1, "file")).toBe("1 file");
    expect(pluralize(1200, "line")).toBe("1,200 lines");
    expect(chapterNumber(4)).toBe("04");
  });

  it("uses the basket icon for the Unsorted chapter", () => {
    expect(chapterIcon({ intent: "api" })).toEqual({ emoji: "🌐", label: "API" });
    expect(chapterIcon({ intent: "api", unsorted: true }).label).toBe("Unsorted");
  });

  it("words why a file has no diff", () => {
    expect(noDiffReason(file({}))).toMatch(/new binary or empty file/i);
    expect(noDiffReason(file({ status: "modified", additions: 4000, deletions: 10, noDiffReason: "too_large" }))).toBe(
      "Too large for GitHub to show (4,010 changed lines).",
    );
    expect(noDiffReason(file({ status: "renamed", previousPath: "old.ts" }))).toBe("Renamed from old.ts, no line changes.");
    expect(noDiffReason(undefined)).toMatch(/no patch/i);
  });
});
