import { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import { IngestionSchema } from "@/lib/replay/schema";
import { IngestError, ingestPr, readPrHead, toIngestError } from "./ingest";

const ref = { owner: "acme", repo: "shop", number: 7 };
const API = "https://api.github.com";
const HEAD_SHA = "0123456789abcdef0123456789abcdef01234567";

type FakeFile = { filename: string; status?: string; additions?: number; deletions?: number; patch?: string; previous_filename?: string };

type RepoVisibility = { private: boolean; visibility?: string };
const PUBLIC: RepoVisibility = { private: false, visibility: "public" };

const pull = (changedFiles: number, opts: { sha?: string; repo?: RepoVisibility } = {}) => ({
  number: 7,
  title: "feat: checkout v2",
  html_url: "https://github.com/Acme/Shop/pull/7",
  user: { login: "octo-agent" },
  head: { sha: opts.sha ?? HEAD_SHA, ref: "agent/checkout" },
  base: { ref: "main", repo: { name: "Shop", owner: { login: "Acme" }, ...(opts.repo ?? PUBLIC) } },
  additions: 120,
  deletions: 30,
  changed_files: changedFiles,
});

function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json; charset=utf-8", ...init.headers },
  });
}

/** One state of the PR's head: its SHA, its files and (if it disagrees with them) GitHub's file count. */
type Version = { sha: string; files: FakeFile[]; changedFiles?: number };

/**
 * An Octokit whose HTTP layer is a fake GitHub that pages the file list like the real API.
 * `pushBefore` lists 1-based request numbers: before serving each one, the head moves to the next
 * version, as if the agent pushed while the PR was being read.
 */
function fakeGitHub(
  opts: {
    files?: FakeFile[];
    versions?: Version[];
    pushBefore?: number[];
    repo?: RepoVisibility;
    pullStatus?: number;
    pullHeaders?: Record<string, string>;
    pullMessage?: string;
  } = {},
) {
  const versions = (opts.versions ?? [{ sha: HEAD_SHA, files: opts.files ?? [] }]).map((v) => ({
    ...v,
    files: v.files.map((f) => ({ status: "modified", additions: 0, deletions: 0, changes: 0, sha: "f".repeat(40), ...f })),
  }));
  let current = 0;
  const calls: string[] = [];

  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url.pathname + url.search);
    if (opts.pushBefore?.includes(calls.length)) current = Math.min(current + 1, versions.length - 1);
    const version = versions[current]!;
    const files = version.files;

    if (url.pathname === "/repos/acme/shop/pulls/7") {
      if (opts.pullStatus && opts.pullStatus >= 400) {
        return json(
          { message: opts.pullMessage ?? "Not Found", documentation_url: "https://docs.github.com/rest" },
          { status: opts.pullStatus, headers: opts.pullHeaders },
        );
      }
      return json(pull(version.changedFiles ?? files.length, { sha: version.sha, repo: opts.repo }));
    }

    if (url.pathname === "/repos/acme/shop/pulls/7/files") {
      const perPage = Number(url.searchParams.get("per_page") ?? 30);
      const page = Number(url.searchParams.get("page") ?? 1);
      const lastPage = Math.max(1, Math.ceil(files.length / perPage));
      const link = (p: number) => `<${API}/repos/acme/shop/pulls/7/files?per_page=${perPage}&page=${p}>`;
      const links = page < lastPage ? [`${link(page + 1)}; rel="next"`, `${link(lastPage)}; rel="last"`] : [];
      return json(files.slice((page - 1) * perPage, page * perPage), {
        headers: links.length ? { link: links.join(", ") } : {},
      });
    }

    return json({ message: "Not Found" }, { status: 404 });
  });

  const silent = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
  const octokit = new Octokit({ request: { fetch }, log: silent });
  return { octokit, calls };
}

const tsPatch = (i: number) => `@@ -${i},2 +${i},3 @@\n line ${i}\n+added ${i}\n line ${i + 1}`;

