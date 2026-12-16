import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_EXAMPLE, EXAMPLES, preloadedFileName, preloadedKey } from "./examples";
import { PRELOADED, PRELOADED_FILES, findPreloaded } from "./preloaded";
import { parseHunkText } from "@/lib/player/diff";
import { ReplaySchema, replayId, type Replay } from "./schema";

const DIR = join(process.cwd(), "data", "preloaded");
const files = readdirSync(DIR).filter((f) => f.endsWith(".json"));
const read = (file: string): unknown => JSON.parse(readFileSync(join(DIR, file), "utf8"));

describe("data/preloaded/*.json", () => {
  it("holds the three example replays (a newly preloaded file may join them)", () => {
    expect(files).toEqual(
      expect.arrayContaining(["eufrancoperez-funny-review-2.json", "eufrancoperez-funny-review-demo-1.json", "vitejs-vite-22883.json"]),
    );
  });

  // Loops over the folder, so a newly preloaded file is checked too.
  describe.each(files)("%s", (file) => {
    const data = read(file);

    it("passes ReplaySchema", () => {
      const parsed = ReplaySchema.safeParse(data);
      expect(parsed.error?.issues ?? []).toEqual([]);
    });

    it("is named after its PR and identified by its head SHA", () => {
      const replay = ReplaySchema.parse(data);
      expect(file).toBe(preloadedFileName(replay.pr));
      expect(replay.id).toBe(replayId(replay.pr));
      expect(replay.pr.url).toBe(`https://github.com/${replay.pr.owner}/${replay.pr.repo}/pull/${replay.pr.number}`);
    });

    it("keeps the planner's invariants: every non-filler hunk in exactly one chapter, twists in their own chapter", () => {
      const replay = ReplaySchema.parse(data);
      const filler = new Set(replay.filler.files);
      const nonFiller = replay.hunks.filter((h) => !filler.has(h.file)).map((h) => h.id);
      const placed = replay.chapters.flatMap((c) => c.hunkIds);
      expect(new Set(placed).size).toBe(placed.length);
      expect([...placed].sort()).toEqual([...nonFiller].sort());

      expect(replay.chapters.map((c) => c.order)).toEqual(replay.chapters.map((_, i) => i + 1));
      expect(replay.chapters.some((c) => c.unsorted)).toBe(false);
      const modules = new Set(replay.modules.map((m) => m.id));
      for (const chapter of replay.chapters) {
        for (const id of chapter.modules) expect(modules.has(id), `${chapter.id} → ${id}`).toBe(true);
        const twist = chapter.risk.plotTwist;
        if (twist) expect(chapter.hunkIds, `${chapter.id} twist`).toContain(twist.hunkId);
      }
      for (const edge of replay.edges) expect(modules.has(edge.from) && modules.has(edge.to)).toBe(true);
      expect(replay.stats.coveredLines).toBe(replay.stats.totalLines);
      expect(replay.model).not.toBe("fixture");
    });

    it("is served by lib/replay/preloaded.ts", () => {
      expect(PRELOADED_FILES[file]).toEqual(data);
      expect(PRELOADED.map((p) => p.file)).toContain(file);
    });
  });
});

describe("lib/replay/preloaded.ts", () => {
  it("lists the examples in home-card order, each with a matching replay", () => {
    expect(PRELOADED.map((p) => preloadedKey(p))).toEqual(EXAMPLES.map((e) => preloadedKey(e)));
    for (const p of PRELOADED) {
      expect(p.replay.pr.owner).toBe(p.owner);
      expect(p.replay.pr.repo).toBe(p.repo);
      expect(p.replay.pr.number).toBe(p.number);
      expect(p.replay.pr.title).toBe(p.title);
    }
    expect(PRELOADED[0]!.replay.pr.repo).toBe("funny-review-demo");
  });

  it("finds a replay by owner/repo/number, ignoring the case of owner and repo", () => {
    const demo = findPreloaded({ owner: "EUFrancoPerez", repo: "funny-review-demo", number: 1 });
    expect(demo?.pr.title).toBe(DEMO_EXAMPLE.title);
    expect(findPreloaded({ owner: "eufrancoperez", repo: "FUNNY-REVIEW-DEMO", number: 1 })).toBe(demo);
    expect(findPreloaded({ owner: "VITEJS", repo: "Vite", number: 22883 })?.pr.number).toBe(22883);

    expect(findPreloaded({ owner: "EUFrancoPerez", repo: "funny-review-demo", number: 2 })).toBeUndefined();
    expect(findPreloaded({ owner: "someone", repo: "funny-review-demo", number: 1 })).toBeUndefined();
    expect(findPreloaded({ owner: "vitejs", repo: "vite", number: 1 })).toBeUndefined();
  });
});

describe("the demo PR's replay (funny-review-demo#1)", () => {
  const replay: Replay = findPreloaded(DEMO_EXAMPLE)!;

  it("is the 2,000+ line coffee subscriptions PR", () => {
    expect(replay.pr.additions + replay.pr.deletions).toBeGreaterThan(2000);
    expect(replay.chapters.length).toBeGreaterThanOrEqual(4);
    expect(replay.chapters.length).toBeLessThanOrEqual(8);
  });

  it("has the double-charge plot twist on chapter 4, about the dropped idempotency key", () => {
    const twisted = replay.chapters.filter((c) => /idempotency key/i.test(c.risk.plotTwist?.text ?? ""));
    expect(twisted.length).toBeGreaterThan(0);

    const c4 = replay.chapters.find((c) => c.order === 4)!;
    expect(c4.risk.level).toBe("high");
    expect(c4.risk.plotTwist?.text).toMatch(/idempotency key/i);
    expect(c4.risk.plotTwist?.text).toMatch(/charged again|charged twice|charge the card twice|double charge|second charge/i);
    expect(c4.hunkIds).toContain(c4.risk.plotTwist!.hunkId);
  });

  it("keeps every plot twist short enough to say in one breath, pointing at a line its hunk shows", () => {
    const twisted = replay.chapters.filter((c) => c.risk.plotTwist);
    expect(twisted.map((c) => c.order)).toEqual([4, 5, 6]);
    for (const c of twisted) {
      const twist = c.risk.plotTwist!;
      expect(twist.text.split(/\s+/).length, c.id).toBeLessThanOrEqual(15);
      // The line is on the new side of the twist's hunk (an added or context row).
      const hunk = replay.hunks.find((h) => h.id === twist.hunkId)!;
      const row = parseHunkText(hunk.text).rows.find((r) => r.kind !== "del" && r.newNo === twist.line);
      expect(row, `${c.id} line ${twist.line}`).toBeDefined();
    }
    // Chapter 4 points at the retry that drops the request options (and so the idempotency key).
    const c4 = twisted[0]!.risk.plotTwist!;
    const hunk = replay.hunks.find((h) => h.id === c4.hunkId)!;
    expect(parseHunkText(hunk.text).rows.find((r) => r.newNo === c4.line)!.text).toContain(
      "provider.charge(request, { timeoutMs: policy.timeoutMs });",
    );
  });
});
