// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Home from "@/app/page";
import { EXAMPLE_REPLAY_PATH } from "@/lib/player/paths";
import { playerPath } from "@/lib/replay/api";
import { DEMO_EXAMPLE } from "@/lib/replay/examples";
import { findPreloaded } from "@/lib/replay/preloaded";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }) }));

beforeEach(() => push.mockReset());
afterEach(cleanup);

function submit(value: string) {
  fireEvent.change(screen.getByLabelText("GitHub pull request URL"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: /replay it/i }));
}

describe("Home", () => {
  it("shows the hero, the PR URL input and an example link", () => {
    render(<Home />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Don’t read the PR.Replay it.");
    expect(screen.getByLabelText("GitHub pull request URL")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See an example" }).getAttribute("href")).toBe(EXAMPLE_REPLAY_PATH);
  });

  it("points the example at the demo PR's preloaded replay, which plays without the API", () => {
    expect(EXAMPLE_REPLAY_PATH).toBe(playerPath(DEMO_EXAMPLE));
    expect(findPreloaded(DEMO_EXAMPLE)).toBeDefined();
  });

  it("shows an inline error for an invalid URL and does not navigate", () => {
    render(<Home />);
    submit("https://gitlab.com/owner/repo/-/merge_requests/1");

    expect(screen.getByRole("alert").textContent).toMatch(/only github\.com pull requests/i);
    expect(screen.getByLabelText("GitHub pull request URL").getAttribute("aria-invalid")).toBe("true");
    expect(push).not.toHaveBeenCalled();
  });

  it("shows an inline error for an empty submit and clears it on typing", () => {
    render(<Home />);
    submit("");
    expect(screen.getByRole("alert").textContent).toMatch(/paste a github pull request link/i);

    fireEvent.change(screen.getByLabelText("GitHub pull request URL"), { target: { value: "h" } });
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(push).not.toHaveBeenCalled();
  });

  it("navigates to the player for a valid URL", () => {
    render(<Home />);
    submit("  https://github.com/vercel/next.js/pull/123/files  ");
    expect(push).toHaveBeenCalledWith("/r/vercel/next.js/123");
  });
});
