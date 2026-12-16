import { describe, expect, it, vi } from "vitest";
import { buildReplay } from "@/lib/planner/validate";
import { demoIngestion, planFor } from "@/test/fakes";
import {
  DEFAULT_REPLAYS_PER_DAY,
  PLAN_LOCK_TTL_SECONDS,
  SingleFlight,
  StoreError,
  counterKey,
  createMemoryStore,
  createUpstashStore,
  dailyLimitFromEnv,
  lockKey,
  replayKey,
  storeFromEnv,
  upstashConfigFromEnv,
  utcDay,
} from "./store";

const DAY1 = new Date("2026-12-15T23:59:59.000Z");
const DAY2 = new Date("2026-12-16T00:00:01.000Z");
const ingestion = demoIngestion();
const replay = buildReplay(ingestion, planFor(ingestion), { model: "claude-opus-5-5", now: DAY1 });

describe("utcDay", () => {
  it("uses the UTC date, so the counter resets at UTC midnight", () => {
    expect(utcDay(DAY1)).toBe("2026-12-15");
    expect(utcDay(DAY2)).toBe("2026-12-16");
    expect(utcDay(new Date("2026-12-15T23:30:00-05:00"))).toBe("2026-12-16");
  });
});

describe("dailyLimitFromEnv", () => {
  it("reads REPLAYS_PER_DAY, defaulting to 20", () => {
    expect(DEFAULT_REPLAYS_PER_DAY).toBe(20);
    expect(dailyLimitFromEnv({})).toBe(20);
    expect(dailyLimitFromEnv({ REPLAYS_PER_DAY: "5" })).toBe(5);
    expect(dailyLimitFromEnv({ REPLAYS_PER_DAY: "0" })).toBe(0);
    expect(dailyLimitFromEnv({ REPLAYS_PER_DAY: "lots" })).toBe(20);
    expect(dailyLimitFromEnv({ REPLAYS_PER_DAY: "-3" })).toBe(20);
  });
});

describe("createMemoryStore", () => {
  it("caches replays by id", async () => {
    const store = createMemoryStore();
    expect(await store.get(replay.id)).toBeNull();
    await store.put(replay);
    expect(await store.get(replay.id)).toEqual(replay);
  });

  it("evicts the least recently used replay past its size", async () => {
    const store = createMemoryStore({ maxReplays: 2 });
    const a = { ...replay, id: "a" };
    const b = { ...replay, id: "b" };
    const c = { ...replay, id: "c" };
    await store.put(a);
    await store.put(b);
    await store.get("a");
    await store.put(c);
    expect(await store.get("b")).toBeNull();
    expect(await store.get("a")).not.toBeNull();
    expect(await store.get("c")).not.toBeNull();
  });

  it("hands out at most `limit` slots per UTC day, and resets the next day", async () => {
    const store = createMemoryStore();
    const results = await Promise.all(Array.from({ length: 25 }, () => store.reserveDailySlot(DAY1, 20)));
    expect(results.filter(Boolean)).toHaveLength(20);
    expect(await store.reserveDailySlot(DAY1, 20)).toBe(false);
    expect(await store.reserveDailySlot(DAY2, 20)).toBe(true);
  });

  it("reports today's used slots without taking one", async () => {
    const store = createMemoryStore();
    expect(await store.dailySlotsUsed(DAY1)).toBe(0);
    await store.reserveDailySlot(DAY1, 5);
    await store.reserveDailySlot(DAY1, 5);
    expect(await store.dailySlotsUsed(DAY1)).toBe(2);
    expect(await store.dailySlotsUsed(DAY1)).toBe(2);
    expect(await store.dailySlotsUsed(DAY2)).toBe(0);
  });

  it("gives a released slot back", async () => {
    const store = createMemoryStore();
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(true);
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(false);
    await store.releaseDailySlot(DAY1);
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(true);
  });

  it("doesn't forget the new day's slots when a slot from before midnight is given back", async () => {
    const store = createMemoryStore();
    expect(await store.reserveDailySlot(DAY1, 2)).toBe(true); // 23:59:59, then the call runs past midnight
    expect(await store.reserveDailySlot(DAY2, 2)).toBe(true);
    expect(await store.reserveDailySlot(DAY2, 2)).toBe(true);
    await store.releaseDailySlot(DAY1); // the 23:59:59 call failed without being billed
    expect(await store.reserveDailySlot(DAY2, 2)).toBe(false);
  });

  it("hands the planning lock to one holder at a time", async () => {
    const store = createMemoryStore();
    expect(await store.isPlanning("x")).toBe(false);
    expect(await store.lockPlanning("x")).toBe(true);
    expect(await store.lockPlanning("x")).toBe(false);
    expect(await store.lockPlanning("y")).toBe(true);
    expect(await store.isPlanning("x")).toBe(true);
    await store.unlockPlanning("x");
    expect(await store.isPlanning("x")).toBe(false);
    expect(await store.lockPlanning("x")).toBe(true);
  });
});

