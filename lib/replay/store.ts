import "server-only";

import { ReplaySchema, type Replay } from "./schema";

/*
 * Replay cache + daily planning counter, behind one interface.
 *
 * - Upstash Redis (REST API over fetch, no extra dependency) when UPSTASH_REDIS_REST_URL and
 *   UPSTASH_REDIS_REST_TOKEN are set, or Vercel's KV_REST_API_URL and KV_REST_API_TOKEN.
 * - Otherwise in memory, per server instance (local dev, or a deploy without Redis).
 *
 * The cache key is replayId(pr) = owner/repo#n@headSha. The counter key is the UTC date. A
 * planning lock per replay id keeps two server instances from planning the same replay at once.
 */

/** Default number of new (Claude-planned) replays per UTC day. Override with REPLAYS_PER_DAY. */
export const DEFAULT_REPLAYS_PER_DAY = 20;
/** Cached replays live this long in Redis (a head SHA's plan never changes; this only bounds storage). */
export const REPLAY_TTL_SECONDS = 90 * 24 * 60 * 60;
/** A day's counter outlives its day, so a late request near midnight still sees it. */
const COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;
/**
 * A planning lock expires on its own after this long, so a crashed instance can't hold it for
 * good. It matches the route's maxDuration (300 s): a live holder is stopped before it expires.
 */
export const PLAN_LOCK_TTL_SECONDS = 300;
/** In-memory cache size; replays can be a few MB with big filler hunks. */
const MEMORY_MAX_REPLAYS = 100;
const REDIS_TIMEOUT_MS = 10_000;

/** Environment variables; `process.env` by default. */
type Env = Readonly<Record<string, string | undefined>>;

export interface ReplayStore {
  readonly kind: "memory" | "upstash";
  /** The cached replay, or null (missing, or no longer valid for the current schema). */
  get(id: string): Promise<Replay | null>;
  put(replay: Replay): Promise<void>;
  /**
   * Atomically takes one of the planning slots of `now`'s UTC day. False when `limit` slots are
   * already taken. Call it right before the Claude call, only on a cache miss.
   */
  reserveDailySlot(now: Date, limit: number): Promise<boolean>;
  /**
   * Gives back a slot taken with reserveDailySlot. `now` is the reservation's time, so a slot
   * taken before UTC midnight goes back to that day, never to the next one.
   */
  releaseDailySlot(now: Date): Promise<void>;
  /** Planning slots taken so far on `now`'s UTC day (one read, nothing reserved). */
  dailySlotsUsed(now: Date): Promise<number>;
  /**
   * Takes the planning lock for a replay id, across instances. False when another request holds
   * it. Expires by itself after PLAN_LOCK_TTL_SECONDS.
   */
  lockPlanning(id: string): Promise<boolean>;
  /** Releases a lock taken with lockPlanning. */
  unlockPlanning(id: string): Promise<void>;
  /** True while some request holds the planning lock for this id. */
  isPlanning(id: string): Promise<boolean>;
  /**
   * Atomically takes one of the review posts (POST /api/reviews) of `now`'s UTC day. False when
   * `limit` are already taken. Separate from the replay planning slots.
   */
  reserveReviewPost(now: Date, limit: number): Promise<boolean>;
  /** Gives back a review post taken with reserveReviewPost (GitHub refused the review). */
  releaseReviewPost(now: Date): Promise<void>;
  /** Review posts taken so far on `now`'s UTC day. */
  reviewPostsUsed(now: Date): Promise<number>;
}

/** `YYYY-MM-DD` of the UTC day. The counter resets at UTC midnight. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** REPLAYS_PER_DAY as a whole number ≥ 0 (0 turns new replays off), else the default. */
export function dailyLimitFromEnv(env: Env = process.env): number {
  const raw = env.REPLAYS_PER_DAY?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_REPLAYS_PER_DAY;
  return Number(raw);
}

/* ----------------------------------------------------------------------------
 * In memory
 * ------------------------------------------------------------------------- */

