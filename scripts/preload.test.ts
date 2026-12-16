import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrRef } from "@/lib/github/parsePrUrl";
import { planWithClaude } from "@/lib/planner/plan";
import type { CreateReplayDeps } from "@/lib/replay/createReplay";
import { ReplaySchema } from "@/lib/replay/schema";
import { fakeAnthropic, makeIngestion, parsedMessage } from "@/test/fakes";
import { EXIT, runPreload, type PreloadDeps } from "./preload";

/*
 * runPreload with fake GitHub, fake Claude and an in-memory file system: nothing here touches the
 * network or the disk.
 */

const OUT = path.join("tmp", "preloaded");

function setup(options: { lines?: number; files?: number; reply?: Parameters<typeof fakeAnthropic>[0] } = {}) {
  const claude = fakeAnthropic(options.reply);
  const ingestion = (ref: PrRef) =>
    makeIngestion(
      [
        { path: "src/a.ts", hunks: [options.lines ?? 4, 3] },
        { path: "src/b.ts", hunks: [2, 2] },
        { path: "src/c.test.ts", hunks: [5] },
        ...Array.from({ length: options.files ?? 0 }, (_, i) => ({ path: `src/extra/${i}.ts`, hunks: [1] })),
      ],
      ref,
    );
  const head = vi.fn(async (ref: PrRef) => ingestion(ref).pr);
  const ingest = vi.fn(async (ref: PrRef) => ingestion(ref));
  const pipeline: Partial<CreateReplayDeps> = {
    head,
    ingest,
    planner: (i) => planWithClaude(i, { client: claude.client }),
    sleep: async () => {},
  };
  const written = new Map<string, string>();
  const out: string[] = [];
  const err: string[] = [];
  const deps: Partial<PreloadDeps> = {
    pipeline,
    outDir: OUT,
    env: {},
    writeFile: vi.fn(async (file: string, data: string) => void written.set(file, data)),
    mkdir: vi.fn(async () => {}),
    log: (line) => out.push(line),
    error: (line) => err.push(line),
  };
  return { deps, written, out, err, head, ingest, claude };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runPreload: bad usage", () => {
  it.each([
    ["no URL", []],
    ["a blank URL", ["  "]],
    ["two URLs", ["https://github.com/a/b/pull/1", "https://github.com/a/b/pull/2"]],
    ["a GitLab URL", ["https://gitlab.com/a/b/-/merge_requests/1"]],
    ["an issue URL", ["https://github.com/a/b/issues/1"]],
    ["a PR URL without a number", ["https://github.com/a/b/pull/"]],
  ])("exits non-zero with usage for %s, calls nothing and writes no file", async (_, args) => {
    const { deps, written, err, head, ingest, claude } = setup();
    expect(await runPreload(args, deps)).toBe(EXIT.usage);
    expect(err.join("\n")).toMatch(/Usage: npm run preload -- https:\/\/github\.com/);
    expect(written.size).toBe(0);
    expect(deps.mkdir).not.toHaveBeenCalled();
    expect(head).not.toHaveBeenCalled();
    expect(ingest).not.toHaveBeenCalled();
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("says which URL rule failed", async () => {
    const { deps, err } = setup();
    await runPreload(["https://gitlab.com/a/b/-/merge_requests/1"], deps);
    expect(err[0]).toMatch(/only github\.com pull requests/i);
  });

  it("refuses to start without ANTHROPIC_API_KEY when the real planner would be used", async () => {
    const { deps, written, head } = setup();
    const pipeline = { ...deps.pipeline };
    delete pipeline.planner;
    const err: string[] = [];
    const code = await runPreload(["https://github.com/acme/shop/pull/3"], { ...deps, pipeline, error: (l) => err.push(l) });
    expect(code).toBe(EXIT.usage);
    expect(err.join("\n")).toMatch(/ANTHROPIC_API_KEY is not set/);
    expect(head).not.toHaveBeenCalled();
    expect(written.size).toBe(0);
  });
});

describe("runPreload: failures", () => {
  it("exits non-zero and writes no file for a PR over the line cap, before Claude", async () => {
    const { deps, written, err, claude } = setup({ lines: 6_001 });
    expect(await runPreload(["https://github.com/acme/shop/pull/4"], deps)).toBe(EXIT.failed);
    expect(err.join("\n")).toMatch(/preload failed \(too_large\): This PR is too big to replay/);
    expect(written.size).toBe(0);
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("exits non-zero and writes no file for a PR over the file cap, before reading its files", async () => {
    const { deps, written, err, ingest, claude } = setup({ files: 300 });
    expect(await runPreload(["https://github.com/acme/shop/pull/5"], deps)).toBe(EXIT.failed);
    expect(err.join("\n")).toMatch(/too_large.*changed files/);
    expect(written.size).toBe(0);
    expect(ingest).not.toHaveBeenCalled();
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("exits non-zero and writes no file when the planner fails or refuses", async () => {
    for (const [reply, code] of [
      [() => parsedMessage(null, { stop_reason: "refusal" }), "refused"],
      [() => parsedMessage(null), "planner_failed"],
      [() => new Error("socket hang up"), "planner_failed"],
    ] as const) {
      const { deps, written, err } = setup({ reply });
      expect(await runPreload(["https://github.com/acme/shop/pull/6"], deps)).toBe(EXIT.failed);
      expect(err.join("\n")).toContain(`preload failed (${code})`);
      expect(written.size).toBe(0);
    }
  });

  it("exits non-zero when the file can't be written", async () => {
    const { deps, err } = setup();
    const code = await runPreload(["https://github.com/acme/shop/pull/8"], {
      ...deps,
      writeFile: async () => {
        throw new Error("EACCES: permission denied");
      },
    });
    expect(code).toBe(EXIT.failed);
    expect(err.join("\n")).toMatch(/couldn't write .*EACCES/);
  });
});

describe("runPreload: success", () => {
  it("runs the normal pipeline once and writes a schema-valid replay to <owner>-<repo>-<n>.json, lowercase", async () => {
    const { deps, written, out, err, head, ingest, claude } = setup();
    expect(await runPreload(["https://github.com/Acme/Shop/pull/12/files"], deps)).toBe(EXIT.ok);

    expect(err).toEqual([]);
    expect(head).toHaveBeenCalledTimes(1);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(claude.parse).toHaveBeenCalledTimes(1);
    expect(deps.mkdir).toHaveBeenCalledWith(OUT);

    const file = path.join(OUT, "acme-shop-12.json");
    expect([...written.keys()]).toEqual([file]);
    const replay = ReplaySchema.parse(JSON.parse(written.get(file)!));
    expect(replay.pr).toMatchObject({ owner: "Acme", repo: "Shop", number: 12 });
    expect(replay.chapters.length).toBeGreaterThanOrEqual(1);
    expect(written.get(file)!.endsWith("}\n")).toBe(true);
    expect(out.join("\n")).toMatch(/Wrote .*acme-shop-12\.json: \d+ chapters/);
  });
});