/** A fake Upstash REST endpoint backed by a Map, recording every command. */
function fakeUpstash(opts: { failWith?: number } = {}) {
  const data = new Map<string, string>();
  const commands: unknown[][] = [];
  const auth: string[] = [];

  const run = (cmd: unknown[]): { result?: unknown; error?: string } => {
    commands.push(cmd);
    const [name, key, value, ...options] = cmd as [string, string, string, ...unknown[]];
    switch (name) {
      case "GET":
        return { result: data.get(key) ?? null };
      case "SET":
        if (options.includes("NX") && data.has(key)) return { result: null };
        data.set(key, value);
        return { result: "OK" };
      case "DEL":
        return { result: data.delete(key) ? 1 : 0 };
      case "EXISTS":
        return { result: data.has(key) ? 1 : 0 };
      case "INCR":
      case "DECR": {
        const next = Number(data.get(key) ?? 0) + (name === "INCR" ? 1 : -1);
        data.set(key, String(next));
        return { result: next };
      }
      case "EXPIRE":
        return { result: 1 };
      default:
        return { error: `ERR unknown command '${name}'` };
    }
  };

  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    auth.push(new Headers(init?.headers).get("authorization") ?? "");
    if (opts.failWith) return new Response(JSON.stringify({ error: "WRONGPASS" }), { status: opts.failWith });
    const url = String(input);
    const body = JSON.parse(String(init?.body)) as unknown[];
    const result = url.endsWith("/pipeline") ? (body as unknown[][]).map(run) : run(body);
    return new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json" } });
  });

  return { fetch: fetch as unknown as typeof globalThis.fetch, data, commands, auth, calls: fetch };
}

