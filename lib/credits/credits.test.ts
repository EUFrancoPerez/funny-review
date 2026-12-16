import { describe, expect, it } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema, type FileChange } from "@/lib/replay/schema";
import { sortedChapters } from "@/lib/review/verdicts";
import { formatDuration } from "./clock";
import { STARRING_COUNT, plotTwists, starringFiles, twistOutcome, twistWarning } from "./credits";

const replay = ReplaySchema.parse(demo);

const file = (path: string, additions: number, deletions = 0, extra: Partial<FileChange> = {}): FileChange => ({
  path,
  status: "modified",
  additions,
  deletions,
  isFiller: false,
  noDiff: false,
  ...extra,
});

describe("starringFiles", () => {
  it("picks the 5 most-touched non-filler files of the demo, most changed lines first", () => {
    expect(STARRING_COUNT).toBe(5);
    expect(starringFiles(replay).map((f) => [f.path, f.lines])).toEqual([
      ["lib/payments/client.ts", 40],
      ["components/PlanPicker.tsx", 37],
      ["app/api/webhooks/stripe/route.ts", 28],
      ["lib/subscriptions/repository.ts", 28],
      ["jobs/renewSubscriptions.ts", 24],
    ]);
  });

  it("leaves out filler and files without changed lines, and keeps GitHub order on ties", () => {
    const stars = starringFiles({
      files: [
        file("package-lock.json", 900, 0, { isFiller: true, fillerReason: "lockfile" }),
        file("b.ts", 10),
        file("hero.png", 0, 0, { noDiff: true, noDiffReason: "no_line_changes" }),
        file("a.ts", 6, 4),
        file("c.ts", 30),
      ],
    });
    expect(stars.map((f) => f.path)).toEqual(["c.ts", "b.ts", "a.ts"]);
    expect(stars[2]).toEqual({ path: "a.ts", additions: 6, deletions: 4, lines: 10 });
  });
});

describe("plotTwists", () => {
  it("lists each chapter's plot twist in chapter order", () => {
    const twists = plotTwists(sortedChapters(replay));
    expect(twists).toHaveLength(1);
    expect(twists[0]!.chapter.id).toBe("c4");
    expect(twists[0]!.twist.text).toMatch(/charged twice/);
  });
});

describe("plot twist outcomes", () => {
  it("calls a rejected twist caught, an approved one approved anyway, and the rest not reviewed", () => {
    expect(twistOutcome({ status: "rejected" })).toBe("caught");
    expect(twistOutcome({ status: "approved" })).toBe("approvedAnyway");
    expect(twistOutcome(undefined)).toBe("notReviewed");
  });

  it("warns about twists that slipped through, and stays quiet when all were caught", () => {
    expect(twistWarning(["caught", "notReviewed", "notReviewed"])).toBe("2 plot twists not reviewed");
    expect(twistWarning(["approvedAnyway", "caught"])).toBe("1 plot twist approved anyway");
    expect(twistWarning(["notReviewed", "approvedAnyway"])).toBe("1 plot twist not reviewed · 1 plot twist approved anyway");
    expect(twistWarning(["caught", "caught"])).toBeNull();
    expect(twistWarning([])).toBeNull();
  });
});

describe("formatDuration", () => {
  it("reads like '4 min 12 s'", () => {
    expect(formatDuration(252_000)).toBe("4 min 12 s");
    expect(formatDuration(252_999)).toBe("4 min 12 s");
    expect(formatDuration(240_000)).toBe("4 min");
    expect(formatDuration(45_500)).toBe("45 s");
    expect(formatDuration(0)).toBe("0 s");
    expect(formatDuration(3_720_000)).toBe("1 h 2 min");
    expect(formatDuration(7_200_000)).toBe("2 h");
    expect(formatDuration(-5)).toBe("0 s");
    expect(formatDuration(Number.NaN)).toBe("0 s");
  });
});
