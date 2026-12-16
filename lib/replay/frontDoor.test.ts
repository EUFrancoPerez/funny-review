import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrRef } from "@/lib/github/parsePrUrl";
import { planWithClaude } from "@/lib/planner/plan";
import { fakeAnthropic, makeIngestion } from "@/test/fakes";
import { CreateReplayResponseSchema, DEMO_MODE_MESSAGE, ReplayErrorBodySchema } from "./api";
import type { CreateReplayDeps } from "./createReplay";
import { DEMO_EXAMPLE, EXAMPLES } from "./examples";
import { handleCreateReplay } from "./handler";
import { findPreloaded } from "./preloaded";
import { SingleFlight, createMemoryStore } from "./store";

/*
 * POST /api/replays in front of the pipeline: preloaded examples and demo mode. GitHub and Claude
 * are counted fakes; a test that expects "no call" asserts every one of them stayed at zero.
 */

const DEPLOYED = { VERCEL_ENV: "production" };
const PREVIEW = { VERCEL_ENV: "preview" };
const UPSTASH = { UPSTASH_REDIS_REST_URL: "https://eu1-example.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t0ken" };
const LOCAL = {};
const NO_CALLS = { github: 0, planner: 0, claude: 0 };

const prUrl = (ref: PrRef) => `https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`;

function post(url: string): Request {
  return new Request("http://localhost/api/replays", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

/** Fake GitHub (a small PR per ref, or `lines` changed lines in one hunk) and a counted fake Claude. */
function setup(options: { lines?: number; dailyLimit?: number } = {}) {
  const claude = fakeAnthropic();
  const ingestion = (ref: PrRef) =>
    makeIngestion(
      [
        { path: "src/a.ts", hunks: [options.lines ?? 4, 3] },
        { path: "src/b.ts", hunks: [2, 2] },
        { path: "src/c.test.ts", hunks: [5] },
      ],
      ref,
    );
  const head = vi.fn(async (ref: PrRef) => ingestion(ref).pr);
  const ingest = vi.fn(async (ref: PrRef) => ingestion(ref));
  const planner = vi.fn((i: Parameters<CreateReplayDeps["planner"]>[0]) => planWithClaude(i, { client: claude.client }));
  const deps: Partial<CreateReplayDeps> = {
    head,
    ingest,
    planner,
    store: createMemoryStore(),
    now: () => new Date("2026-12-15T09:00:00.000Z"),
    dailyLimit: options.dailyLimit ?? 20,
    flights: new SingleFlight(),
    sleep: async () => {},
  };
  const calls = () => ({
    github: head.mock.calls.length + ingest.mock.calls.length,
    planner: planner.mock.calls.length,
    claude: claude.parse.mock.calls.length,
  });
  return { deps, calls, claude };
}

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ReplayErrorBodySchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  return body;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/replays: preloaded examples", () => {
  it.each(EXAMPLES.map((e) => [`${e.owner}/${e.repo}#${e.number}`, e] as const))(
    "answers %s from static JSON as cached, with no GitHub or Claude call",
    async (_, example) => {
      const { deps, calls } = setup();
      const res = await handleCreateReplay(post(prUrl(example)), deps, { env: LOCAL });

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = CreateReplayResponseSchema.parse(await res.json());
      expect(body.cached).toBe(true);
      expect(body.replay).toEqual(findPreloaded(example));
      expect(calls()).toEqual(NO_CALLS);
    },
  );

  it("matches the URL forms the home input accepts, ignoring owner/repo case", async () => {
    const { deps, calls } = setup();
    for (const url of [
      "https://github.com/eufrancoperez/FUNNY-REVIEW-DEMO/pull/1",
      "github.com/EUFrancoPerez/funny-review-demo/pull/1/files",
      "https://www.github.com/EUFrancoPerez/funny-review-demo/pull/1?diff=split#top",
    ]) {
      const body = CreateReplayResponseSchema.parse(await (await handleCreateReplay(post(url), deps, { env: LOCAL })).json());
      expect(body.replay.pr.title).toBe(DEMO_EXAMPLE.title);
    }
    expect(calls()).toEqual(NO_CALLS);
  });

  it("works on a deployed site in demo mode, and doesn't use a daily slot", async () => {
    const { deps, calls } = setup({ dailyLimit: 0 });
    const res = await handleCreateReplay(post(prUrl(DEMO_EXAMPLE)), deps, { env: DEPLOYED });
    expect(res.status).toBe(200);
    expect(calls()).toEqual(NO_CALLS);
  });
});

