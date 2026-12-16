import { describe, expect, it, vi } from "vitest";
import { counterKey, createMemoryStore, createUpstashStore, reviewPostsKey } from "./store";

const DAY1 = new Date("2026-12-15T23:59:59.000Z");
const DAY2 = new Date("2026-12-16T00:00:01.000Z");

/** A tiny Upstash REST fake: INCR / DECR / EXPIRE / GET over a Map. */
function fakeUpstash() {
  const data = new Map<string, string>();
  const run = (cmd: unknown[]) => {
    const [name, key] = cmd as [string, string];
    if (name === "GET") return { result: data.get(key) ?? null };
    if (name === "EXPIRE") return { result: 1 };
    if (name === "INCR" || name === "DECR") {
      const next = Number(data.get(key) ?? 0) + (name === "INCR" ? 1 : -1);
      data.set(key, String(next));
      return { result: next };
    }
    return { error: `ERR unknown command '${name}'` };
  };
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as unknown[];
    const result = String(input).endsWith("/pipeline") ? (body as unknown[][]).map(run) : run(body);
    return new Response(JSON.stringify(result), { status: 200 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, data };
}

describe("review post counter", () => {
  it("memory: takes up to the limit per UTC day, gives posts back, and starts over at midnight", async () => {
    const store = createMemoryStore();
    expect(await store.reviewPostsUsed(DAY1)).toBe(0);
    expect(await store.reserveReviewPost(DAY1, 2)).toBe(true);
    expect(await store.reserveReviewPost(DAY1, 2)).toBe(true);
    expect(await store.reserveReviewPost(DAY1, 2)).toBe(false);
    expect(await store.reviewPostsUsed(DAY1)).toBe(2);

    await store.releaseReviewPost(DAY1);
    expect(await store.reviewPostsUsed(DAY1)).toBe(1);

    expect(await store.reviewPostsUsed(DAY2)).toBe(0);
    expect(await store.reserveReviewPost(DAY2, 2)).toBe(true);
    // A post from a day that is over has nothing to give back to.
    await store.releaseReviewPost(DAY1);
    expect(await store.reviewPostsUsed(DAY2)).toBe(1);
  });

  it("memory: is separate from the replay planning slots", async () => {
    const store = createMemoryStore();
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(true);
    expect(await store.reserveReviewPost(DAY1, 1)).toBe(true);
    expect(await store.reserveDailySlot(DAY1, 1)).toBe(false);
    expect(await store.reserveReviewPost(DAY1, 1)).toBe(false);
  });

  it("upstash: counts on its own per-day key and undoes an increment over the limit", async () => {
    const redis = fakeUpstash();
    const store = createUpstashStore({ url: "https://example-redis.upstash.io", token: "t", fetch: redis.fetch });
    expect(reviewPostsKey(DAY1)).toBe("fr:review-posts-per-day:2026-12-15");
    expect(reviewPostsKey(DAY1)).not.toBe(counterKey(DAY1));

    expect(await store.reviewPostsUsed(DAY1)).toBe(0);
    expect(await store.reserveReviewPost(DAY1, 1)).toBe(true);
    expect(await store.reserveReviewPost(DAY1, 1)).toBe(false);
    expect(redis.data.get(reviewPostsKey(DAY1))).toBe("1");
    expect(await store.reviewPostsUsed(DAY1)).toBe(1);

    await store.releaseReviewPost(DAY1);
    expect(await store.reviewPostsUsed(DAY1)).toBe(0);
    expect(redis.data.has(counterKey(DAY1))).toBe(false);
  });
});
