// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlayerPage, { generateMetadata } from "@/app/r/[owner]/[repo]/[number]/page";
import demo from "@/fixtures/replay-demo.json";
import { BAD_RESPONSE_MESSAGE, NETWORK_ERROR_MESSAGE } from "@/lib/player/loadReplay";
import type { ReplayErrorCode } from "@/lib/replay/api";
import { PLANNING_LINE_MS, PLANNING_LINES } from "./LoadingScreen";
import { Player } from "./Player";

// loadReplay shares in-flight requests per PR URL, so every test uses its own PR number.
let nextNumber = 1000;
const freshRef = () => ({ owner: "acme", repo: "shop", number: nextNumber++ });

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Player: loading", () => {
  it("shows rotating planning copy while the replay is planned, never a blank page", () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const ref = freshRef();

    render(<Player prRef={ref} />);

    const line = () => screen.getByTestId("planning-line").textContent;
    const status = screen.getByRole("status");
    expect(status.textContent).toMatch(/planning your replay/i);
    expect(status.textContent).toContain(`acme/shop#${ref.number}`);
    expect(line()).toBe(PLANNING_LINES[0]);
    // The rotating line stays out of the live region, so screen readers aren't read a new line every 2s.
    expect(status.contains(screen.getByTestId("planning-line"))).toBe(false);

    act(() => vi.advanceTimersByTime(PLANNING_LINE_MS));
    expect(line()).toBe(PLANNING_LINES[1]);
    act(() => vi.advanceTimersByTime(PLANNING_LINE_MS));
    expect(line()).toBe(PLANNING_LINES[2]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe("/api/replays");
    expect(JSON.parse(String(init.body))).toEqual({ url: `https://github.com/acme/shop/pull/${ref.number}` });
  });

  it("plays the replay once the API answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { replay: demo, cached: false })));
    render(<Player prRef={freshRef()} />);

    expect(await screen.findByTestId("chapter-card")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(demo.pr.title);
  });
});

describe("Player: API errors", () => {
  it.each<[ReplayErrorCode, number, string, RegExp]>([
    ["too_large", 413, "This PR changes 9,812 lines. Replays top out at about 6,000. Try a smaller PR.", /too big/i],
    ["daily_limit", 429, "That's all 20 new replays for today. Cached replays still work.", /wrap for today/i],
    ["refused", 422, "Claude declined to plan this PR. Try a different one.", /passed on this one/i],
    ["not_found", 404, "PR not found or not public. Check the link.", /not found/i],
  ])("shows the friendly %s message with a way home", async (code, status, message, title) => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(status, { error: { code, message } })));
    render(<Player prRef={freshRef()} />);

    const card = await screen.findByTestId("error-card");
    expect(card.getAttribute("data-code")).toBe(code);
    expect(screen.getByTestId("error-message").textContent).toBe(message);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(title);
    expect(screen.getByRole("link", { name: "Try another PR" }).getAttribute("href")).toBe("/");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows a generic friendly message for a network failure, and can retry", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse(200, { replay: demo, cached: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Player prRef={freshRef()} />);

    expect((await screen.findByTestId("error-message")).textContent).toBe(NETWORK_ERROR_MESSAGE);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Lost the signal");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("chapter-card")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("doesn't blame the connection when the server answers with non-JSON, and offers a retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<h1>504 Gateway Timeout</h1>", { status: 504 })));
    render(<Player prRef={freshRef()} />);

    const card = await screen.findByTestId("error-card");
    expect(card.getAttribute("data-code")).toBe("bad_response");
    expect(screen.getByTestId("error-message").textContent).toBe(BAD_RESPONSE_MESSAGE);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("The projector jammed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("/r/[owner]/[repo]/[number] page", () => {
  it("plays the demo fixture with ?fixture=demo, without calling the API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const page = await PlayerPage({
      params: Promise.resolve({ owner: "EUFrancoPerez", repo: "funny-review-demo", number: "1" }),
      searchParams: Promise.resolve({ fixture: "demo" }),
    });
    render(page);

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(demo.pr.title);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("titles the tab after the fixture's PR with ?fixture=demo, and after the address otherwise", async () => {
    const meta = (owner: string, repo: string, number: string, query: Record<string, string>) =>
      generateMetadata({ params: Promise.resolve({ owner, repo, number }), searchParams: Promise.resolve(query) });

    expect((await meta("EUFrancoPerez", "funny-review-demo", "1", { fixture: "demo" })).title).toBe(
      "brewly/brewly-web#482 · Funny Review",
    );
    expect((await meta("acme", "shop", "12", {})).title).toBe("acme/shop#12 · Funny Review");
  });

  it("asks search engines not to index an address that isn't a PR, and only that", async () => {
    const meta = (owner: string, repo: string, number: string, query: Record<string, string> = {}) =>
      generateMetadata({ params: Promise.resolve({ owner, repo, number }), searchParams: Promise.resolve(query) });

    const bad = await meta("a", "b", "notanumber");
    expect(bad.robots).toEqual({ index: false });
    expect(bad.title).toBe("a/b#notanumber · Funny Review");
    expect((await meta("x%2Fy%2Fpull%2F5", "files", "1")).robots).toEqual({ index: false });
    expect((await meta("acme", "shop", "12")).robots).toBeUndefined();
    expect((await meta("EUFrancoPerez", "funny-review-demo", "1")).robots).toBeUndefined();
    expect((await meta("a", "b", "notanumber", { fixture: "demo" })).robots).toBeUndefined();
  });

  it("plays a well-formed address", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const ref = freshRef();
    const page = await PlayerPage({
      params: Promise.resolve({ owner: ref.owner, repo: ref.repo, number: String(ref.number) }),
      searchParams: Promise.resolve({}),
    });
    render(page);
    expect(screen.getByRole("status").textContent).toContain(`acme/shop#${ref.number}`);
  });

  it.each([
    ["a non-numeric PR number", { owner: "acme", repo: "shop", number: "abc" }],
    ["an encoded path hiding another PR", { owner: "x%2Fy%2Fpull%2F5", repo: "files", number: "1" }],
    ["an encoded backslash", { owner: "x%5Cy", repo: "pull", number: "5" }],
    ["an encoded query in the number", { owner: "acme", repo: "shop", number: "5%3Fx%3D1" }],
    ["an encoded hash in the number", { owner: "acme", repo: "shop", number: "5%23files" }],
  ])("shows a friendly error for %s, without calling the API", async (_, params) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const page = await PlayerPage({ params: Promise.resolve(params), searchParams: Promise.resolve({}) });
    render(page);
    expect(screen.getByTestId("error-card").getAttribute("data-code")).toBe("invalid_url");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
