import { describe, expect, it } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import type { Verdicts } from "@/lib/player/verdicts";
import { ReplaySchema, type Replay } from "@/lib/replay/schema";
import { MAX_FILES_PER_CHAPTER, REVIEW_HEADER, codeSpan, mdInline, reviewMarkdown } from "./markdown";

const replay = ReplaySchema.parse(demo);
/** The word joiner mdInline puts into mentions, references and links. */
const WJ = String.fromCodePoint(0x2060);
const DEMO_VERDICTS: Verdicts = {
  c1: { status: "approved" },
  c2: { status: "approved" },
  c4: { status: "rejected", reason: "retries charge the card twice" },
};

/** The markdown line of a chapter (the top-level bullet), by its position. */
const chapterLine = (md: string, order: number) => md.split("\n").find((l) => l.startsWith(`- `) && l.includes(`**${order}/6 · `));

describe("reviewMarkdown", () => {
  it("matches the snapshot for the demo verdicts", () => {
    expect(reviewMarkdown(replay, DEMO_VERDICTS)).toMatchSnapshot();
  });

  it("starts with the Funny Review header and links back to the PR", () => {
    const md = reviewMarkdown(replay, DEMO_VERDICTS);
    expect(md.split("\n")[0]).toContain(REVIEW_HEADER);
    expect(REVIEW_HEADER).toBe("Reviewed with Funny Review: Don't read the PR. Replay it.");
    expect(md).toContain(`(${replay.pr.url})`);
  });

  it("lists every chapter in order with its verdict mark", () => {
    const md = reviewMarkdown(replay, DEMO_VERDICTS);
    const positions = replay.chapters.map((c) => md.indexOf(`**${c.order}/6 · ${c.title}**`));
    expect(positions.every((p) => p > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);

    expect(chapterLine(md, 1)).toMatch(/^- ✅ .* · approved$/);
    expect(chapterLine(md, 2)).toMatch(/^- ✅ .* · approved$/);
    expect(chapterLine(md, 4)).toMatch(/^- ❌ .* · rejected$/);
    for (const order of [3, 5, 6]) expect(chapterLine(md, order)).toMatch(/^- ⏭ .* · not reviewed$/);
    expect(md).toContain("**2 ✅ approved · 1 ❌ rejected · 3 ⏭ not reviewed** (6 chapters)");
  });

  it("gives the rejection reason and every chapter's files, diffless files included", () => {
    const md = reviewMarkdown(replay, DEMO_VERDICTS);
    expect(md).toContain("  - Reason: retries charge the card twice");
    expect(md).toContain("  - Files: `lib/payments/client.ts`, `lib/payments/retry.ts`");
    expect(md).toContain("`public/images/plan-picker-hero.png`");
    expect(md).toContain("💥 Plot twist: A timeout is retried as a brand-new charge");
    expect(md).toContain("_Filler not replayed: `package-lock.json` (12 lines)._");
  });

  it("sorts chapters by order even when the replay lists them out of order", () => {
    const shuffled: Replay = { ...replay, chapters: [...replay.chapters].reverse() };
    expect(reviewMarkdown(shuffled, DEMO_VERDICTS)).toBe(reviewMarkdown(replay, DEMO_VERDICTS));
  });

  it("keeps reviewer text inert: one line, no mentions, links or HTML, capped at 300 characters", () => {
    const md = reviewMarkdown(replay, {
      c4: { status: "rejected", reason: "ping @octocat\nand [click](https://evil.example) <img src=x> **now**" },
    });
    const line = md.split("\n").find((l) => l.startsWith("  - Reason:"))!;
    expect(line).toBe(
      `  - Reason: ping @${WJ}octocat and \\[click\\](https${WJ}://evil.example) \\<img src=x\\> \\*\\*now\\*\\*`,
    );
    const long = reviewMarkdown(replay, { c4: { status: "rejected", reason: "y".repeat(500) } });
    expect(long).toContain(`Reason: ${"y".repeat(300)}\n`);
    expect(long).not.toContain("y".repeat(301));
  });

  it("posts no autolinks, issue references or entity-encoded mentions from a reason", () => {
    const reason =
      "see https://evil.example/x and www.spam.example, dupe of other/repo#1 and #2 (GH-3), cc &#64;octocat &#x40;org/team &commat;user";
    const line = reviewMarkdown(replay, { c4: { status: "rejected", reason } })
      .split("\n")
      .find((l) => l.startsWith("  - Reason:"))!;
    expect(line).not.toMatch(/\w:\/\/|www\.|#\d|GH-\d|@\w/i);
    expect(line).not.toMatch(/(^|[^\\])&/);
    expect(line.replaceAll(WJ, "").replaceAll("\\&", "&")).toBe(`  - Reason: ${reason}`);
  });

  it("keeps the PR's own reference in the header link as typed", () => {
    expect(reviewMarkdown(replay, DEMO_VERDICTS)).toContain(`**[brewly/brewly-web#482](${replay.pr.url})**`);
  });

  it("ignores verdicts for chapters the replay doesn't have", () => {
    const md = reviewMarkdown(replay, { c42: { status: "rejected", reason: "not a chapter" } });
    expect(md).not.toContain("not a chapter");
    expect(md).toContain("**0 ✅ approved · 0 ❌ rejected · 6 ⏭ not reviewed**");
  });

  it("shortens a long file list", () => {
    const paths = Array.from({ length: 14 }, (_, i) => `assets/icon-${i}.png`);
    const big: Replay = {
      ...replay,
      files: [...replay.files, ...paths.map((path) => ({ path, status: "added" as const, additions: 0, deletions: 0, isFiller: false, noDiff: true, noDiffReason: "no_line_changes" as const }))],
      chapters: replay.chapters.map((c) => (c.id === "c6" ? { ...c, files: [...(c.files ?? []), ...paths] } : c)),
    };
    const md = reviewMarkdown(big, {});
    const files = md.split("\n").filter((l) => l.startsWith("  - Files:")).at(-1)!;
    expect(files.match(/`[^`]+`/g)).toHaveLength(MAX_FILES_PER_CHAPTER);
    expect(files).toMatch(/and 7 more$/);
  });
});

describe("markdown helpers", () => {
  it("mdInline escapes markdown and breaks @mentions", () => {
    expect(mdInline("a_b *c* `d` @team/x a@b.co")).toBe(`a\\_b \\*c\\* \\\`d\\\` @${WJ}team/x a@${WJ}b.co`);
  });

  it("mdInline breaks bare links, www links and issue references", () => {
    expect(mdInline("https://evil.example HTTP://x.io ftp://y.io www.evil.example WWW.x.io")).toBe(
      `https${WJ}://evil.example HTTP${WJ}://x.io ftp${WJ}://y.io www${WJ}.evil.example WWW${WJ}.x.io`,
    );
    expect(mdInline("_www.evil.example *https://evil.example")).toBe(`\\_www${WJ}.evil.example \\*https${WJ}://evil.example`);
    expect(mdInline("other/repo#1, #12, gh-7 and GH-8; but #a and C# stay")).toBe(
      `other/repo#${WJ}1, #${WJ}12, gh${WJ}-7 and GH${WJ}-8; but #a and C# stay`,
    );
  });

  it("mdInline keeps HTML entities literal, so they can't decode into a mention", () => {
    expect(mdInline("&#64;octocat &#x40;org/team &commat;user A & B")).toBe(
      `\\&#${WJ}64;octocat \\&#x40;org/team \\&commat;user A \\& B`,
    );
  });

  it("mdInline drops bidi controls", () => {
    const rlo = String.fromCodePoint(0x202e);
    const isolate = String.fromCodePoint(0x2066);
    expect(mdInline(`invoice${rlo}fdp.exe ${isolate}ok`)).toBe("invoicefdp.exe ok");
  });

  it("codeSpan fences backticks inside the text", () => {
    expect(codeSpan("lib/a.ts")).toBe("`lib/a.ts`");
    expect(codeSpan("we`ird")).toBe("``we`ird``");
    expect(codeSpan("`edge`")).toBe("`` `edge` ``");
  });
});
