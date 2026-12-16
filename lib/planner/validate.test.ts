import { describe, expect, it } from "vitest";
import messy from "@/fixtures/plan-messy.json";
import { ReplaySchema, type Ingestion, type Replay } from "@/lib/replay/schema";
import { SHA_A, demoIngestion, makeIngestion, planFor } from "@/test/fakes";
import { PlanSchema, type Plan } from "./planSchema";
import { MAX_CHAPTERS, MAX_PLOT_TWISTS } from "./prompt";
import { COPY_LIMITS, buildReplay, estimateMinutes } from "./validate";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const opts = { model: "claude-opus-5-5", now: NOW };
const messyPlan: Plan = PlanSchema.parse(messy);

const nonFillerHunkIds = (ingestion: Ingestion) => {
  const filler = new Set(ingestion.filler.files);
  return ingestion.hunks.filter((h) => !filler.has(h.file)).map((h) => h.id);
};

function expectEveryHunkOnce(replay: Replay, ingestion: Ingestion) {
  const placed = replay.chapters.flatMap((c) => c.hunkIds);
  expect(new Set(placed).size).toBe(placed.length);
  expect([...placed].sort()).toEqual([...nonFillerHunkIds(ingestion)].sort());
}

describe("buildReplay with a messy model plan (fixtures/plan-messy.json)", () => {
  const ingestion = demoIngestion();
  const replay = buildReplay(ingestion, messyPlan, opts);
  const byTitle = (title: string) => replay.chapters.find((c) => c.title === title)!;

  it("passes the shared Replay schema", () => {
    expect(ReplaySchema.safeParse(replay).success).toBe(true);
    expect(replay.id).toBe(`brewly/brewly-web#482@${ingestion.pr.headSha}`);
    expect(replay.model).toBe("claude-opus-5-5");
    expect(replay.generatedAt).toBe("2026-12-15T10:00:00.000Z");
  });

  it("puts every non-filler hunk in exactly one chapter", () => {
    expectEveryHunkOnce(replay, ingestion);
  });

  it("drops unknown ids and filler hunks", () => {
    const placed = replay.chapters.flatMap((c) => c.hunkIds);
    expect(placed).not.toContain("H99");
    expect(placed).not.toContain("h3");
    expect(placed).not.toContain("banana");
    expect(placed).not.toContain("H15"); // package-lock.json
  });

  it("keeps the first occurrence of a hunk placed twice", () => {
    expect(byTitle("Add the subscription data model").hunkIds).toEqual(["H17", "H16", "H14"]);
    expect(byTitle("Retry charges when Stripe times out").hunkIds).toEqual(["H5", "H6", "H7"]);
  });

  it("drops a chapter left empty and renumbers the rest c1..cn in plan order", () => {
    expect(replay.chapters.map((c) => c.title)).toEqual([
      "Add the subscription data model",
      "Price the plans and prorate switches",
      "Retry charges when Stripe times out",
      "Confirm payments and email receipts",
      "Let customers pick a plan",
      "Unsorted",
    ]);
    expect(replay.chapters.map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4", "c5", "c6"]);
    expect(replay.chapters.map((c) => c.order)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("puts the hunks the model left out in a last Unsorted chapter", () => {
    const unsorted = replay.chapters.at(-1)!;
    expect(unsorted).toMatchObject({
      title: "Unsorted",
      unsorted: true,
      intent: "other",
      hunkIds: ["H4", "H12", "H13", "H18"],
      modules: [],
      risk: { level: "none" },
    });
    expect(unsorted.why).toMatch(/didn't place/);
    expect(replay.chapters.filter((c) => c.unsorted)).toHaveLength(1);
  });

  it("places diffless files once, dropping unknown, filler and repeated paths", () => {
    expect(replay.chapters.flatMap((c) => c.files ?? [])).toEqual(["public/images/plan-picker-hero.png"]);
    expect(byTitle("Let customers pick a plan").files).toEqual(["public/images/plan-picker-hero.png"]);
    expect(byTitle("Price the plans and prorate switches").files).toBeUndefined();
  });

  it("keeps a plot twist that points into its own chapter", () => {
    expect(byTitle("Retry charges when Stripe times out").risk).toEqual({
      level: "high",
      plotTwist: {
        text: "A timeout is retried as a brand-new charge with no idempotency key: the card gets charged twice",
        hunkId: "H7",
      },
    });
  });

  it("drops a plot twist that points outside its chapter, keeping the risk level", () => {
    expect(byTitle("Confirm payments and email receipts").risk).toEqual({ level: "medium" });
  });

  it("dedupes modules and drops unknown module refs, bad edges, self-loops and duplicates", () => {
    expect(replay.modules.map((m) => m.id)).toEqual([
      "m-db",
      "m-pricing",
      "m-payments",
      "m-webhooks",
      "m-receipts",
      "m-ui",
    ]);
    expect(replay.modules[0]!.label).toBe("Subscription model");
    expect(byTitle("Add the subscription data model").modules).toEqual(["m-db"]);
    expect(byTitle("Let customers pick a plan").modules).toEqual(["m-ui", "m-pricing"]);
    expect(replay.edges).toEqual([
      { from: "m-ui", to: "m-pricing" },
      { from: "m-webhooks", to: "m-payments" },
      { from: "m-pricing", to: "m-db" },
    ]);
  });

  it("copies pr, files, hunks and filler from the ingestion untouched", () => {
    expect(replay.pr).toEqual(ingestion.pr);
    expect(replay.files).toEqual(ingestion.files);
    expect(replay.hunks).toEqual(ingestion.hunks);
    expect(replay.filler).toEqual(ingestion.filler);
  });

  it("counts lines in non-filler hunks; Unsorted hunks count as covered", () => {
    expect(replay.stats.totalLines).toBe(344);
    expect(replay.stats.coveredLines).toBe(344);
    expect(replay.stats.estMinutes).toBeGreaterThan(0);
  });
});

describe("buildReplay", () => {
  it("has no Unsorted chapter when the plan places everything", () => {
    const ingestion = demoIngestion();
    const replay = buildReplay(ingestion, planFor(ingestion), opts);
    expect(replay.chapters.some((c) => c.unsorted)).toBe(false);
    expectEveryHunkOnce(replay, ingestion);
    expect(ReplaySchema.safeParse(replay).success).toBe(true);
  });

  it("keeps hunk text byte-identical to the ingestion even when the plan smuggles diff text", () => {
    const ingestion = makeIngestion([
      { path: "src/a.ts", hunks: [2, 3] },
      { path: "src/b.ts", hunks: [1] },
    ]);
    // A CRLF hunk with a trailing \r and a "\ No newline" marker: the exact bytes must survive.
    const crlf = "@@ -1,0 +1,2 @@\r\n+const a = 1;\r\n+const b = 2;\r\n\\ No newline at end of file\r";
    ingestion.hunks[0] = { ...ingestion.hunks[0]!, text: crlf };
    const before = structuredClone(ingestion);

    const evil = "@@ -1 +1 @@\n+rm -rf /";
    const plan = {
      ...planFor(ingestion),
      hunks: ingestion.hunks.map((h) => ({ id: h.id, text: evil, patch: evil })),
      chapters: planFor(ingestion).chapters.map((c) => ({ ...c, text: evil, patch: evil, diff: evil })),
    } as unknown as Plan;

    const replay = buildReplay(ingestion, plan, opts);

    expect(replay.hunks.map((h) => h.text)).toEqual(before.hunks.map((h) => h.text));
    expect(replay.hunks[0]!.text).toBe(crlf);
    expect(JSON.stringify(replay)).not.toContain("rm -rf");
    expect(ingestion).toEqual(before);
  });

  it("puts everything in Unsorted when the plan has no chapters, and still passes the schema", () => {
    const ingestion = makeIngestion([
      { path: "src/a.ts", hunks: [2] },
      { path: "logo.png" },
      { path: "yarn.lock", hunks: [40], filler: "lockfile" },
    ]);
    const replay = buildReplay(ingestion, { chapters: [], modules: [], edges: [] }, opts);
    expect(replay.chapters).toHaveLength(1);
    expect(replay.chapters[0]).toMatchObject({ id: "c1", unsorted: true, hunkIds: ["H1"], files: ["logo.png"] });
    expect(replay.stats).toMatchObject({ totalLines: 2, coveredLines: 2 });
    expect(ReplaySchema.safeParse(replay).success).toBe(true);
  });

  it("gives an empty chapter list when only filler changed", () => {
    const ingestion = makeIngestion([{ path: "package-lock.json", hunks: [10], filler: "lockfile" }]);
    const replay = buildReplay(ingestion, { chapters: [], modules: [], edges: [] }, { ...opts, model: "none" });
    expect(replay.chapters).toEqual([]);
    expect(replay.stats).toEqual({ totalLines: 0, coveredLines: 0, estMinutes: 0 });
  });

  it("fills blank copy and coerces bad enums so the result always validates", () => {
    const ingestion = makeIngestion([{ path: "src/a.ts", hunks: [1] }], { headSha: SHA_A });
    const plan = {
      chapters: [
        {
          title: "  ",
          funnyTitle: "",
          why: "",
          narration: { serious: "", funny: "Only the funny one." },
          intent: "chaos",
          hunkIds: [" H1 "],
          files: [],
          modules: [],
          risk: { level: "apocalyptic", plotTwist: { text: "", hunkId: "H1" } },
        },
      ],
      modules: [{ id: "m-a", label: "", kind: "nope" }],
      edges: [],
    } as unknown as Plan;

    const replay = buildReplay(ingestion, plan, opts);
    expect(replay.chapters[0]).toMatchObject({
      title: "Chapter 1",
      funnyTitle: "Chapter 1",
      why: "Chapter 1",
      narration: { serious: "Only the funny one.", funny: "Only the funny one." },
      intent: "other",
      hunkIds: ["H1"],
      risk: { level: "none" },
    });
    expect(replay.chapters[0]!.risk.plotTwist).toBeUndefined();
    expect(replay.modules).toEqual([{ id: "m-a", label: "m-a", kind: "other" }]);
  });
});

/** A plan chapter for `hunkIds`, with optional overrides. */
function chapter(hunkIds: string[], overrides: Partial<Plan["chapters"][number]> = {}): Plan["chapters"][number] {
  return {
    title: `Chapter for ${hunkIds.join(",")}`,
    funnyTitle: "Funny",
    why: "Why not.",
    narration: { serious: "Serious.", funny: "Funny." },
    intent: "logic",
    hunkIds,
    files: [],
    modules: [],
    risk: { level: "low" },
    ...overrides,
  };
}

describe("buildReplay limits the model can't talk its way past", () => {
  const tenFiles = makeIngestion(Array.from({ length: 10 }, (_, i) => ({ path: `src/f${i}.ts`, hunks: [1] })));
  const modules = Array.from({ length: 10 }, (_, i) => ({
    id: `m${i + 1}`,
    label: `M${i + 1}`,
    kind: "logic" as const,
  }));
  const twist = (n: number) => ({ text: `Twist ${n}.`, hunkId: `H${n}` });

  it(`keeps at most ${MAX_CHAPTERS} chapters, folding the overflow into the last one in order`, () => {
    // A 10-chapter plan, one hunk each. Chapter 9 is high risk with a plot twist; chapter 8 has none.
    const plan: Plan = {
      chapters: Array.from({ length: 10 }, (_, i) =>
        chapter([`H${i + 1}`], {
          title: `Step ${i + 1}`,
          modules: [`m${i + 1}`],
          risk:
            i === 8
              ? { level: "high", plotTwist: { text: "Charges the card twice.", hunkId: "H9" } }
              : { level: i === 7 ? "low" : "medium" },
        }),
      ),
      modules,
      edges: [],
    };
    const replay = buildReplay(tenFiles, plan, opts);

    expect(MAX_CHAPTERS).toBe(8);
    expect(replay.chapters).toHaveLength(8);
    expect(replay.chapters.some((c) => c.unsorted)).toBe(false);
    expect(replay.chapters.map((c) => c.title)).toEqual([
      "Step 1",
      "Step 2",
      "Step 3",
      "Step 4",
      "Step 5",
      "Step 6",
      "Step 7",
      "Step 8",
    ]);
    expect(replay.chapters[7]).toMatchObject({
      id: "c8",
      order: 8,
      hunkIds: ["H8", "H9", "H10"],
      modules: ["m8", "m9", "m10"],
      risk: { level: "high", plotTwist: { text: "Charges the card twice.", hunkId: "H9" } },
    });
    expectEveryHunkOnce(replay, tenFiles);
    expect(ReplaySchema.safeParse(replay).success).toBe(true);
  });

  it("keeps the last allowed chapter's own plot twist when it folds others into it", () => {
    const plan: Plan = {
      chapters: Array.from({ length: 10 }, (_, i) =>
        chapter([`H${i + 1}`], {
          risk: i >= 7 ? { level: "medium", plotTwist: twist(i + 1) } : { level: "none" },
        }),
      ),
      modules: [],
      edges: [],
    };
    const last = buildReplay(tenFiles, plan, opts).chapters.at(-1)!;
    expect(last.risk).toEqual({ level: "medium", plotTwist: { text: "Twist 8.", hunkId: "H8" } });
  });

  it("keeps fewer than 4 chapters as they are: the replay is still complete", () => {
    const plan: Plan = {
      chapters: [chapter(["H1", "H2", "H3", "H4", "H5"]), chapter(["H6", "H7", "H8", "H9", "H10"])],
      modules: [],
      edges: [],
    };
    const replay = buildReplay(tenFiles, plan, opts);
    expect(replay.chapters.map((c) => c.hunkIds.length)).toEqual([5, 5]);
    expectEveryHunkOnce(replay, tenFiles);
  });

  it(`keeps only the first ${MAX_PLOT_TWISTS} plot twists, in chapter order, and their chapters' risk levels`, () => {
    const plan: Plan = {
      chapters: Array.from({ length: 6 }, (_, i) =>
        chapter([`H${i + 1}`], { risk: { level: "high", plotTwist: twist(i + 1) } }),
      ),
      modules: [],
      edges: [],
    };
    const replay = buildReplay(makeIngestion([{ path: "src/a.ts", hunks: [1, 1, 1, 1, 1, 1] }]), plan, opts);
    expect(replay.chapters.map((c) => c.risk.plotTwist?.text ?? null)).toEqual([
      "Twist 1.",
      "Twist 2.",
      "Twist 3.",
      null,
      null,
      null,
    ]);
    expect(replay.chapters.every((c) => c.risk.level === "high")).toBe(true);
  });

  it("doesn't count a twist that was dropped (wrong hunk) toward the limit", () => {
    const plan: Plan = {
      chapters: [
        chapter(["H1"], { risk: { level: "high", plotTwist: { text: "Points elsewhere.", hunkId: "H2" } } }),
        ...[2, 3, 4].map((n) => chapter([`H${n}`], { risk: { level: "high", plotTwist: twist(n) } })),
      ],
      modules: [],
      edges: [],
    };
    const replay = buildReplay(makeIngestion([{ path: "src/a.ts", hunks: [1, 1, 1, 1] }]), plan, opts);
    expect(replay.chapters.map((c) => c.risk.plotTwist?.hunkId ?? null)).toEqual([null, "H2", "H3", "H4"]);
  });

  it("cuts runaway copy to fixed lengths, ending in an ellipsis", () => {
    const long = (word: string) => Array.from({ length: 400 }, () => word).join(" ");
    const plan: Plan = {
      chapters: [
        chapter(["H1"], {
          title: long("title"),
          funnyTitle: long("funny"),
          why: long("why"),
          narration: { serious: long("serious"), funny: `${"😀".repeat(COPY_LIMITS.narration)}!` },
          risk: { level: "high", plotTwist: { text: long("twist"), hunkId: "H1" } },
          modules: ["m-a"],
        }),
      ],
      modules: [{ id: "m-a", label: long("label"), kind: "logic" }],
      edges: [],
    };
    const replay = buildReplay(makeIngestion([{ path: "src/a.ts", hunks: [1] }]), plan, opts);
    const [c] = replay.chapters;
    const length = (s: string) => Array.from(s).length;

    expect(length(c!.title)).toBeLessThanOrEqual(COPY_LIMITS.title);
    expect(length(c!.funnyTitle)).toBeLessThanOrEqual(COPY_LIMITS.title);
    expect(length(c!.why)).toBeLessThanOrEqual(COPY_LIMITS.why);
    expect(length(c!.narration.serious)).toBeLessThanOrEqual(COPY_LIMITS.narration);
    expect(length(c!.risk.plotTwist!.text)).toBeLessThanOrEqual(COPY_LIMITS.plotTwist);
    expect(length(replay.modules[0]!.label)).toBeLessThanOrEqual(COPY_LIMITS.moduleLabel);
    expect(c!.title).toMatch(/^title title .*title…$/);
    // Cut by code point: no emoji split in half.
    expect(c!.narration.funny).toBe(`${"😀".repeat(COPY_LIMITS.narration - 1)}…`);
    // Copy within the limits is kept as it is.
    const short = buildReplay(makeIngestion([{ path: "src/a.ts", hunks: [1] }]), { ...plan, chapters: [chapter(["H1"])] }, opts);
    expect(short.chapters[0]!.title).toBe("Chapter for H1");
  });
});

describe("estimateMinutes", () => {
  it("adds narration at 150 wpm (longer tone) to half a minute per chapter, rounded to 0.1", () => {
    const words = (k: number) => Array.from({ length: k }, () => "word").join(" ");
    expect(estimateMinutes([{ narration: { serious: words(150), funny: words(75) } }])).toBe(1.5);
    expect(estimateMinutes([{ narration: { serious: words(10), funny: words(20) } }])).toBe(0.6);
    expect(estimateMinutes([])).toBe(0);
  });
});
