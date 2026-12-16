import { afterEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { BAD_RESPONSE_MESSAGE, loadReplay, NETWORK_ERROR_MESSAGE, REPLAYS_ENDPOINT, requestReplay } from "./loadReplay";

const URL = "https://github.com/brewly/brewly-web/pull/482";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requestReplay", () => {
  it("POSTs the PR URL and returns the validated replay", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { replay: demo, cached: true }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestReplay(URL);

    expect(result.ok && result.replay.id).toBe(demo.id);
    expect(result.ok && result.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(REPLAYS_ENDPOINT, expect.objectContaining({ method: "POST" }));
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body))).toEqual({ url: URL });
  });

  it("passes the API's friendly error through", async () => {
    const error = { code: "daily_limit", message: "That's all the new replays for today. Come back tomorrow." };
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(429, { error })));

    expect(await requestReplay(URL)).toEqual({ ok: false, error });
  });

  it("blames the connection only when the request never got an answer", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    expect(await requestReplay(URL)).toEqual({ ok: false, error: { code: "network", message: NETWORK_ERROR_MESSAGE } });
  });

  it.each([
    ["a gateway timeout's HTML", 504, async () => new Response("<html>Gateway Timeout</html>", { status: 504 })],
    ["a Next 404 page", 404, async () => new Response("<!DOCTYPE html><h1>404</h1>", { status: 404 })],
    ["an error body of the wrong shape", 500, async () => jsonResponse(500, { oops: true })],
    ["a 200 that isn't JSON", 200, async () => new Response("ok", { status: 200 })],
    ["a 200 that isn't a valid replay", 200, async () => jsonResponse(200, { replay: { id: "x" }, cached: false })],
  ])("reports %s as a bad response, not a connection problem", async (_, status, impl) => {
    vi.stubGlobal("fetch", vi.fn(impl));
    expect(await requestReplay(URL)).toEqual({
      ok: false,
      error: { code: "bad_response", message: BAD_RESPONSE_MESSAGE, status },
    });
  });
});

describe("loadReplay", () => {
  it("shares one request between concurrent callers, then lets a retry through", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { replay: demo, cached: false }));
    vi.stubGlobal("fetch", fetchMock);

    const [a, b] = await Promise.all([loadReplay(URL), loadReplay(URL)]);
    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await loadReplay(URL);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
