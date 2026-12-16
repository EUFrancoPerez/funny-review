// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Home from "@/app/page";
import { playerPath } from "@/lib/replay/api";
import { PRELOADED } from "@/lib/replay/preloaded";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));

afterEach(cleanup);

const cards = () => screen.getAllByTestId("example-card");

describe("Home: example replays", () => {
  it("shows the 3 preloaded replays as cards with title, owner/repo#n, +adds −dels, chapters and minutes", () => {
    render(<Home />);
    expect(cards()).toHaveLength(3);

    cards().forEach((card, i) => {
      const { replay, kicker } = PRELOADED[i]!;
      const { pr } = replay;
      const view = within(card);
      expect(view.getByTestId("example-title").textContent).toBe(pr.title);
      expect(card.textContent).toContain(`${pr.owner}/${pr.repo}#${pr.number}`);
      expect(card.textContent).toContain(`+${pr.additions.toLocaleString("en-US")}`);
      expect(card.textContent).toContain(`−${pr.deletions.toLocaleString("en-US")}`);
      expect(view.getByTestId("example-chapters").textContent).toBe(`${replay.chapters.length} chapters`);
      expect(card.textContent).toMatch(/~\d+ min/);
      expect(card.textContent).toContain(kicker);
      // One intent tile per chapter.
      expect(view.getAllByRole("img", { name: /^Chapter \d+:/ })).toHaveLength(replay.chapters.length);
    });
  });

  it("puts the demo PR first, with its plot-twist badge", () => {
    render(<Home />);
    const demo = cards()[0]!;
    expect(demo.getAttribute("href")).toBe("/r/EUFrancoPerez/funny-review-demo/1");
    expect(within(demo).getByTestId("plot-twist-badge").textContent).toMatch(/plot twist/i);
    expect(within(demo).getByRole("img", { name: "Chapter 4: Logic, plot twist" })).toBeTruthy();
  });

  it("shows the plot-twist badge only on replays that have one", () => {
    render(<Home />);
    cards().forEach((card, i) => {
      const twists = PRELOADED[i]!.replay.chapters.filter((c) => c.risk.plotTwist).length;
      expect(within(card).queryAllByTestId("plot-twist-badge")).toHaveLength(twists > 0 ? 1 : 0);
    });
  });

  it("opens the player for that PR when a card is clicked", () => {
    render(<Home />);
    cards().forEach((card, i) => {
      const { pr } = PRELOADED[i]!.replay;
      let followed: string | null = null;
      const spy = (e: MouseEvent) => {
        followed = (e.target as Element).closest("a")?.getAttribute("href") ?? null;
        e.preventDefault(); // jsdom can't navigate; the link it would follow is what matters.
      };
      document.addEventListener("click", spy);
      fireEvent.click(within(card).getByTestId("example-title"));
      document.removeEventListener("click", spy);
      expect(followed).toBe(playerPath(pr));
    });
  });
});
