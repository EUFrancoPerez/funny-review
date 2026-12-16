import { InternalServerError } from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IngestError } from "@/lib/github/ingest";
import type { PrRef } from "@/lib/github/parsePrUrl";
import { planWithClaude } from "@/lib/planner/plan";
import { SHA_A, SHA_B, demoIngestion, fakeAnthropic, makeIngestion, parsedMessage, planFor } from "@/test/fakes";
import { CreateReplayResponseSchema } from "./api";
import {
  AFTER_PLAN_RESERVE_MS,
  BUSY_MESSAGE,
  MAX_CHANGED_FILES,
  MAX_PLANNED_HUNKS,
  MAX_PLANNED_LINES,
  MAX_PROMPT_BYTES,
  MIN_PLANNER_MS,
  NO_PLANNER_MODEL,
  PLAN_POLL_MS,
  REQUEST_BUDGET_MS,
  ReplayError,
  createReplay,
  type CreateReplayDeps,
} from "./createReplay";
import { ReplaySchema, type Ingestion } from "./schema";
import { SingleFlight, createMemoryStore, type ReplayStore } from "./store";

const URL_7 = "https://github.com/acme/shop/pull/7";
const DAY1 = new Date("2026-12-15T09:00:00.000Z");

/**
 * Wires createReplay to a fake GitHub (a mutable ingestion: `head` returns its PR metadata, `ingest`
 * all of it), a counted fake Claude, a memory store and a sleep that doesn't wait.
 */
