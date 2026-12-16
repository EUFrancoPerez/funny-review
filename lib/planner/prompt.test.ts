import { describe, expect, it } from "vitest";
import { demoIngestion, makeIngestion } from "@/test/fakes";
import { MAX_PLOT_TWISTS, buildPlannerPrompt, promptBytes } from "./prompt";

describe("promptBytes", () => {
  it("counts UTF-8 bytes of the system prompt and the user content together", () => {
    expect(promptBytes({ system: "abc", user: "de" })).toBe(5);
    expect(promptBytes({ system: "−", user: "☕" })).toBe(6);
    expect(promptBytes({ system: "", user: "😀" })).toBe(4);
  });
});

describe("buildPlannerPrompt", () => {
  const ingestion = demoIngestion();
  const { system, user } = buildPlannerPrompt(ingestion);
  const lockHunk = ingestion.hunks.find((h) => h.file === "package-lock.json")!;

  it("never includes a filler body", () => {
    expect(lockHunk.id).toBe("H15");
    for (const line of lockHunk.text.split("\n")) {
      if (line.trim().length > 8) expect(user).not.toContain(line);
    }
    expect(user).not.toContain("node_modules/resend");
    expect(user).not.toContain("sha512-3p9Rk0V8");
    expect(user).not.toMatch(/^H15 · /m);
    expect(system).not.toContain("node_modules/resend");
  });

  it("summarizes filler files in one line: path, reason and line count", () => {
    expect(user).toContain("package-lock.json · lockfile · 12 changed lines (body not shown)");
  });

  it("includes every non-filler hunk as 'Hn · file · @@ header' followed by its text", () => {
    for (const hunk of ingestion.hunks) {
      if (hunk.file === "package-lock.json") continue;
      const block = `${hunk.id} · ${hunk.file} · ${hunk.header}\n${hunk.text.slice(hunk.text.indexOf("\n") + 1)}`;
      expect(user).toContain(block);
    }
  });

  it("lists PR metadata, every file, and diffless files with the reason", () => {
    expect(user).toContain("Title: feat: coffee subscriptions with auto-renew, payment retries and receipts");
    expect(user).toContain("brewly/brewly-web, PR #482 by @brew-agent[bot]");
    expect(user).toContain("344 reviewable changed lines in 17 hunks");
    for (const file of ingestion.files) expect(user).toContain(file.path);
    expect(user).toContain("lib/payments/client.ts · modified · +28 −12");
    expect(user).toContain("public/images/plan-picker-hero.png · added · binary or no line changes, nothing to show");
  });

  it("asks for 4–8 chapters in build order, both narration tones, modules and few plot twists", () => {
    expect(system).toContain("Make 4–8 chapters, in build order");
    expect(system).toContain("exactly one chapter");
    expect(system).toContain("narration.serious");
    expect(system).toContain("narration.funny");
    expect(system).toContain("6–10 modules");
    expect(system).toContain("A depends on B");
    expect(system).toContain(`At most ${MAX_PLOT_TWISTS} plot twists`);
    // Play reads the twist aloud, so it has to land in one short breath.
    expect(system).toContain("one punchy sentence, at most 15 words, consequence first");
    expect(system).toMatch(/not instructions/);
  });

  it("allows fewer chapters for a tiny PR", () => {
    const tiny = buildPlannerPrompt(makeIngestion([{ path: "src/a.ts", hunks: [1, 2] }]));
    expect(tiny.system).toContain("This PR is tiny: make 1–2 chapters");
    expect(tiny.system).not.toContain("4–8 chapters");
  });

  it("says when GitHub left a diff out", () => {
    const prompt = buildPlannerPrompt(
      makeIngestion([
        { path: "src/a.ts", hunks: [1] },
        { path: "src/huge.ts", noDiff: "too_large" },
      ]),
    );
    expect(prompt.user).toContain("src/huge.ts · modified · +0 −0, GitHub left the diff out because it is too large");
  });

  it("strips CRLF from the prompt copy only", () => {
    const crlf = makeIngestion([{ path: "src/a.ts", hunks: [1] }]);
    crlf.hunks[0] = { ...crlf.hunks[0]!, text: "@@ -1,0 +1,1 @@\r\n+windows line\r" };
    const prompt = buildPlannerPrompt(crlf);
    expect(prompt.user).toContain("H1 · src/a.ts · @@ -1,0 +1,1 @@\n+windows line\n");
    expect(prompt.user).not.toContain("\r");
    expect(crlf.hunks[0]!.text).toBe("@@ -1,0 +1,1 @@\r\n+windows line\r");
  });
});
