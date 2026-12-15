import { InternalServerError } from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IngestError } from "@/lib/github/ingest";
import type { PrRef } from "@/lib/github/parsePrUrl";
import { planWithClaude } from "@/lib/planner/plan";
import { SHA_A, SHA_B, demoIngestion, fakeAnthropic, makeIngestion, parsedMessage } from "@/test/fakes";
import { CreateReplayResponseSchema } from "./api";
import {
  MAX_CHANGED_FILES,
  MAX_PLANNED_LINES,
  NO_PLANNER_MODEL,
  ReplayError,
  createReplay,
  type CreateReplayDeps,
} from "./createReplay";
import { ReplaySchema, type Ingestion } from "./schema";
import { SingleFlight, createMemoryStore, type ReplayStore } from "./store";

const URL_7 = "https://github.com/acme/shop/pull/7";
const DAY1 = new Date("2026-12-15T09:00:00.000Z");

/** Wires createReplay to a fake GitHub (a mutable ingestion), a counted fake Claude and a memory store. */
function setup(
  initial: Ingestion = makeIngestion([
    { path: "src/a.ts", hunks: [3, 4] },
    { path: "src/b.ts", hunks: [2] },
  ]),
) {
  const state = { ingestion: initial, now: DAY1 };
  const claude = fakeAnthropic();
  const store = createMemoryStore();
  const ingest = vi.fn(async (ref: PrRef) => {
    void ref;
    return structuredClone(state.ingestion);
  });
  const deps: Partial<CreateReplayDeps> = {
    ingest,
    planner: (ingestion) => planWithClaude(ingestion, { client: claude.client }),
    store,
    now: () => state.now,
    dailyLimit: 20,
    flights: new SingleFlight(),
  };
  return { state, claude, store, ingest, deps, run: (url = URL_7) => createReplay(url, deps) };
}

