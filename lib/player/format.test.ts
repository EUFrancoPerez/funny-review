import { describe, expect, it } from "vitest";
import type { FileChange } from "@/lib/replay/schema";
import {
  chapterIcon,
  chapterNumber,
  chaptersLabel,
  coverageLabel,
  coveragePercent,
  minutesLabel,
  noDiffReason,
  pluralize,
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

  it("summarizes chapters and minutes", () => {
    const stats = { totalLines: 10, coveredLines: 10, estMinutes: 3.6 };
    expect(chaptersLabel({ chapters: new Array(6), stats })).toBe("6 chapters · ~4 min");
    expect(chaptersLabel({ chapters: new Array(1), stats: { ...stats, estMinutes: 0 } })).toBe("1 chapter · ~1 min");
    expect(minutesLabel(0.2)).toBe("~1 min");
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