describe("createUpstashStore", () => {
  const url = "https://example-redis.upstash.io/";
  const token = "test-token";

  it("stores replays under the replay id with a long TTL, and reads them back", async () => {
    const redis = fakeUpstash();
    const store = createUpstashStore({ url, token, fetch: redis.fetch });

    expect(await store.get(replay.id)).toBeNull();
    await store.put(replay);
    expect(await store.get(replay.id)).toEqual(replay);

    expect(redis.commands[1]).toEqual(["SET", replayKey(replay.id), JSON.stringify(replay), "EX", 90 * 24 * 60 * 60]);
    expect(replayKey(replay.id)).toBe(`fr:replay:v1:brewly/brewly-web#482@${replay.pr.headSha}`);
    expect(redis.auth.every((a) => a === "Bearer test-token")).toBe(true);
    expect(String(redis.calls.mock.calls[0]![0])).toBe("https://example-redis.upstash.io");
  });

  it("treats a cached value that no longer fits the schema as a miss", async () => {
    const redis = fakeUpstash();
    redis.data.set(replayKey("x"), JSON.stringify({ version: 0 }));
    redis.data.set(replayKey("y"), "not json");
    const store = createUpstashStore({ url, token, fetch: redis.fetch });
    expect(await store.get("x")).toBeNull();
    expect(await store.get("y")).toBeNull();
  });

  it("reserves with INCR + EXPIRE and undoes an increment over the limit", async () => {
    const redis = fakeUpstash();
    const store = createUpstashStore({ url, token, fetch: redis.fetch });

    expect(await store.reserveDailySlot(DAY1, 2)).toBe(true);
    expect(await store.reserveDailySlot(DAY1, 2)).toBe(true);
    expect(await store.reserveDailySlot(DAY1, 2)).toBe(false);
    expect(redis.data.get(counterKey(DAY1))).toBe("2");
    expect(counterKey(DAY1)).toBe("fr:replays-per-day:2026-12-15");
    expect(redis.commands.slice(0, 2)).toEqual([
      ["INCR", "fr:replays-per-day:2026-12-15"],
      ["EXPIRE", "fr:replays-per-day:2026-12-15", 172800],
    ]);
    expect(redis.commands.at(-1)).toEqual(["DECR", "fr:replays-per-day:2026-12-15"]);

    expect(await store.reserveDailySlot(DAY2, 2)).toBe(true);

    await store.releaseDailySlot(DAY1);
    expect(redis.data.get(counterKey(DAY1))).toBe("1");

    // One GET reads the day's count; nothing is reserved.
    const before = redis.commands.length;
    expect(await store.dailySlotsUsed(DAY1)).toBe(1);
    expect(redis.commands.slice(before)).toEqual([["GET", "fr:replays-per-day:2026-12-15"]]);
    expect(await store.dailySlotsUsed(new Date("2027-01-01T00:00:00Z"))).toBe(0);
  });

  it("takes the planning lock with SET NX EX across instances, and releases it with DEL", async () => {
    const redis = fakeUpstash();
    const one = createUpstashStore({ url, token, fetch: redis.fetch });
    const two = createUpstashStore({ url, token, fetch: redis.fetch });

    expect(await one.lockPlanning(replay.id)).toBe(true);
    expect(await two.lockPlanning(replay.id)).toBe(false);
    expect(await two.isPlanning(replay.id)).toBe(true);
    expect(redis.commands[0]).toEqual(["SET", lockKey(replay.id), "1", "NX", "EX", PLAN_LOCK_TTL_SECONDS]);
    expect(PLAN_LOCK_TTL_SECONDS).toBe(300);

    await one.unlockPlanning(replay.id);
    expect(redis.commands.at(-1)).toEqual(["DEL", lockKey(replay.id)]);
    expect(await two.isPlanning(replay.id)).toBe(false);
    expect(await two.lockPlanning(replay.id)).toBe(true);
  });

  it("throws StoreError without the token when Redis fails", async () => {
    const redis = fakeUpstash({ failWith: 401 });
    const store = createUpstashStore({ url, token, fetch: redis.fetch });
    const err = await store.get("x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StoreError);
    expect(String((err as Error).message)).not.toContain("test-token");
  });
});

describe("storeFromEnv", () => {
  it("uses Upstash when both URL and token are set, under either naming", () => {
    expect(storeFromEnv({ UPSTASH_REDIS_REST_URL: "https://u.io", UPSTASH_REDIS_REST_TOKEN: "t" }).kind).toBe(
      "upstash",
    );
    expect(storeFromEnv({ KV_REST_API_URL: "https://k.io", KV_REST_API_TOKEN: "t" }).kind).toBe("upstash");
    expect(upstashConfigFromEnv({ KV_REST_API_URL: " https://k.io ", KV_REST_API_TOKEN: "t" })).toEqual({
      url: "https://k.io",
      token: "t",
    });
  });

  it("falls back to memory without a complete pair", () => {
    expect(storeFromEnv({}).kind).toBe("memory");
    expect(storeFromEnv({ UPSTASH_REDIS_REST_URL: "https://u.io" }).kind).toBe("memory");
    expect(storeFromEnv({ UPSTASH_REDIS_REST_URL: "https://u.io", KV_REST_API_TOKEN: "t" }).kind).toBe("memory");
  });
});

describe("SingleFlight", () => {
  it("shares one run between concurrent calls with the same key", async () => {
    const flights = new SingleFlight<number>();
    let release!: (n: number) => void;
    const fn = vi.fn(() => new Promise<number>((resolve) => (release = resolve)));

    const a = flights.run("k", fn);
    const b = flights.run("k", fn);
    const other = flights.run("other", async () => 7);
    await Promise.resolve();
    release(42);

    expect(await a).toBe(42);
    expect(await b).toBe(42);
    expect(await other).toBe(7);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(flights.size).toBe(0);
  });

  it("runs again once the previous run settled, failed or not", async () => {
    const flights = new SingleFlight<number>();
    await expect(flights.run("k", async () => Promise.reject(new Error("nope")))).rejects.toThrow("nope");
    expect(await flights.run("k", async () => 1)).toBe(1);
  });
});