export function createMemoryStore(options: { maxReplays?: number } = {}): ReplayStore {
  const maxReplays = options.maxReplays ?? MEMORY_MAX_REPLAYS;
  const replays = new Map<string, Replay>();
  const counter = { day: "", used: 0 };
  const locks = new Set<string>();
  const reviewPosts = { day: "", used: 0 };
  const reviewPostsToday = (now: Date) => {
    const day = utcDay(now);
    if (reviewPosts.day !== day) Object.assign(reviewPosts, { day, used: 0 });
    return reviewPosts;
  };

  const today = (now: Date) => {
    const day = utcDay(now);
    if (counter.day !== day) Object.assign(counter, { day, used: 0 });
    return counter;
  };

  return {
    kind: "memory",
    async get(id) {
      const replay = replays.get(id);
      if (!replay) return null;
      // Least recently used goes first: re-insert on read.
      replays.delete(id);
      replays.set(id, replay);
      return replay;
    },
    async put(replay) {
      replays.delete(replay.id);
      replays.set(replay.id, replay);
      while (replays.size > maxReplays) replays.delete(replays.keys().next().value!);
    },
    // No await between the check and the increment, so this is atomic within the instance.
    async reserveDailySlot(now, limit) {
      const c = today(now);
      if (c.used >= limit) return false;
      c.used++;
      return true;
    },
    async releaseDailySlot(now) {
      // A slot from a day that is already over has nothing left to give back to. Going through
      // today() here would reset the new day's count to zero.
      if (counter.day !== utcDay(now)) return;
      counter.used = Math.max(0, counter.used - 1);
    },
    async dailySlotsUsed(now) {
      return counter.day === utcDay(now) ? counter.used : 0;
    },
    async lockPlanning(id) {
      if (locks.has(id)) return false;
      locks.add(id);
      return true;
    },
    async unlockPlanning(id) {
      locks.delete(id);
    },
    async isPlanning(id) {
      return locks.has(id);
    },
    async reserveReviewPost(now, limit) {
      const c = reviewPostsToday(now);
      if (c.used >= limit) return false;
      c.used++;
      return true;
    },
    async releaseReviewPost(now) {
      if (reviewPosts.day !== utcDay(now)) return;
      reviewPosts.used = Math.max(0, reviewPosts.used - 1);
    },
    async reviewPostsUsed(now) {
      return reviewPosts.day === utcDay(now) ? reviewPosts.used : 0;
    },
  };
}

/* ----------------------------------------------------------------------------
 * Upstash Redis (REST)
 * ------------------------------------------------------------------------- */

/** A Redis failure. The message never contains the token. */
export class StoreError extends Error {
  constructor(message: string, options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = "StoreError";
  }
}

type RedisValue = string | number | null;
type RedisReply = { result?: unknown; error?: string };

export interface UpstashOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
}

export const replayKey = (id: string) => `fr:replay:v1:${id}`;
export const counterKey = (now: Date) => `fr:replays-per-day:${utcDay(now)}`;
export const lockKey = (id: string) => `fr:planning:${id}`;
export const reviewPostsKey = (now: Date) => `fr:review-posts-per-day:${utcDay(now)}`;

/** A counter as Redis returns it from GET (a string, or null when unset), as a count ≥ 0. */
function counterValue(raw: unknown): number {
  const used = typeof raw === "number" ? raw : Number(raw ?? 0);
  return Number.isFinite(used) ? Math.max(0, used) : 0;
}

