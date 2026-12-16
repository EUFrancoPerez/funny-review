// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elapsedInReplay, markReplayStart, readReplayStart, replayClockKey, useReplayClock } from "./clock";

const ID = "brewly/brewly-web#482@9f3c2a71e4b85d06c1a7f29e3b4d58a6c0e1f7b2";

function Clocked({ id }: { id: string }) {
  useReplayClock(id);
  return null;
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("replay clock", () => {
  it("starts when the replay first renders and keeps that start per replay id", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { unmount } = render(<Clocked id={ID} />);
    expect(sessionStorage.getItem(replayClockKey(ID))).toBe("1000000");

    // A reload (a new render) doesn't restart it.
    unmount();
    vi.setSystemTime(1_252_000);
    render(<Clocked id={ID} />);
    expect(readReplayStart(ID)).toBe(1_000_000);
    expect(elapsedInReplay(ID)).toBe(252_000);
  });

  it("keeps one start per replay id", () => {
    markReplayStart("a", 10);
    markReplayStart("b", 20);
    markReplayStart("a", 30);
    expect(readReplayStart("a")).toBe(10);
    expect(readReplayStart("b")).toBe(20);
  });

  it("keeps counting from memory when storage can read but not write (storage full)", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });
    try {
      expect(markReplayStart("full", 5_000)).toBe(5_000);
      expect(sessionStorage.getItem(replayClockKey("full"))).toBeNull();
      expect(readReplayStart("full")).toBe(5_000);
      expect(elapsedInReplay("full", 47_000)).toBe(42_000);
      expect(markReplayStart("full", 9_000)).toBe(5_000);
    } finally {
      setItem.mockRestore();
    }
  });

  it("reads 0 before the replay has started, and ignores junk in storage", () => {
    expect(elapsedInReplay("never-played")).toBe(0);
    sessionStorage.setItem(replayClockKey("junk"), "soon");
    expect(readReplayStart("junk")).toBeNull();
  });
});
