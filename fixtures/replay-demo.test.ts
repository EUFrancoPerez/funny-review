import { describe, expect, it } from "vitest";
import { splitPatch } from "@/lib/diff/hunks";
import { classifyFiller } from "@/lib/diff/filler";
import { ReplaySchema, replayId } from "@/lib/replay/schema";
import demo from "./replay-demo.json";

const replay = ReplaySchema.parse(demo);
const lines = (h: { additions: number; deletions: number }) => h.additions + h.deletions;

describe("fixtures/replay-demo.json", () => {
  it("parses with the Replay schema", () => {
    expect(ReplaySchema.safeParse(demo).success).toBe(true);
    expect(replay.id).toBe(replayId(replay.pr));
  });

  it("is the coffee subscriptions demo PR", () => {
    expect(replay.pr.title).toBe("feat: coffee subscriptions with auto-renew, payment retries and receipts");
    expect(replay.chapters).toHaveLength(6);
    expect(replay.hunks.length).toBeGreaterThanOrEqual(14);
    expect(replay.hunks.length).toBeLessThanOrEqual(18);
    expect(replay.modules.length).toBeGreaterThanOrEqual(6);
    expect(replay.modules.length).toBeLessThanOrEqual(8);
  });

  it("covers every non-filler hunk in exactly one chapter, and no filler hunk", () => {
    const fillerFiles = new Set(replay.filler.files);
    const nonFiller = replay.hunks.filter((h) => !fillerFiles.has(h.file)).map((h) => h.id);
    const placed = replay.chapters.flatMap((c) => c.hunkIds);

    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual([...nonFiller].sort());
    expect(replay.hunks.filter((h) => fillerFiles.has(h.file)).length).toBeGreaterThan(0);
  });

  it("numbers hunks H1..Hn in file order, then patch order", () => {
    expect(replay.hunks.map((h) => h.id)).toEqual(replay.hunks.map((_, i) => `H${i + 1}`));
    const fileOrder = replay.files.map((f) => f.path);
    const positions = replay.hunks.map((h) => fileOrder.indexOf(h.file));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(fileOrder).toEqual([...fileOrder].sort());
  });

  it("has hunk text that is a real patch matching its header and counts", () => {
    for (const hunk of replay.hunks) {
      const [reparsed, ...extra] = splitPatch(hunk.file, hunk.text);
      expect(extra).toEqual([]);
      expect({ id: hunk.id, ...reparsed }).toEqual(hunk);

      const body = hunk.text.split("\n").slice(1);
      const old = body.filter((l) => l.startsWith(" ") || l.startsWith("-")).length;
      const neu = body.filter((l) => l.startsWith(" ") || l.startsWith("+")).length;
      expect([old, neu], `${hunk.id} header ranges`).toEqual([hunk.oldLines, hunk.newLines]);
    }
  });

  it("places every diffless non-filler file in exactly one chapter", () => {
    const diffless = replay.files.filter((f) => f.noDiff && !f.isFiller).map((f) => f.path);
    const placed = replay.chapters.flatMap((c) => c.files ?? []);

    expect(diffless).toEqual(["public/images/plan-picker-hero.png"]);
    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual([...diffless].sort());
  });

  it("has PR totals that match its files, so nothing looks dropped", () => {
    expect(replay.pr.changedFiles).toBe(replay.files.length);
    expect(replay.pr.additions).toBe(replay.files.reduce((s, f) => s + f.additions, 0));
    expect(replay.pr.deletions).toBe(replay.files.reduce((s, f) => s + f.deletions, 0));
  });

  it("keeps files, filler bucket and stats consistent with the hunks", () => {
    for (const file of replay.files) {
      const own = replay.hunks.filter((h) => h.file === file.path);
      expect(file.noDiff).toBe(own.length === 0);
      expect(file.noDiffReason).toBe(file.noDiff ? (lines(file) > 0 ? "too_large" : "no_line_changes") : undefined);
      expect(own.reduce((s, h) => s + h.additions, 0)).toBe(file.additions);
      expect(own.reduce((s, h) => s + h.deletions, 0)).toBe(file.deletions);
      expect(file.isFiller ? file.fillerReason : null).toBe(classifyFiller(file.path));
    }

    const filler = replay.files.filter((f) => f.isFiller);
    expect(replay.filler).toEqual({ files: filler.map((f) => f.path), lines: filler.reduce((s, f) => s + lines(f), 0) });
    expect(replay.filler.files).toEqual(["package-lock.json"]);

    const fillerFiles = new Set(replay.filler.files);
    const total = replay.hunks.filter((h) => !fillerFiles.has(h.file)).reduce((s, h) => s + lines(h), 0);
    expect(replay.stats.totalLines).toBe(total);
    expect(replay.stats.coveredLines).toBe(total);
  });

  it("references only known modules, and chapters run in build order", () => {
    const moduleIds = new Set(replay.modules.map((m) => m.id));
    expect(moduleIds.size).toBe(replay.modules.length);
    for (const edge of replay.edges) {
      expect(moduleIds.has(edge.from) && moduleIds.has(edge.to), `${edge.from} -> ${edge.to}`).toBe(true);
    }
    for (const chapter of replay.chapters) {
      for (const m of chapter.modules) expect(moduleIds.has(m), `${chapter.id} module ${m}`).toBe(true);
    }
    expect(replay.chapters.map((c) => c.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(replay.chapters.map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4", "c5", "c6"]);
  });

  it("flags chapter 4 (payment retries) as the high-risk plot twist on the retry hunk", () => {
    const risky = replay.chapters.filter((c) => c.risk.level === "high");
    expect(risky.map((c) => c.order)).toEqual([4]);

    const twist = risky[0]!.risk.plotTwist!;
    expect(twist.text).toBe(
      "A timeout is retried as a brand-new charge with no idempotency key: the card gets charged twice",
    );
    expect(risky[0]!.hunkIds).toContain(twist.hunkId);
    const hunk = replay.hunks.find((h) => h.id === twist.hunkId)!;
    expect(hunk.file).toBe("lib/payments/retry.ts");
    expect(hunk.text).toContain("createCharge(input, attempt)");
  });

  it("has narration in both tones for every chapter", () => {
    for (const chapter of replay.chapters) {
      for (const tone of ["serious", "funny"] as const) {
        const sentences = chapter.narration[tone].split(/(?<=[.!?])\s+/).filter(Boolean);
        expect(sentences.length, `${chapter.id} ${tone}`).toBeGreaterThanOrEqual(2);
        expect(sentences.length, `${chapter.id} ${tone}`).toBeLessThanOrEqual(3);
      }
    }
  });
});