export function createUpstashStore(options: UpstashOptions): ReplayStore {
  const base = options.url.replace(/\/+$/, "");
  const fetchImpl = options.fetch ?? fetch;

  async function post(path: string, body: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
      });
    } catch (err) {
      throw new StoreError("Redis request failed", { cause: err });
    }
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const error = (json as RedisReply | null)?.error;
      throw new StoreError(`Redis answered ${res.status}${error ? `: ${error}` : ""}`);
    }
    return json;
  }

  async function command(...args: RedisValue[]): Promise<unknown> {
    const reply = (await post("", args)) as RedisReply | null;
    if (!reply || reply.error) throw new StoreError(`Redis ${args[0]} failed${reply?.error ? `: ${reply.error}` : ""}`);
    return reply.result;
  }

  async function pipeline(...commands: RedisValue[][]): Promise<unknown[]> {
    const replies = (await post("/pipeline", commands)) as RedisReply[] | null;
    if (!Array.isArray(replies) || replies.length !== commands.length) throw new StoreError("Redis pipeline failed");
    return replies.map((reply, i) => {
      if (reply.error) throw new StoreError(`Redis ${commands[i]![0]} failed: ${reply.error}`);
      return reply.result;
    });
  }

  return {
    kind: "upstash",
    async get(id) {
      const raw = await command("GET", replayKey(id));
      if (typeof raw !== "string") return null;
      try {
        const parsed = ReplaySchema.safeParse(JSON.parse(raw));
        // A replay cached under an older schema is a miss, and gets planned again.
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    async put(replay) {
      await command("SET", replayKey(replay.id), JSON.stringify(replay), "EX", REPLAY_TTL_SECONDS);
    },
    // INCR is atomic across instances. Going over the limit undoes its own increment, so at most
    // `limit` reservations succeed per day however many requests race.
    async reserveDailySlot(now, limit) {
      const key = counterKey(now);
      const [used] = await pipeline(["INCR", key], ["EXPIRE", key, COUNTER_TTL_SECONDS]);
      if (typeof used === "number" && used <= limit) return true;
      await command("DECR", key);
      return false;
    },
    async releaseDailySlot(now) {
      await command("DECR", counterKey(now));
    },
    async dailySlotsUsed(now) {
      return counterValue(await command("GET", counterKey(now)));
    },
    // SET NX is atomic across instances: one request wins, the others see null.
    async lockPlanning(id) {
      return (await command("SET", lockKey(id), "1", "NX", "EX", PLAN_LOCK_TTL_SECONDS)) === "OK";
    },
    async unlockPlanning(id) {
      await command("DEL", lockKey(id));
    },
    async isPlanning(id) {
      return (await command("EXISTS", lockKey(id))) === 1;
    },
    // Same INCR-then-undo pattern as reserveDailySlot, on its own key.
    async reserveReviewPost(now, limit) {
      const key = reviewPostsKey(now);
      const [used] = await pipeline(["INCR", key], ["EXPIRE", key, COUNTER_TTL_SECONDS]);
      if (typeof used === "number" && used <= limit) return true;
      await command("DECR", key);
      return false;
    },
    async releaseReviewPost(now) {
      await command("DECR", reviewPostsKey(now));
    },
    async reviewPostsUsed(now) {
      return counterValue(await command("GET", reviewPostsKey(now)));
    },
  };
}

/* ----------------------------------------------------------------------------
 * Choosing a store
 * ------------------------------------------------------------------------- */

/** Upstash credentials from either naming (Upstash's own, or Vercel KV's), as a pair. */
export function upstashConfigFromEnv(env: Env = process.env): { url: string; token: string } | null {
  const pairs = [
    [env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN],
    [env.KV_REST_API_URL, env.KV_REST_API_TOKEN],
  ];
  for (const [url, token] of pairs) {
    if (url?.trim() && token?.trim()) return { url: url.trim(), token: token.trim() };
  }
  return null;
}

export function storeFromEnv(env: Env = process.env): ReplayStore {
  const config = upstashConfigFromEnv(env);
  return config ? createUpstashStore(config) : createMemoryStore();
}

let shared: ReplayStore | undefined;

/** The process-wide store, chosen from the environment on first use. */
export function getReplayStore(): ReplayStore {
  shared ??= storeFromEnv();
  return shared;
}

/* ----------------------------------------------------------------------------
 * Single flight
 * ------------------------------------------------------------------------- */

/**
 * Concurrent calls with the same key share one promise, so two requests for the same replay id
 * make one Claude call. Per instance only; the entry is gone once the promise settles.
 */
export class SingleFlight<T> {
  private readonly inflight = new Map<string, Promise<T>>();

  run(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const flight = Promise.resolve()
      .then(fn)
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, flight);
    return flight;
  }

  get size(): number {
    return this.inflight.size;
  }
}
