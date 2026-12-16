import { describe, expect, it, vi } from "vitest";
import { REVIEW_COPY } from "./api";
import { fetchReviewStatus, submitReview } from "./client";

const PR = { owner: "brewly", repo: "brewly-web", number: 482, headSha: "9f3c2a71e4b85d06c1a7f29e3b4d58a6c0e1f7b2" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const asFetch = (impl: (...args: Parameters<typeof fetch>) => Promise<Response>) => vi.fn(impl) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("fetchReviewStatus", () => {
  it("asks the route about this PR and returns its answer", async () => {
    const fetchImpl = asFetch(async () => json({ canPost: false, mode: "off", reason: REVIEW_COPY.off }));
    expect(await fetchReviewStatus(PR, fetchImpl)).toEqual({ canPost: false, mode: "off", reason: REVIEW_COPY.off });
    expect(fetchImpl.mock.calls[0]![0]).toBe("/api/reviews?owner=brewly&repo=brewly-web&number=482&headSha=9f3c2a71e4b85d06c1a7f29e3b4d58a6c0e1f7b2");
  });

  it("falls back to 'unavailable' on a network error, an error status or the wrong shape", async () => {
    const unavailable = { canPost: false, mode: "unavailable", reason: REVIEW_COPY.unavailable };
    expect(await fetchReviewStatus(PR, asFetch(async () => Promise.reject(new TypeError("offline"))))).toEqual(unavailable);
    expect(await fetchReviewStatus(PR, asFetch(async () => new Response("<html>", { status: 502 })))).toEqual(unavailable);
    expect(await fetchReviewStatus(PR, asFetch(async () => json({ canPost: "yes" })))).toEqual(unavailable);
  });
});

describe("submitReview", () => {
  it("sends only statuses and reasons, and returns the review link", async () => {
    const fetchImpl = asFetch(async () => json({ url: "https://github.com/brewly/brewly-web/pull/482#pullrequestreview-1", event: "REQUEST_CHANGES" }));
    const result = await submitReview(PR, { c1: { status: "approved" }, c4: { status: "rejected", reason: "double charge" } }, fetchImpl);
    expect(result).toEqual({ ok: true, review: { url: "https://github.com/brewly/brewly-web/pull/482#pullrequestreview-1", event: "REQUEST_CHANGES" } });

    const [url, init] = fetchImpl.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("/api/reviews");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      ...PR,
      verdicts: { c1: { status: "approved" }, c4: { status: "rejected", reason: "double charge" } },
    });
  });

  it("passes the server's friendly error through", async () => {
    const fetchImpl = asFetch(async () => json({ error: { code: "head_changed", message: REVIEW_COPY.headChanged } }, 409));
    expect(await submitReview(PR, {}, fetchImpl)).toEqual({ ok: false, code: "head_changed", message: REVIEW_COPY.headChanged });
  });

  it("never throws: network errors and unreadable answers become friendly errors", async () => {
    expect(await submitReview(PR, {}, asFetch(async () => Promise.reject(new TypeError("offline"))))).toEqual({
      ok: false,
      code: "network",
      message: REVIEW_COPY.network,
    });
    const gateway = await submitReview(PR, {}, asFetch(async () => new Response("Bad gateway", { status: 504 })));
    expect(gateway).toMatchObject({ ok: false, code: "bad_response", message: REVIEW_COPY.githubFailed });
    const odd = await submitReview(PR, {}, asFetch(async () => json({ hello: "world" })));
    expect(odd).toMatchObject({ ok: false, code: "bad_response" });
    if (!odd.ok) expect(odd.message).toMatch(/Check the PR on GitHub/);
  });
});
