// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlayerPage from "@/app/r/[owner]/[repo]/[number]/page";
import { DEMO_MODE_MESSAGE, playerPath } from "@/lib/replay/api";
import { EXAMPLES } from "@/lib/replay/examples";
import { Player } from "./Player";

/*
 * Preloaded examples play straight from the server page, with no request at all: fetch is a mock
 * that must stay uncalled (GitHub's and Anthropic's clients would go through it too).
 */

async function renderPage(owner: string, repo: string, number: string) {
  render(await PlayerPage({ params: Promise.resolve({ owner, repo, number }), searchParams: Promise.resolve({}) }));
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/r/{owner}/{repo}/{n} for a preloaded example", () => {
  it.each(EXAMPLES.map((e) => [`${e.owner}/${e.repo}#${e.number}`, e] as const))(
    "plays %s immediately, with no fetch",
    async (_, example) => {
      const fetchMock = vi.fn(async () => {
        throw new Error("no network in this test");
      });
      vi.stubGlobal("fetch", fetchMock);

      await renderPage(example.owner, example.repo, String(example.number));

      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(example.title);
      expect(screen.getByTestId("chapter-card")).toBeTruthy();
      expect(screen.queryByTestId("planning-line")).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("matches the address whatever the case of owner and repo", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await renderPage("eufrancoperez", "Funny-Review-Demo", "1");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(EXAMPLES[0]!.title);
    expect(screen.getByText("EUFrancoPerez/funny-review-demo#1")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the demo PR's double-charge plot twist on chapter 4", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await renderPage("EUFrancoPerez", "funny-review-demo", "1");

    const rail = screen.getAllByTestId("rail-chapter");
    fireEvent.click(within(rail[3]!).getByRole("button"));

    const card = screen.getByTestId("chapter-card");
    expect(card.getAttribute("data-chapter-id")).toBe("c4");
    expect(within(card).getByTestId("plot-twist").textContent).toMatch(/idempotency key/i);
  });

  it("still asks the API for a PR that isn't preloaded", async () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    await renderPage("EUFrancoPerez", "funny-review-demo", "4242");
    expect(screen.getByTestId("planning-line")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("Player: demo_mode", () => {
  it("explains demo mode and links to the 3 examples", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: "demo_mode", message: DEMO_MODE_MESSAGE } }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    render(<Player prRef={{ owner: "acme", repo: "shop", number: 9_101 }} />);

    const card = await screen.findByTestId("error-card");
    expect(card.getAttribute("data-code")).toBe("demo_mode");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/demo mode/i);
    expect(screen.getByTestId("error-message").textContent).toBe(DEMO_MODE_MESSAGE);

    const links = within(screen.getByTestId("demo-mode-examples")).getAllByRole("link");
    const examples = links.filter((a) => a.getAttribute("href")?.startsWith("/r/"));
    expect(examples.map((a) => a.getAttribute("href"))).toEqual(EXAMPLES.map((e) => playerPath(e)));
    expect(examples.map((a) => a.textContent)).toEqual(EXAMPLES.map((e) => expect.stringContaining(e.title)));
    expect(screen.getByRole("link", { name: "Run it locally" }).getAttribute("href")).toMatch(/^https:\/\/github\.com\//);
    expect(screen.getByRole("link", { name: "Back home" }).getAttribute("href")).toBe("/");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
