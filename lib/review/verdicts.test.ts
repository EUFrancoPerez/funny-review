import { describe, expect, it } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema } from "@/lib/replay/schema";
import {
  REASON_LIMIT,
  cleanReason,
  reviewEvent,
  sanitizeVerdicts,
  sortedChapters,
  summarizeVerdicts,
} from "./verdicts";

const replay = ReplaySchema.parse(demo);
const chapters = sortedChapters(replay);

describe("summarizeVerdicts", () => {
  it("splits chapters into approved, rejected (with reasons) and not reviewed, in chapter order", () => {
    const summary = summarizeVerdicts(chapters, {
      c4: { status: "rejected", reason: "retries charge the card twice" },
      c2: { status: "approved" },
      c1: { status: "approved" },
    });
    expect(summary.approved.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(summary.rejected).toEqual([{ chapter: chapters[3], reason: "retries charge the card twice" }]);
    expect(summary.notReviewed.map((c) => c.id)).toEqual(["c3", "c5", "c6"]);
  });

  it("counts chapters without a verdict as neither approved nor rejected, and ignores unknown ids", () => {
    const summary = summarizeVerdicts(chapters, { c99: { status: "rejected", reason: "ghost" } });
    expect(summary.approved).toHaveLength(0);
    expect(summary.rejected).toHaveLength(0);
    expect(summary.notReviewed).toHaveLength(6);
  });
});

describe("reviewEvent", () => {
  it("requests changes when anything was rejected, otherwise comments, never approves", () => {
    expect(reviewEvent(summarizeVerdicts(chapters, { c4: { status: "rejected", reason: "no" } }))).toBe("REQUEST_CHANGES");
    expect(reviewEvent(summarizeVerdicts(chapters, { c1: { status: "approved" }, c2: { status: "approved" } }))).toBe("COMMENT");
    const everythingApproved = Object.fromEntries(chapters.map((c) => [c.id, { status: "approved" as const }]));
    expect(reviewEvent(summarizeVerdicts(chapters, everythingApproved))).toBe("COMMENT");
    expect(reviewEvent(summarizeVerdicts(chapters, {}))).toBe("COMMENT");
  });
});

describe("sanitizeVerdicts", () => {
  it("keeps statuses and one-line reasons for known chapters only", () => {
    const clean = sanitizeVerdicts(replay, {
      c1: { status: "approved", reason: "sneaky text on an approval", extra: "<script>" },
      c4: { status: "rejected", reason: "  retries\n\ncharge   the card\ttwice  ", note: "ignored" },
      c5: { status: "rejected", reason: "   " },
      c6: { status: "maybe" },
      c99: { status: "rejected", reason: "unknown chapter" },
      __proto__: { status: "approved" },
    });
    expect(clean).toEqual({
      c1: { status: "approved" },
      c4: { status: "rejected", reason: "retries charge the card twice" },
    });
  });

  it("caps reasons at 300 characters", () => {
    const clean = sanitizeVerdicts(replay, { c4: { status: "rejected", reason: "x".repeat(1000) } });
    expect(clean.c4!.reason).toHaveLength(REASON_LIMIT);
    expect(cleanReason(`${"é".repeat(299)}🙂🙂`)).toBe(`${"é".repeat(299)}🙂`);
  });

  it("returns nothing for input that isn't an object of verdicts", () => {
    expect(sanitizeVerdicts(replay, null)).toEqual({});
    expect(sanitizeVerdicts(replay, "c4")).toEqual({});
    expect(sanitizeVerdicts(replay, [{ status: "approved" }])).toEqual({});
    expect(sanitizeVerdicts(replay, { c1: "approved" })).toEqual({});
  });
});
