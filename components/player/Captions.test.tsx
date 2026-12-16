// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Caption } from "@/lib/player/playback";
import { Captions, LONG_SENTENCE } from "./Captions";

afterEach(cleanup);

const SHORT = "We start with plumbing.";
// 180 characters: the longest sentence the narrator reads at once.
const LONG =
  "Unlocking deletes the planning lock key unconditionally, so a holder whose lock already expired could delete another request's lock; consider a per-holder token checked on release.";

const caption = (sentences: string[], current = 0): Caption => ({ chapterId: "c1", sentences, current, twistFrom: sentences.length });
const text = () => screen.getByTestId("caption-text");

describe("Captions on phones", () => {
  it("read a long sentence one size smaller, so the box stays short", () => {
    expect(LONG.length).toBeGreaterThan(LONG_SENTENCE);
    render(<Captions caption={caption([SHORT, LONG], 1)} tone="serious" overBar />);
    expect(text().hasAttribute("data-long")).toBe(true);
    expect(text().className).toContain("max-sm:text-[13px]");
  });

  it("keep the usual phone size for a short sentence", () => {
    render(<Captions caption={caption([SHORT, LONG], 0)} tone="serious" overBar />);
    expect(text().hasAttribute("data-long")).toBe(false);
    expect(text().className).toContain("max-sm:text-sm");
  });

  it("never clip the sentence being read: no line clamp, no max height", () => {
    render(<Captions caption={caption([LONG])} tone="serious" overBar />);
    const box = screen.getByTestId("captions");
    for (const el of [box, ...box.querySelectorAll("*")]) {
      expect(el.className.toString()).not.toMatch(/line-clamp|max-h-|overflow-hidden|truncate/);
    }
    expect(screen.getByText(LONG).getAttribute("aria-current")).toBe("true");
  });
});