function setup(
  initial: Ingestion = makeIngestion([
    { path: "src/a.ts", hunks: [3, 4] },
    { path: "src/b.ts", hunks: [2] },
  ]),
) {
  const state = { ingestion: initial, now: DAY1 };
  const claude = fakeAnthropic();
  const store = createMemoryStore();
  const head = vi.fn(async (ref: PrRef) => {
    void ref;
    return structuredClone(state.ingestion.pr);
  });
  const ingest = vi.fn(async (ref: PrRef) => {
    void ref;
    return structuredClone(state.ingestion);
  });
  const sleep = vi.fn(async (ms: number) => {
    void ms;
  });
  const deps: Partial<CreateReplayDeps> = {
    head,
    ingest,
    planner: (ingestion, options) => planWithClaude(ingestion, { client: claude.client, ...options }),
    store,
    now: () => state.now,
    dailyLimit: 20,
    flights: new SingleFlight(),
    sleep,
  };
  return { state, claude, store, head, ingest, sleep, deps, run: (url = URL_7) => createReplay(url, deps) };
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
    const planned = result.replay.chapters.filter((c) => !c.unsorted);
    expect(planned.length).toBeGreaterThanOrEqual(4);
    expect(planned.length).toBeLessThanOrEqual(8);
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });

  it("records the model that answered, e.g. after a server-side refusal fallback", async () => {
    const { deps, state } = setup();
    const fellBack = fakeAnthropic(() => parsedMessage(planFor(state.ingestion), { model: "claude-opus-4-8" }));
    const planner: CreateReplayDeps["planner"] = (i) => planWithClaude(i, { client: fellBack.client });
    const result = await createReplay(URL_7, { ...deps, planner });
    expect(result.replay.model).toBe("claude-opus-4-8");
  });

  it("plans the same owner/repo#n@headSha once; a new head SHA plans again", async () => {
    const { run, claude, state, head, ingest } = setup();

    const first = await run();
    const second = await run();
    expect(claude.parse).toHaveBeenCalledTimes(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.replay).toEqual(first.replay);
    // A cache hit reads only the PR's metadata from GitHub, never its file pages.
    expect(head).toHaveBeenCalledTimes(2);
    expect(ingest).toHaveBeenCalledTimes(1);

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

  it(`rejects more than ${MAX_CHANGED_FILES} files as too_large from PR metadata, before reading files`, async () => {
    const files = Array.from({ length: 301 }, (_, i) => ({ path: `src/f${i}.ts`, hunks: [1] }));
    const { run, claude, ingest } = setup(makeIngestion(files));
    const err = await replayError(run());
    expect(err.code).toBe("too_large");
    expect(err.message).toBe("This PR is too big to replay: 301 changed files. The limit is 6,000 lines or 300 files.");
    expect(ingest).not.toHaveBeenCalled();
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it(`rejects more than ${MAX_PLANNED_HUNKS} hunks as too_large: their ids alone would crowd the answer`, async () => {
    const files = Array.from({ length: 250 }, (_, i) => ({ path: `src/f${i}.ts`, hunks: [1, 1, 1, 1, 1] }));
    const { run, claude } = setup(makeIngestion(files));
    const err = await replayError(run());
    expect(err.code).toBe("too_large");
    expect(err.message).toBe(
      "This PR is too big to replay: 1,250 separate changes (hunks) to sort into chapters. The limit is 1,000.",
    );
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("says so when the diff text is too long for one Claude call, even under the line cap", async () => {
    // Two "lines" of base64 or minified code the filler rules didn't catch: 600 KB of text.
    const ingestion = makeIngestion([{ path: "src/data.ts", hunks: [2] }]);
    const text = `@@ -1,0 +1,2 @@\n+${"A".repeat(300_000)}\n+${"B".repeat(300_000)}`;
    ingestion.hunks[0] = { ...ingestion.hunks[0]!, text };
    const { run, claude, store } = setup(ingestion);

    const err = await replayError(run());
    expect(err.code).toBe("too_large");
    expect(err.status).toBe(413);
    expect(err.message).toMatch(
      /^This PR's diff is too long for one Claude call: 60\d KB of text to read\. The limit is 500 KB\.$/,
    );
    expect(MAX_PROMPT_BYTES).toBe(500_000);
    expect(claude.parse).not.toHaveBeenCalled();
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(true); // no slot was used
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

  it("skips Claude and the daily slot when only filler changed, and doesn't cache the result", async () => {
    const { run, claude, store, ingest } = setup(makeIngestion([{ path: "yarn.lock", hunks: [50], filler: "lockfile" }]));
    const result = await run();
    expect(result.replay.chapters).toEqual([]);
    expect(result.replay.model).toBe(NO_PLANNER_MODEL);
    expect(claude.parse).not.toHaveBeenCalled();
    expect(await store.dailySlotsUsed(DAY1)).toBe(0);
    // It cost no slot, so storing it would let anyone fill the cache with lockfile-only PRs.
    expect(await store.get(result.replay.id)).toBeNull();
    await expect(run()).resolves.toMatchObject({ cached: false });
    expect(ingest).toHaveBeenCalledTimes(2);
  });

  it("answers daily_limit before the full GitHub read once today's slots are used up", async () => {
    const { deps, claude, head, ingest, store, state } = setup();
    const planned = await createReplay(URL_7, deps);
    expect(await store.dailySlotsUsed(DAY1)).toBe(1);

    // A cached replay still opens past the cap...
    await expect(createReplay(URL_7, { ...deps, dailyLimit: 1 })).resolves.toMatchObject({ cached: true, replay: planned.replay });
    // ...but a new one (here: a new head) stops after the one metadata read: no file pages, no lock, no Claude.
    state.ingestion = { ...state.ingestion, pr: { ...state.ingestion.pr, headSha: SHA_B } };
    const lock = vi.spyOn(store, "lockPlanning");
    const err = await replayError(createReplay(URL_7, { ...deps, dailyLimit: 1 }));
    expect(err.code).toBe("daily_limit");
    expect(head).toHaveBeenCalledTimes(3);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(lock).not.toHaveBeenCalled();
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });

  it("fails closed, before the full read, when today's count can't be read", async () => {
    const { deps, claude, ingest } = setup();
    const store: ReplayStore = { ...createMemoryStore(), dailySlotsUsed: async () => Promise.reject(new Error("down")) };
    const err = await replayError(createReplay(URL_7, { ...deps, store }));
    expect(err.code).toBe("planner_failed");
    expect(ingest).not.toHaveBeenCalled();
    expect(claude.parse).not.toHaveBeenCalled();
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

  it("maps ingestion errors 1:1 onto the API codes, from either GitHub read", async () => {
    const codes = ["not_found", "rate_limited", "unauthorized", "too_large", "github_unavailable"] as const;
    for (const read of ["head", "ingest"] as const) {
      for (const code of codes) {
        const { deps, claude } = setup();
        const err = await replayError(
          createReplay(URL_7, { ...deps, [read]: async () => Promise.reject(new IngestError(code)) }),
        );
        expect(err.code).toBe(code);
        expect(err.message).toBe(new IngestError(code).message);
        expect(claude.parse).not.toHaveBeenCalled();
      }
      const { deps } = setup();
      const err = await replayError(createReplay(URL_7, { ...deps, [read]: async () => Promise.reject(new Error("?")) }));
      expect(err.code).toBe("github_unavailable");
    }
  });

  it("plans the head it actually read when a push lands between the two GitHub reads", async () => {
    const { deps, claude, store, state } = setup();
    const pushed = { ...state.ingestion, pr: { ...state.ingestion.pr, headSha: SHA_B } };
    const run = () => createReplay(URL_7, { ...deps, ingest: async () => structuredClone(pushed) });

    const first = await run();
    expect(first.replay.id).toBe(`acme/shop#7@${SHA_B}`);
    expect(await store.get(`acme/shop#7@${SHA_A}`)).toBeNull();

    // The new head is cached now, so a request that still sees the old head first reuses it.
    const second = await run();
    expect(second).toMatchObject({ cached: true, replay: { id: `acme/shop#7@${SHA_B}` } });
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });
});

describe("createReplay across server instances (planning lock)", () => {
  const ID = `acme/shop#7@${SHA_A}`;

  it("waits for the replay another instance is planning instead of calling Claude again", async () => {
    const other = setup();
    const planned = (await other.run()).replay;

    const { deps, claude, store, sleep } = setup();
    expect(await store.lockPlanning(ID)).toBe(true); // another instance is planning
    sleep.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => {
      await store.put(planned);
      await store.unlockPlanning(ID);
    });

    const result = await createReplay(URL_7, { ...deps, dailyLimit: 1 });
    expect(result).toEqual({ replay: planned, cached: true });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(PLAN_POLL_MS);
    expect(claude.parse).not.toHaveBeenCalled();
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(true); // no slot was used
  });

  it("gives up with a friendly planner_failed when the other instance stops without a replay", async () => {
    const { deps, claude, store, sleep } = setup();
    await store.lockPlanning(ID);
    sleep.mockImplementationOnce(async () => store.unlockPlanning(ID));
    const err = await replayError(createReplay(URL_7, deps));
    expect(err.code).toBe("planner_failed");
    expect(err.message).toBe(BUSY_MESSAGE);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("stops waiting when the request runs out of time", async () => {
    const { deps, claude, store, sleep } = setup();
    await store.lockPlanning(ID);
    const err = await replayError(createReplay(URL_7, deps));
    expect(err.message).toBe(BUSY_MESSAGE);
    expect(sleep).toHaveBeenCalledTimes(Math.floor((REQUEST_BUDGET_MS - AFTER_PLAN_RESERVE_MS) / PLAN_POLL_MS));
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("takes and releases the lock around planning, whether it succeeds or fails", async () => {
    const ok = setup();
    const lock = vi.spyOn(ok.store, "lockPlanning");
    await ok.run();
    expect(lock).toHaveBeenCalledWith(ID);
    expect(await ok.store.isPlanning(ID)).toBe(false);

    const failing = setup();
    const broken = fakeAnthropic(() => parsedMessage(null));
    await replayError(
      createReplay(URL_7, { ...failing.deps, planner: (i) => planWithClaude(i, { client: broken.client }) }),
    );
    expect(await failing.store.isPlanning(ID)).toBe(false);
  });

  it("re-reads the cache after taking the lock, in case the previous holder just finished", async () => {
    const other = setup();
    const planned = (await other.run()).replay;
    const { deps, claude, store } = setup();
    await store.put(planned);
    const get = vi.spyOn(store, "get").mockResolvedValueOnce(null); // the first read misses
    await expect(createReplay(URL_7, deps)).resolves.toEqual({ replay: planned, cached: true });
    expect(get).toHaveBeenCalledTimes(2);
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("fails closed when the lock can't be taken (Redis down)", async () => {
    const { deps, claude } = setup();
    const store: ReplayStore = { ...createMemoryStore(), lockPlanning: async () => Promise.reject(new Error("down")) };
    const err = await replayError(createReplay(URL_7, { ...deps, store }));
    expect(err.code).toBe("planner_failed");
    expect(claude.parse).not.toHaveBeenCalled();
  });
});

describe("createReplay time budget", () => {
  it("gives Claude what is left of the request's budget, minus room for the cache write", async () => {
    const { deps, claude, state } = setup();
    const head = async () => {
      state.now = new Date(DAY1.getTime() + 100_000); // GitHub took 100 s
      return structuredClone(state.ingestion.pr);
    };
    await createReplay(URL_7, { ...deps, head });
    const [, options] = claude.parse.mock.calls[0] as unknown as [unknown, { timeout: number }];
    expect(options.timeout).toBe(REQUEST_BUDGET_MS - AFTER_PLAN_RESERVE_MS - 100_000);
  });

  it("doesn't start (or pay for) a Claude call that couldn't finish in time", async () => {
    const { deps, claude, store, state } = setup();
    const head = async () => {
      state.now = new Date(DAY1.getTime() + REQUEST_BUDGET_MS - AFTER_PLAN_RESERVE_MS - MIN_PLANNER_MS + 1);
      return structuredClone(state.ingestion.pr);
    };
    const err = await replayError(createReplay(URL_7, { ...deps, head, dailyLimit: 1 }));
    expect(err.code).toBe("planner_failed");
    expect(claude.parse).not.toHaveBeenCalled();
    expect(await store.reserveDailySlot(state.now, 1)).toBe(true); // no slot was used
    expect(await store.isPlanning(`acme/shop#7@${SHA_A}`)).toBe(false);
  });
});