describe("POST /api/replays: demo mode", () => {
  const NEW_PR = "https://github.com/acme/shop/pull/7";

  it.each([
    ["production", DEPLOYED],
    ["preview", PREVIEW],
  ])("a %s deployment without Upstash answers a new PR with 503 demo_mode, before GitHub or Claude", async (_, env) => {
    const { deps, calls } = setup();
    const body = await expectError(await handleCreateReplay(post(NEW_PR), deps, { env }), 503, "demo_mode");
    expect(body.error.message).toBe(DEMO_MODE_MESSAGE);
    expect(calls()).toEqual(NO_CALLS);
  });

  it("still answers a malformed URL with invalid_url in demo mode", async () => {
    const { deps, calls } = setup();
    await expectError(await handleCreateReplay(post("https://gitlab.com/a/b/-/merge_requests/1"), deps, { env: DEPLOYED }), 400, "invalid_url");
    expect(calls()).toEqual(NO_CALLS);
  });

  it("FUNNY_REVIEW_DEMO_MODE=1 turns it on anywhere, even with Upstash", async () => {
    const { deps, calls } = setup();
    for (const env of [{ FUNNY_REVIEW_DEMO_MODE: "1" }, { FUNNY_REVIEW_DEMO_MODE: "1", ...DEPLOYED, ...UPSTASH }]) {
      await expectError(await handleCreateReplay(post(NEW_PR), deps, { env }), 503, "demo_mode");
    }
    expect(calls()).toEqual(NO_CALLS);
  });

  it("FUNNY_REVIEW_DEMO_MODE=0 turns it off on a deployed site without Upstash", async () => {
    const { deps, calls } = setup();
    const res = await handleCreateReplay(post(NEW_PR), deps, { env: { ...DEPLOYED, FUNNY_REVIEW_DEMO_MODE: "0" } });
    expect(res.status).toBe(200);
    expect(CreateReplayResponseSchema.parse(await res.json()).cached).toBe(false);
    expect(calls()).toEqual({ github: 2, planner: 1, claude: 1 });
  });

  it("locally (no VERCEL_ENV, no Upstash) new replays go through the normal path", async () => {
    const { deps, calls, claude } = setup();
    const res = await handleCreateReplay(post(NEW_PR), deps, { env: LOCAL });
    expect(res.status).toBe(200);
    const body = CreateReplayResponseSchema.parse(await res.json());
    expect(body.cached).toBe(false);
    expect(body.replay.pr.repo).toBe("shop");
    expect(calls().github).toBeGreaterThan(0);
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/replays: deployed with Upstash", () => {
  const env = { ...DEPLOYED, ...UPSTASH };

  it("plans new PRs until the daily cap, then answers daily_limit; cached and preloaded replays still open", async () => {
    const { deps, claude } = setup({ dailyLimit: 2 });
    const url = (n: number) => `https://github.com/acme/shop/pull/${n}`;

    for (const n of [1, 2]) {
      const res = await handleCreateReplay(post(url(n)), deps, { env });
      expect(res.status).toBe(200);
      expect(CreateReplayResponseSchema.parse(await res.json()).cached).toBe(false);
    }
    expect(claude.parse).toHaveBeenCalledTimes(2);

    await expectError(await handleCreateReplay(post(url(3)), deps, { env }), 429, "daily_limit");
    expect(claude.parse).toHaveBeenCalledTimes(2);

    const cached = await handleCreateReplay(post(url(1)), deps, { env });
    expect(CreateReplayResponseSchema.parse(await cached.json()).cached).toBe(true);
    const preloaded = await handleCreateReplay(post(prUrl(DEMO_EXAMPLE)), deps, { env });
    expect(CreateReplayResponseSchema.parse(await preloaded.json()).cached).toBe(true);
    expect(claude.parse).toHaveBeenCalledTimes(2);
  });

  it("answers a PR over the size cap with 413 too_large and no Claude call", async () => {
    const { deps, calls } = setup({ lines: 6_001 });
    await expectError(await handleCreateReplay(post("https://github.com/acme/shop/pull/9"), deps, { env }), 413, "too_large");
    expect(calls().planner).toBe(0);
    expect(calls().claude).toBe(0);
  });
});