async function replayError(promise: Promise<unknown>): Promise<ReplayError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ReplayError);
  return err as ReplayError;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("createReplay", () => {
  it("returns a validated replay planned by claude-opus-5-5", async () => {
    const { run, claude } = setup(demoIngestion());
    const result = await run("https://github.com/brewly/brewly-web/pull/482");

    expect(CreateReplayResponseSchema.safeParse(result).success).toBe(true);
    expect(ReplaySchema.safeParse(result.replay).success).toBe(true);
    expect(result.cached).toBe(false);
    expect(result.replay.model).toBe("claude-opus-5-5");
    expect(result.replay.chapters.length).toBeGreaterThanOrEqual(4);
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });

  it("plans the same owner/repo#n@headSha once; a new head SHA plans again", async () => {
    const { run, claude, state } = setup();

    const first = await run();
    const second = await run();
    expect(claude.parse).toHaveBeenCalledTimes(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.replay).toEqual(first.replay);

    state.ingestion = { ...state.ingestion, pr: { ...state.ingestion.pr, headSha: SHA_B } };
    const third = await run();
    expect(claude.parse).toHaveBeenCalledTimes(2);
    expect(third.cached).toBe(false);
    expect(third.replay.id).toBe(`acme/shop#7@${SHA_B}`);
    expect(first.replay.id).toBe(`acme/shop#7@${SHA_A}`);
  });

  it("shares one Claude call between concurrent requests for the same replay", async () => {
    const { run, claude } = setup();
    const results = await Promise.all([run(), run(), run()]);
    expect(claude.parse).toHaveBeenCalledTimes(1);
    expect(new Set(results.map((r) => r.replay.id)).size).toBe(1);
  });

  it(`rejects more than ${MAX_PLANNED_LINES} non-filler lines as too_large, with no Claude call`, async () => {
    const { run, claude } = setup(makeIngestion([{ path: "src/a.ts", hunks: [3000, 3001] }]));
    const err = await replayError(run());
    expect(err.code).toBe("too_large");
    expect(err.status).toBe(413);
    expect(err.message).toBe(
      "This PR is too big to replay: 6,001 changed lines across 1 files. The limit is 6,000 lines or 300 files.",
    );
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it(`rejects more than ${MAX_CHANGED_FILES} files as too_large, with no Claude call`, async () => {
    const files = Array.from({ length: 301 }, (_, i) => ({ path: `src/f${i}.ts`, hunks: [1] }));
    const { run, claude } = setup(makeIngestion(files));
    const err = await replayError(run());
    expect(err.code).toBe("too_large");
    expect(err.message).toContain("301 changed lines across 301 files");
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("accepts exactly 6,000 lines and 300 files", async () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ path: `src/f${i}.ts`, hunks: [20] }));
    const { run, claude } = setup(makeIngestion(files));
    await expect(run()).resolves.toMatchObject({ cached: false });
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });

  it("doesn't count filler lines toward the size cap (they never reach the model)", async () => {
    const { run, claude } = setup(
      makeIngestion([
        { path: "src/a.ts", hunks: [100] },
        { path: "package-lock.json", hunks: [9000, 9000], filler: "lockfile" },
      ]),
    );
    const result = await run();
    expect(result.replay.stats.totalLines).toBe(100);
    expect(claude.parse).toHaveBeenCalledTimes(1);
    const prompt = claude.parse.mock.calls[0]![0].messages[0]!.content;
    expect(prompt).not.toContain("package-lock.json line");
  });

  it("returns daily_limit on the 21st cache miss of a UTC day; cached replays still load; resets the next day", async () => {
    const { run, claude, state } = setup();

    for (let i = 1; i <= 20; i++) {
      state.ingestion = makeIngestion([{ path: "src/a.ts", hunks: [2] }], { number: i });
      await run(`https://github.com/acme/shop/pull/${i}`);
    }
    expect(claude.parse).toHaveBeenCalledTimes(20);

    state.ingestion = makeIngestion([{ path: "src/a.ts", hunks: [2] }], { number: 21 });
    const err = await replayError(run("https://github.com/acme/shop/pull/21"));
    expect(err.code).toBe("daily_limit");
    expect(err.status).toBe(429);
    expect(err.message).toMatch(/midnight UTC/);
    expect(claude.parse).toHaveBeenCalledTimes(20);

    // A replay planned earlier today still loads, without Claude.
    state.ingestion = makeIngestion([{ path: "src/a.ts", hunks: [2] }], { number: 5 });
    await expect(run("https://github.com/acme/shop/pull/5")).resolves.toMatchObject({ cached: true });

    // A new UTC day, a new budget.
    state.now = new Date("2026-12-16T00:00:00.000Z");
    state.ingestion = makeIngestion([{ path: "src/a.ts", hunks: [2] }], { number: 21 });
    await expect(run("https://github.com/acme/shop/pull/21")).resolves.toMatchObject({ cached: false });
    expect(claude.parse).toHaveBeenCalledTimes(21);
  });

  it("maps a refusal to refused (422) and keeps the daily slot", async () => {
    const { deps, store, claude } = setup();
    const refusing = fakeAnthropic(() => parsedMessage(null, { stop_reason: "refusal" }));
    const err = await replayError(
      createReplay(URL_7, { ...deps, planner: (i) => planWithClaude(i, { client: refusing.client }), dailyLimit: 1 }),
    );
    expect(err.code).toBe("refused");
    expect(err.status).toBe(422);
    expect(await store.get(`acme/shop#7@${SHA_A}`)).toBeNull();
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(false);
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("maps a null parsed_output to planner_failed (502) and keeps the daily slot", async () => {
    const { deps, store } = setup();
    const broken = fakeAnthropic(() => parsedMessage(null));
    const err = await replayError(
      createReplay(URL_7, { ...deps, planner: (i) => planWithClaude(i, { client: broken.client }), dailyLimit: 1 }),
    );
    expect(err.code).toBe("planner_failed");
    expect(err.status).toBe(502);
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(false);
  });

  it("gives the slot back when the API failed without generating anything", async () => {
    const { deps, store } = setup();
    const overloaded = fakeAnthropic(() => new InternalServerError(529, undefined, "Overloaded", new Headers()));
    const err = await replayError(
      createReplay(URL_7, { ...deps, planner: (i) => planWithClaude(i, { client: overloaded.client }), dailyLimit: 1 }),
    );
    expect(err.code).toBe("planner_failed");
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(true);
  });

  it("fails (and caches nothing) when the plan placed no hunk at all", async () => {
    const { deps, store } = setup();
    const useless = fakeAnthropic(() => parsedMessage({ chapters: [], modules: [], edges: [] }));
    const err = await replayError(
      createReplay(URL_7, { ...deps, planner: (i) => planWithClaude(i, { client: useless.client }) }),
    );
    expect(err.code).toBe("planner_failed");
    expect(await store.get(`acme/shop#7@${SHA_A}`)).toBeNull();
  });

  it("skips Claude and the daily cap when only filler changed", async () => {
    const { run, claude, deps } = setup(makeIngestion([{ path: "yarn.lock", hunks: [50], filler: "lockfile" }]));
    const result = await createReplay(URL_7, { ...deps, dailyLimit: 0 });
    expect(result.replay.chapters).toEqual([]);
    expect(result.replay.model).toBe(NO_PLANNER_MODEL);
    expect(claude.parse).not.toHaveBeenCalled();
    await expect(run()).resolves.toMatchObject({ cached: true });
  });

  it("still answers when the cache write fails", async () => {
    const { deps, claude } = setup();
    const store: ReplayStore = { ...createMemoryStore(), put: async () => Promise.reject(new Error("too big")) };
    const result = await createReplay(URL_7, { ...deps, store });
    expect(result.cached).toBe(false);
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the daily counter is unreachable", async () => {
    const { deps, claude } = setup();
    const store: ReplayStore = {
      ...createMemoryStore(),
      reserveDailySlot: async () => Promise.reject(new Error("down")),
    };
    const err = await replayError(createReplay(URL_7, { ...deps, store }));
    expect(err.code).toBe("planner_failed");
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("rejects a non-PR URL as invalid_url before reading GitHub", async () => {
    const { run, ingest } = setup();
    const err = await replayError(run("https://github.com/acme/shop/issues/7"));
    expect(err.code).toBe("invalid_url");
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/not a pull request/);
    expect(ingest).not.toHaveBeenCalled();
  });

  it("maps ingestion errors 1:1 onto the API codes", async () => {
    const codes = ["not_found", "rate_limited", "unauthorized", "too_large", "github_unavailable"] as const;
    for (const code of codes) {
      const { deps, claude } = setup();
      const err = await replayError(
        createReplay(URL_7, { ...deps, ingest: async () => Promise.reject(new IngestError(code)) }),
      );
      expect(err.code).toBe(code);
      expect(err.message).toBe(new IngestError(code).message);
      expect(claude.parse).not.toHaveBeenCalled();
    }
    const { deps } = setup();
    const err = await replayError(createReplay(URL_7, { ...deps, ingest: async () => Promise.reject(new Error("?")) }));
    expect(err.code).toBe("github_unavailable");
  });
});
