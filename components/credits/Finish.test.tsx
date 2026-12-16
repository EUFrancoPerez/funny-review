// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplayView } from "@/components/player/ReplayView";
import { replayClockKey } from "@/lib/credits/clock";
import { verdictsStorageKey } from "@/lib/player/verdicts";
import { REVIEW_COPY } from "@/lib/review/api";
import { ReplaySchema } from "@/lib/replay/schema";

const replay = ReplaySchema.parse(demo);

const currentChapterId = () => screen.getByTestId("chapter-card").getAttribute("data-chapter-id");
const credits = () => screen.queryByTestId("credits");
const finishButton = () => screen.getByRole("button", { name: "Finish" });

function goToLastChapter() {
  for (let i = 0; i < replay.chapters.length - 1; i++) fireEvent.click(screen.getByRole("button", { name: "Next" }));
}

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ canPost: false, mode: "off", reason: REVIEW_COPY.off }), { status: 200 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Finish → Credits → Back", () => {
  it("turns Next into Finish on the last chapter, which rolls the credits", () => {
    render(<ReplayView replay={replay} />);
    expect(screen.queryByRole("button", { name: "Finish" })).toBeNull();
    goToLastChapter();
    expect(currentChapterId()).toBe("c6");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();

    fireEvent.click(finishButton());
    expect(credits()).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Credits" })).toBeTruthy();
    expect(screen.queryByTestId("chapter-card")).toBeNull();
  });

  it("has a small Finish link available from any chapter", () => {
    render(<ReplayView replay={replay} />);
    expect(currentChapterId()).toBe("c1");
    fireEvent.click(screen.getByRole("button", { name: "Finish and roll the credits" }));
    expect(credits()).toBeTruthy();
  });

  it("comes back to the same chapter with every verdict intact", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "✅ Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    fireEvent.change(screen.getByLabelText(/why reject this chapter/i), { target: { value: "math is off" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject chapter" }));

    fireEvent.click(screen.getByRole("button", { name: "Finish and roll the credits" }));
    expect(screen.getByTestId("count-approved").textContent).toBe("1");
    expect(screen.getByTestId("count-rejected").textContent).toBe("1");
    expect(screen.getByTestId("rejected-reason").textContent).toBe("“math is off”");

    fireEvent.click(screen.getByRole("button", { name: "Back to the replay" }));
    expect(credits()).toBeNull();
    expect(currentChapterId()).toBe("c2");
    expect(screen.getByTestId("reject-reason").textContent).toBe("math is off");
    expect(JSON.parse(sessionStorage.getItem(verdictsStorageKey(replay.id))!)).toEqual({
      c1: { status: "approved" },
      c2: { status: "rejected", reason: "math is off" },
    });
  });

  it("doesn't change chapters behind the credits, and Escape goes back", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Finish and roll the credits" }));

    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(credits()).toBeNull();
    expect(currentChapterId()).toBe("c2");
  });

  it("starts the replay clock when the player first renders", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    render(<ReplayView replay={replay} />);
    expect(sessionStorage.getItem(replayClockKey(replay.id))).toBe("1700000000000");
  });
});
