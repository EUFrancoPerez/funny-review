// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TONE_STORAGE_KEY, ToneProvider, chapterTitles, readStoredTone, useTone, type ToneApi } from "./tone";

let api: ToneApi;
function Probe() {
  api = useTone();
  return <p data-testid="tone">{api.tone}</p>;
}

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe("tone", () => {
  it("starts serious, switches, and keeps the choice in sessionStorage", () => {
    render(
      <ToneProvider>
        <Probe />
      </ToneProvider>,
    );
    expect(screen.getByTestId("tone").textContent).toBe("serious");
    act(() => api.setTone("funny"));
    expect(screen.getByTestId("tone").textContent).toBe("funny");
    expect(sessionStorage.getItem(TONE_STORAGE_KEY)).toBe("funny");
    expect(readStoredTone()).toBe("funny");
  });

  it("loads the tab's saved tone after mount, and ignores junk", () => {
    sessionStorage.setItem(TONE_STORAGE_KEY, "funny");
    const { unmount } = render(
      <ToneProvider>
        <Probe />
      </ToneProvider>,
    );
    expect(screen.getByTestId("tone").textContent).toBe("funny");
    unmount();

    sessionStorage.setItem(TONE_STORAGE_KEY, "sarcastic");
    render(
      <ToneProvider>
        <Probe />
      </ToneProvider>,
    );
    expect(screen.getByTestId("tone").textContent).toBe("serious");
  });

  it("reads serious outside a provider", () => {
    render(<Probe />);
    expect(screen.getByTestId("tone").textContent).toBe("serious");
    act(() => api.setTone("funny"));
    expect(screen.getByTestId("tone").textContent).toBe("serious");
  });

  it("puts the tone's title first", () => {
    const chapter = { title: "Retry charges when Stripe times out", funnyTitle: "Try, try again" };
    expect(chapterTitles(chapter, "serious")).toEqual({ main: chapter.title, alt: chapter.funnyTitle });
    expect(chapterTitles(chapter, "funny")).toEqual({ main: chapter.funnyTitle, alt: chapter.title });
  });
});