describe("ingestPr", () => {
  it("returns every changed file across pages", async () => {
    const files = Array.from({ length: 230 }, (_, i) => ({
      filename: `src/file-${String(i).padStart(3, "0")}.ts`,
      additions: 1,
      patch: tsPatch(i + 1),
    }));
    const { octokit, calls } = fakeGitHub({ files });

    const result = await ingestPr(ref, { octokit });

    expect(calls).toEqual([
      "/repos/acme/shop/pulls/7",
      "/repos/acme/shop/pulls/7/files?per_page=100",
      "/repos/acme/shop/pulls/7/files?per_page=100&page=2",
      "/repos/acme/shop/pulls/7/files?per_page=100&page=3",
      // Read again to check that no push landed while the pages were fetched.
      "/repos/acme/shop/pulls/7",
    ]);
    expect(result.files).toHaveLength(230);
    expect(result.files.map((f) => f.path)).toEqual(files.map((f) => f.filename));
    expect(result.hunks).toHaveLength(230);
    expect(result.hunks.at(-1)).toMatchObject({ id: "H230", file: "src/file-229.ts" });
    expect(() => IngestionSchema.parse(result)).not.toThrow();
  });

  it("maps PR metadata with GitHub's canonical owner/repo casing", async () => {
    const { octokit } = fakeGitHub({ files: [{ filename: "a.ts", patch: tsPatch(1) }] });
    const { pr } = await ingestPr(ref, { octokit });
    expect(pr).toEqual({
      owner: "Acme",
      repo: "Shop",
      number: 7,
      title: "feat: checkout v2",
      url: "https://github.com/Acme/Shop/pull/7",
      author: "octo-agent",
      headSha: HEAD_SHA,
      baseRef: "main",
      headRef: "agent/checkout",
      additions: 120,
      deletions: 30,
      changedFiles: 1,
    });
  });

  it("numbers hunks H1..Hn in file order then patch order, identically on every run", async () => {
    const files: FakeFile[] = [
      { filename: "a.ts", patch: `${tsPatch(1)}\n${tsPatch(40)}` },
      { filename: "b.png" },
      { filename: "c.ts", patch: tsPatch(5) },
    ];
    const first = await ingestPr(ref, { octokit: fakeGitHub({ files }).octokit });
    const second = await ingestPr(ref, { octokit: fakeGitHub({ files }).octokit });

    expect(first.hunks.map((h) => `${h.id} ${h.file} ${h.oldStart}`)).toEqual(["H1 a.ts 1", "H2 a.ts 40", "H3 c.ts 5"]);
    expect(second).toEqual(first);
  });

  it("keeps files without a patch, flagged noDiff with zero hunks", async () => {
    const { octokit } = fakeGitHub({
      files: [
        { filename: "assets/logo.png", status: "added" },
        { filename: "data/huge.csv", additions: 90000 },
        { filename: "src/app.ts", additions: 1, patch: tsPatch(1) },
        { filename: "src/new-name.ts", status: "renamed", previous_filename: "src/old-name.ts" },
      ],
    });
    const result = await ingestPr(ref, { octokit });

    expect(result.files.map((f) => [f.path, f.noDiff, f.noDiffReason])).toEqual([
      ["assets/logo.png", true, "no_line_changes"],
      ["data/huge.csv", true, "too_large"],
      ["src/app.ts", false, undefined],
      ["src/new-name.ts", true, "no_line_changes"],
    ]);
    expect(result.files[3]).toMatchObject({ status: "renamed", previousPath: "src/old-name.ts" });
    expect(result.hunks.map((h) => h.file)).toEqual(["src/app.ts"]);
  });

  it("re-reads a PR that got a push mid-ingest, and returns only the new version", async () => {
    const A = "a".repeat(40);
    const B = "b".repeat(40);
    const { octokit, calls } = fakeGitHub({
      versions: [
        { sha: A, files: [{ filename: "src/app.ts", additions: 1, patch: tsPatch(1) }] },
        {
          sha: B,
          files: [
            { filename: "src/app.ts", additions: 1, patch: tsPatch(1) },
            { filename: "src/retry.ts", additions: 1, patch: tsPatch(9) },
          ],
        },
      ],
      // The push lands after GitHub answered the first PR read, before the file list.
      pushBefore: [2],
    });

    const result = await ingestPr(ref, { octokit });

    expect(calls.filter((c) => c === "/repos/acme/shop/pulls/7")).toHaveLength(4);
    expect(result.pr.headSha).toBe(B);
    expect(result.pr.changedFiles).toBe(2);
    expect(result.files.map((f) => f.path)).toEqual(["src/app.ts", "src/retry.ts"]);
    expect(result.hunks.map((h) => `${h.id} ${h.file}`)).toEqual(["H1 src/app.ts", "H2 src/retry.ts"]);
  });

  it("gives up with a friendly error when the head keeps moving", async () => {
    const versions = ["a", "b", "c"].map((c) => ({ sha: c.repeat(40), files: [{ filename: "src/app.ts", patch: tsPatch(1) }] }));
    const { octokit, calls } = fakeGitHub({ versions, pushBefore: [2, 5] });

    await expect(ingestPr(ref, { octokit })).rejects.toMatchObject({ code: "github_unavailable" });
    expect(calls).toHaveLength(6);
  });

  it("doesn't return a file list that is missing files GitHub counted", async () => {
    const { octokit, calls } = fakeGitHub({
      versions: [{ sha: HEAD_SHA, files: [{ filename: "src/app.ts", patch: tsPatch(1) }], changedFiles: 2 }],
    });

    await expect(ingestPr(ref, { octokit })).rejects.toMatchObject({ code: "github_unavailable" });
    expect(calls).toHaveLength(6);
  });

  it.each([
    ["private", { private: true, visibility: "private" }],
    ["internal", { private: false, visibility: "internal" }],
  ])("treats a %s repo's PR as not found, without reading its files", async (_label, repo) => {
    const { octokit, calls } = fakeGitHub({ repo, files: [{ filename: "src/secret.ts", patch: tsPatch(1) }] });
    const err = await ingestPr(ref, { octokit }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(IngestError);
    expect(err).toMatchObject({ code: "not_found" });
    expect((err as IngestError).message).toMatch(/^PR not found or not public\./);
    expect(calls).toEqual(["/repos/acme/shop/pulls/7"]);
  });

  it("puts filler files in the filler bucket with their line counts", async () => {
    const { octokit } = fakeGitHub({
      files: [
        { filename: "package-lock.json", additions: 400, deletions: 20, patch: tsPatch(1) },
        { filename: "src/app.ts", additions: 1, patch: tsPatch(1) },
        { filename: "src/__snapshots__/app.test.ts.snap", additions: 30, deletions: 5, patch: tsPatch(1) },
      ],
    });
    const result = await ingestPr(ref, { octokit });

    expect(result.filler).toEqual({ files: ["package-lock.json", "src/__snapshots__/app.test.ts.snap"], lines: 455 });
    expect(result.files.map((f) => [f.path, f.isFiller, f.fillerReason])).toEqual([
      ["package-lock.json", true, "lockfile"],
      ["src/app.ts", false, undefined],
      ["src/__snapshots__/app.test.ts.snap", true, "snapshot"],
    ]);
    // Filler hunks keep their place in the single H1..Hn sequence.
    expect(result.hunks.map((h) => `${h.id} ${h.file}`)).toEqual([
      "H1 package-lock.json",
      "H2 src/app.ts",
      "H3 src/__snapshots__/app.test.ts.snap",
    ]);
  });

  it("turns a 404 into a friendly 'PR not found or not public' error", async () => {
    const { octokit } = fakeGitHub({ pullStatus: 404 });
    const err = await ingestPr(ref, { octokit }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(IngestError);
    expect(err).toMatchObject({ code: "not_found", status: 404 });
    expect((err as IngestError).message).toMatch(/^PR not found or not public\./);
  });

  it("treats a forbidden PR as not found or not public", async () => {
    const { octokit } = fakeGitHub({ pullStatus: 403, pullMessage: "Resource not accessible by integration" });
    await expect(ingestPr(ref, { octokit })).rejects.toMatchObject({ code: "not_found", status: 403 });
  });

  it("reports an exhausted rate limit as such, not as a missing PR", async () => {
    const { octokit } = fakeGitHub({
      pullStatus: 403,
      pullMessage: "API rate limit exceeded",
      pullHeaders: { "x-ratelimit-remaining": "0" },
    });
    await expect(ingestPr(ref, { octokit })).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("refuses PRs larger than GitHub will list", async () => {
    const octokit = {
      rest: { pulls: { get: vi.fn(async () => ({ data: pull(3001) })), listFiles: vi.fn() } },
      paginate: vi.fn(),
    } as unknown as Octokit;
    await expect(ingestPr(ref, { octokit })).rejects.toMatchObject({ code: "too_large" });
    expect(octokit.paginate).not.toHaveBeenCalled();
  });
});

describe("readPrHead", () => {
  it("reads only the PR itself (one request), with the same metadata ingestPr returns", async () => {
    const files = Array.from({ length: 230 }, (_, i) => ({
      filename: `src/f${i}.ts`,
      additions: 1,
      patch: tsPatch(1),
    }));
    const { octokit, calls } = fakeGitHub({ files });
    const head = await readPrHead(ref, { octokit });
    expect(calls).toEqual(["/repos/acme/shop/pulls/7"]);
    expect(head).toEqual((await ingestPr(ref, { octokit: fakeGitHub({ files }).octokit })).pr);
    expect(head).toMatchObject({ owner: "Acme", repo: "Shop", headSha: HEAD_SHA, changedFiles: 230 });
  });

  it("applies the same public-repo rule and error mapping", async () => {
    const hidden = fakeGitHub({ repo: { private: true, visibility: "private" } });
    await expect(readPrHead(ref, { octokit: hidden.octokit })).rejects.toMatchObject({ code: "not_found" });
    await expect(readPrHead(ref, { octokit: fakeGitHub({ pullStatus: 404 }).octokit })).rejects.toBeInstanceOf(
      IngestError,
    );
    const limited = fakeGitHub({ pullStatus: 429, pullMessage: "slow down" });
    await expect(readPrHead(ref, { octokit: limited.octokit })).rejects.toMatchObject({ code: "rate_limited" });
  });
});

describe("toIngestError", () => {
  it("wraps unknown failures without leaking internals", () => {
    const err = toIngestError(new TypeError("fetch failed: ECONNRESET"));
    expect(err.code).toBe("github_unavailable");
    expect(err.message).not.toMatch(/ECONNRESET/);
  });

  it("maps 401 to unauthorized", () => {
    expect(toIngestError({ status: 401, message: "Bad credentials" }).code).toBe("unauthorized");
  });
});
