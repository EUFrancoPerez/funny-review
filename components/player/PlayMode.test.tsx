// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema } from "@/lib/replay/schema";
import { CHAPTER_GAP_MS, PLOT_TWIST_CUE, chapterScript, readingTimeMs, sentenceTimesMs, splitSentences } from "@/lib/player/narrator";
import { TONE_STORAGE_KEY, type Tone } from "@/lib/player/tone";
import { fakeVoice, installFakeSpeech, type FakeSpeech } from "@/test/fakeSpeech";
import { ReplayView } from "./ReplayView";

const replay = ReplaySchema.parse(demo);
const chapter = (order: number) => replay.chapters.find((c) => c.order === order)!;
/** What Play reads for a chapter: the narration, then the plot twist when there is one. */
const sentences = (order: number, tone: Tone = "serious") => chapterScript(chapter(order), tone).sentences;
/** Muted/no-speech time for a whole chapter: its reading time, then the gap before the next one. */
const chapterMs = (order: number, speed = 1, tone: Tone = "serious") =>
  readingTimeMs(sentences(order, tone).join(" "), speed) + CHAPTER_GAP_MS / speed;

const currentChapterId = () => screen.getByTestId("chapter-card").getAttribute("data-chapter-id");
const playButton = () => screen.getByRole("button", { name: "Play" });
const pauseButton = () => screen.getByRole("button", { name: "Pause" });
const isPlaying = () => screen.queryByRole("button", { name: "Pause" }) !== null;
const spokenTexts = (speech: FakeSpeech) => speech.spoken.map((u) => u.text);
const lastSpoken = (speech: FakeSpeech) => speech.spoken.at(-1);
const captions = () => screen.queryByTestId("captions");
const currentCaption = () => within(captions()!).getAllByTestId("caption-sentence").find((s) => s.getAttribute("aria-current"));
const press = (key: string, target: Element | Window = window) =>
  fireEvent.keyDown(target, { key, code: key === " " ? "Space" : key });
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** Lets the fake voice finish every queued sentence of the current chapter. */
function finishChapter(speech: FakeSpeech, order: number, tone: Tone = "serious") {
  for (let i = 0; i < sentences(order, tone).length; i++) act(() => speech.finish());
}

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Play mode", () => {
  it("speaks the chapter's narration with captions, moves on when it ends, and stops at the last chapter", () => {
    const speech = installFakeSpeech({ voices: [fakeVoice("Remote", "en-US", false), fakeVoice("Zira", "en-US", true)] });
    render(<ReplayView replay={replay} />);
    expect(captions()).toBeNull();

    fireEvent.click(playButton());
    // The name says the state (Play ⇄ Pause), so no aria-pressed on top ("Pause, pressed").
    expect(pauseButton().hasAttribute("aria-pressed")).toBe(false);
    expect(spokenTexts(speech)).toEqual([sentences(1)[0]]);
    expect(speech.spoken[0]).toMatchObject({ rate: 1, lang: "en-US" });
    expect(speech.spoken[0]!.voice?.name).toBe("Zira");

    // Captions: the whole narration, the sentence being read lit up.
    expect(captions()!.textContent).toContain(chapter(1).narration.serious);
    expect(currentCaption()!.textContent).toBe(sentences(1)[0]);
    act(() => speech.finish());
    expect(currentCaption()!.textContent).toBe(sentences(1)[1]);

    for (let i = 1; i < sentences(1).length; i++) act(() => speech.finish());
    expect(spokenTexts(speech)).toEqual(sentences(1));
    expect(currentChapterId()).toBe("c1");
    advance(CHAPTER_GAP_MS);
    expect(currentChapterId()).toBe("c2");
    expect(lastSpoken(speech)!.text).toBe(sentences(2)[0]);
    expect(captions()!.textContent).toContain(chapter(2).narration.serious);

    // Jump to the last chapter: it plays from there, then Play stops and resets.
    fireEvent.click(screen.getAllByTestId("rail-chapter")[5]!.querySelector("button")!);
    expect(lastSpoken(speech)!.text).toBe(sentences(6)[0]);
    finishChapter(speech, 6);
    advance(CHAPTER_GAP_MS);
    expect(currentChapterId()).toBe("c6");
    expect(isPlaying()).toBe(false);
    expect(playButton().hasAttribute("aria-pressed")).toBe(false);
    expect(captions()).toBeNull();

    // Play again after the end starts over from chapter 1.
    fireEvent.click(playButton());
    expect(currentChapterId()).toBe("c1");
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[0]);
  });

  it("pause silences the narrator, and Play picks up at the same sentence", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(playButton());
    act(() => speech.finish());
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[1]);

    fireEvent.click(pauseButton());
    expect(speech.synth.cancel).toHaveBeenCalled();
    expect(speech.current()).toBeUndefined();
    expect(captions()).toBeNull();
    advance(60_000);
    expect(currentChapterId()).toBe("c1");

    fireEvent.click(playButton());
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[1]);
  });

  it("opening the reject form pauses Play, so the end of the chapter can't wipe a half-typed reason", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(playButton());
    act(() => speech.finish());
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[1]);

    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    expect(isPlaying()).toBe(false);
    expect(speech.current()).toBeUndefined();
    const input = () => screen.getByLabelText<HTMLInputElement>(/why reject this chapter/i);
    fireEvent.change(input(), { target: { value: "retries charge the card" } });
    finishChapter(speech, 1);
    advance(chapterMs(1) + 60_000);
    expect(currentChapterId()).toBe("c1");
    expect(input().value).toBe("retries charge the card");
    expect(document.activeElement).toBe(input());

    // Play pressed again while the form is open (with the mouse) reads on, but stops at the end of
    // the chapter instead of moving on and remounting the form.
    fireEvent.click(playButton());
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[1]);
    finishChapter(speech, 1);
    advance(CHAPTER_GAP_MS + 60_000);
    expect(currentChapterId()).toBe("c1");
    expect(isPlaying()).toBe(false);
    expect(input().value).toBe("retries charge the card");

    // Once the reason is in, the next Play carries on from the next chapter.
    fireEvent.submit(input().closest("form")!);
    expect(screen.getByRole("button", { name: "✕ Rejected" })).toBeTruthy();
    fireEvent.click(playButton());
    expect(currentChapterId()).toBe("c2");
    expect(lastSpoken(speech)!.text).toBe(sentences(2)[0]);
    finishChapter(speech, 2);
    advance(CHAPTER_GAP_MS);
    expect(currentChapterId()).toBe("c3");
  });
});

describe("Play mode: keyboard", () => {
  it("Space toggles play and pause, without scrolling the page", () => {
    installFakeSpeech();
    render(<ReplayView replay={replay} />);

    expect(press(" ")).toBe(false); // default prevented: no page scroll
    expect(isPlaying()).toBe(true);
    press(" ", document.body);
    expect(isPlaying()).toBe(false);
  });

  it("Space is left alone while typing, inside a form, or on a button reached with the keyboard", () => {
    installFakeSpeech();
    render(<ReplayView replay={replay} />);

    // A keyboard-focused button gets Space from the browser (it clicks it): no double toggle.
    expect(press(" ", screen.getByRole("button", { name: "✅ Approve" }))).toBe(true);
    expect(press(" ", playButton())).toBe(true);
    expect(isPlaying()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    const input = screen.getByLabelText(/why reject this chapter/i);
    expect(press(" ", input)).toBe(true);
    press(" ", screen.getByRole("button", { name: "Cancel" }));
    expect(isPlaying()).toBe(false);

    const editable = document.createElement("div");
    editable.contentEditable = "true";
    Object.defineProperty(editable, "isContentEditable", { value: true });
    document.body.append(editable);
    expect(press(" ", editable)).toBe(true);
    expect(isPlaying()).toBe(false);
    editable.remove();
  });

  it("after a mouse click on a button, Space plays instead of clicking that button again", () => {
    installFakeSpeech();
    render(<ReplayView replay={replay} />);
    const next = screen.getByRole("button", { name: "Next" });
    fireEvent.pointerDown(next);
    fireEvent.click(next);
    expect(currentChapterId()).toBe("c2");

    expect(press(" ", next)).toBe(false); // keydown cancelled: Chrome won't click Next
    expect(fireEvent.keyUp(next, { key: " ", code: "Space" })).toBe(false); // nor will Firefox
    expect(isPlaying()).toBe(true);
    expect(currentChapterId()).toBe("c2");

    // Tabbing hands focus back to the keyboard: Space clicks the focused button again.
    press("Tab", next);
    expect(press(" ", next)).toBe(true);
    expect(isPlaying()).toBe(true);
  });

  it("after a mouse click on Undo, Space plays rather than approving (Undo hands its focus to Approve)", () => {
    installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "✅ Approve" }));
    const undo = screen.getByRole("button", { name: "Undo" });
    fireEvent.pointerDown(undo);
    fireEvent.click(undo);
    const approve = screen.getByRole("button", { name: "✅ Approve" });
    expect(document.activeElement).toBe(approve);

    expect(press(" ", approve)).toBe(false); // ours, not a click on Approve
    expect(isPlaying()).toBe(true);
    expect(approve.getAttribute("aria-pressed")).toBe("false");

    // A keyboard user who tabbed there still gets Space on the button.
    press("Tab", approve);
    expect(press(" ", approve)).toBe(true);
  });

  it("←/→ and Prev/Next during Play cancel the current utterance and carry on from the new chapter", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(playButton());
    const first = speech.current()!;

    press("ArrowRight");
    expect(currentChapterId()).toBe("c2");
    expect(speech.synth.cancel).toHaveBeenCalled();
    expect(speech.current()).not.toBe(first);
    expect(lastSpoken(speech)!.text).toBe(sentences(2)[0]);
    expect(isPlaying()).toBe(true);

    press("ArrowLeft");
    expect(currentChapterId()).toBe("c1");
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[0]);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(currentChapterId()).toBe("c2");
    expect(lastSpoken(speech)!.text).toBe(sentences(2)[0]);

    const second = speech.current()!;
    const cancels = speech.synth.cancel.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Prev" }));
    expect(currentChapterId()).toBe("c1");
    expect(speech.synth.cancel.mock.calls.length).toBeGreaterThan(cancels);
    expect(speech.current()).not.toBe(second);
    expect(speech.current()!.text).toBe(sentences(1)[0]);
    expect(isPlaying()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(currentChapterId()).toBe("c2");
    // The interrupted narrations don't come back to move us along.
    finishChapter(speech, 2);
    advance(CHAPTER_GAP_MS);
    expect(currentChapterId()).toBe("c3");
  });
});

describe("Play mode: mute and speed", () => {
  it("mute silences speech; captions and auto-advance run on the reading-time timer", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    const mute = screen.getByTestId("mute-button");
    expect(mute.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(mute);
    // A toggle keeps its name; aria-pressed carries the state.
    expect(mute.getAttribute("aria-pressed")).toBe("true");
    expect(mute.getAttribute("aria-label")).toBe("Mute narration");
    expect(mute.getAttribute("title")).toBe("Unmute narration");

    fireEvent.click(playButton());
    expect(speech.synth.speak).not.toHaveBeenCalled();
    expect(currentCaption()!.textContent).toBe(sentences(1)[0]);

    advance(sentenceTimesMs(sentences(1), 1)[0]! + 1);
    expect(currentCaption()!.textContent).toBe(sentences(1)[1]);

    advance(chapterMs(1) - sentenceTimesMs(sentences(1), 1)[0]! - 100);
    expect(currentChapterId()).toBe("c1");
    advance(200);
    expect(currentChapterId()).toBe("c2");
    expect(speech.synth.speak).not.toHaveBeenCalled();
  });

  it("muting mid-sentence silences the voice at once and hands the same sentence to the timer", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(playButton());
    act(() => speech.finish());
    expect(speech.current()!.text).toBe(sentences(1)[1]);
    expect(screen.getByTestId("caption-live").textContent).toBe(""); // the voice reads it

    fireEvent.click(screen.getByTestId("mute-button"));
    expect(speech.synth.cancel).toHaveBeenCalled();
    expect(speech.current()).toBeUndefined();
    expect(isPlaying()).toBe(true);
    expect(currentCaption()!.textContent).toBe(sentences(1)[1]);
    // No voice now: screen readers get the sentence from a polite live region instead.
    expect(screen.getByTestId("caption-live").textContent).toBe(sentences(1)[1]);
    const spoken = speech.spoken.length;

    const times = sentenceTimesMs(sentences(1), 1);
    advance(times[1]! + 1);
    expect(currentCaption()!.textContent).toBe(sentences(1)[2]);
    expect(screen.getByTestId("caption-live").textContent).toBe(sentences(1)[2]);
    advance(times.slice(2).reduce((a, b) => a + b, 0) + CHAPTER_GAP_MS);
    expect(currentChapterId()).toBe("c2");
    expect(speech.spoken.length).toBe(spoken);
  });

  it("unmuting mid-chapter speaks from the current sentence", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByTestId("mute-button"));
    fireEvent.click(playButton());
    advance(sentenceTimesMs(sentences(1), 1)[0]! + 1);

    fireEvent.click(screen.getByTestId("mute-button"));
    expect(spokenTexts(speech)).toEqual([sentences(1)[1]]);
  });

  it("1.5× speeds up both the voice and the timer", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    const speed = screen.getByTestId("speed-button");
    fireEvent.click(speed);
    expect(speed.getAttribute("aria-label")).toBe("Speed 1.5×");
    expect(speed.textContent).toBe("1.5×");

    fireEvent.click(playButton());
    expect(speech.spoken[0]!.rate).toBe(1.5);

    // Muted at 1.5×, chapter 1 ends well before it would at 1×.
    fireEvent.click(screen.getByTestId("mute-button"));
    expect(chapterMs(1, 1.5)).toBeLessThan(chapterMs(1) - 1000);
    advance(chapterMs(1, 1.5) + 50);
    expect(currentChapterId()).toBe("c2");
  });
});

describe("Play mode: tone", () => {
  it("Serious/Funny switches the titles in the rail and on the card", () => {
    render(<ReplayView replay={replay} />);
    const railTitles = () => screen.getAllByTestId("rail-title").map((t) => t.textContent);
    const cardTitle = () => screen.getByRole("heading", { level: 2 }).textContent;
    expect(railTitles()).toEqual(replay.chapters.map((c) => c.title));
    expect(cardTitle()).toBe(chapter(1).title);
    expect(screen.getByRole("button", { name: "Serious" }).getAttribute("aria-pressed")).toBe("true");

    const railTooltip = () => screen.getAllByTestId("rail-chapter")[0]!.querySelector("button")!.getAttribute("title");
    expect(railTooltip()).toBe(`Chapter 1: ${chapter(1).title}`);

    fireEvent.click(screen.getByRole("button", { name: "Funny" }));
    expect(railTitles()).toEqual(replay.chapters.map((c) => c.funnyTitle));
    expect(railTooltip()).toBe(`Chapter 1: ${chapter(1).funnyTitle}`);
    expect(cardTitle()).toBe(chapter(1).funnyTitle);
    expect(screen.getByTestId("chapter-alt-title").textContent).toBe(chapter(1).title);
    expect(screen.getAllByTestId("rail-chapter")[0]!.textContent).toContain(chapter(1).title);
    expect(screen.getByTestId("chapter-announcer").textContent).toBe(`Chapter 1 of 6: ${chapter(1).funnyTitle}`);
    expect(sessionStorage.getItem(TONE_STORAGE_KEY)).toBe("funny");
  });

  it("narrates in the current tone, and switching tone during Play restarts the chapter in the new one", () => {
    const speech = installFakeSpeech();
    sessionStorage.setItem(TONE_STORAGE_KEY, "funny");
    render(<ReplayView replay={replay} />);

    fireEvent.click(playButton());
    expect(lastSpoken(speech)!.text).toBe(sentences(1, "funny")[0]);
    act(() => speech.finish());
    expect(lastSpoken(speech)!.text).toBe(sentences(1, "funny")[1]);
    expect(captions()!.textContent).toContain("Narrator · funny");

    fireEvent.click(screen.getByRole("button", { name: "Serious" }));
    expect(speech.synth.cancel).toHaveBeenCalled();
    expect(lastSpoken(speech)!.text).toBe(sentences(1, "serious")[0]);
    expect(captions()!.textContent).toContain(chapter(1).narration.serious);
    expect(currentChapterId()).toBe("c1");
    expect(isPlaying()).toBe(true);
  });
});

describe("Play mode: no speechSynthesis", () => {
  it("still plays on the timer with captions, and shows mute as unavailable", () => {
    expect("speechSynthesis" in window).toBe(false);
    render(<ReplayView replay={replay} />);

    const mute = screen.getByTestId("mute-button");
    expect(mute.getAttribute("aria-disabled")).toBe("true");
    expect(mute.getAttribute("aria-label")).toBe("Narration voice unavailable");
    expect(mute.getAttribute("title")).toMatch(/captions/i);
    fireEvent.click(mute);
    expect(mute.getAttribute("aria-label")).toBe("Narration voice unavailable");

    expect(screen.getByTestId("caption-live").textContent).toBe("");
    fireEvent.click(playButton());
    expect(captions()!.textContent).toContain(chapter(1).narration.serious);
    expect(screen.getByTestId("caption-live").textContent).toBe(sentences(1)[0]);
    advance(chapterMs(1) + 50);
    expect(currentChapterId()).toBe("c2");
    expect(isPlaying()).toBe(true);
  });
});

describe("Play mode: the plot twist", () => {
  it("says the plot twist after the narration, and shows it in red in the captions", () => {
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getAllByTestId("rail-chapter")[3]!.querySelector("button")!);
    expect(currentChapterId()).toBe("c4");
    fireEvent.click(playButton());

    const narration = splitSentences(chapter(4).narration.serious);
    const twist = chapter(4).risk.plotTwist!.text;
    expect(sentences(4)).toEqual([...narration, PLOT_TWIST_CUE, twist]);
    for (let i = 0; i < narration.length; i++) act(() => speech.finish());
    expect(lastSpoken(speech)!.text).toBe("Plot twist!");
    expect(currentCaption()!.textContent).toBe("Plot twist!");
    expect(currentCaption()!.getAttribute("data-plot-twist")).toBe("true");
    expect(currentCaption()!.className).toContain("text-replay");
    act(() => speech.finish());
    expect(lastSpoken(speech)!.text).toBe(twist);
    expect(currentCaption()!.textContent).toBe(twist);
    expect(currentCaption()!.className).toContain("text-replay");

    // The narration itself stays white, and a chapter without a twist adds nothing.
    const spans = within(captions()!).getAllByTestId("caption-sentence");
    expect(spans.filter((el) => el.hasAttribute("data-plot-twist")).map((el) => el.textContent)).toEqual([PLOT_TWIST_CUE, twist]);
    expect(sentences(1)).toEqual(splitSentences(chapter(1).narration.serious));
  });

  it("flashes the screen red when a plot-twist chapter arrives", () => {
    render(<ReplayView replay={replay} />);
    expect(screen.queryByTestId("plot-twist-flash")).toBeNull();
    fireEvent.click(screen.getAllByTestId("rail-chapter")[3]!.querySelector("button")!);
    const flash = screen.getByTestId("plot-twist-flash");
    expect(flash.getAttribute("aria-hidden")).toBe("true");
    expect(flash.className).toContain("motion-safe:animate-flash");
    expect(flash.className).toContain("pointer-events-none");
    fireEvent.click(screen.getAllByTestId("rail-chapter")[4]!.querySelector("button")!);
    expect(screen.queryByTestId("plot-twist-flash")).toBeNull();
  });
});

describe("Play mode: captions over the card", () => {
  it("let clicks through, and pad the card's end by their height so it can scroll clear", () => {
    installFakeSpeech();
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(184);
    try {
      render(<ReplayView replay={replay} />);
      const scroller = screen.getByTestId("card-scroll");
      expect(scroller.style.getPropertyValue("--caption-space")).toBe("");

      fireEvent.click(playButton());
      expect(captions()!.closest(".pointer-events-none")).not.toBeNull();
      expect(captions()!.closest(".pointer-events-auto")).toBeNull();
      expect(scroller.style.getPropertyValue("--caption-space")).toBe("184px");
      // At every width: below lg the captions hang over the card's end from the bar.
      expect(scroller.className.split(" ")).toContain("pb-(--caption-space)");

      fireEvent.click(pauseButton());
      expect(scroller.style.getPropertyValue("--caption-space")).toBe("");
    } finally {
      height.mockRestore();
    }
  });
});

describe("Play mode: captions below lg", () => {
  /** matchMedia that answers the lg query (min-width: 64rem) with `wide`. */
  function screenWidth(wide: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width") ? wide : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }

  it("ride on top of the sticky bar below lg, so the page's scroll position can't push them under it", () => {
    installFakeSpeech();
    screenWidth(false);
    render(<ReplayView replay={replay} />);
    fireEvent.click(playButton());
    const bar = screen.getByTestId("player-bar");
    expect(bar.contains(captions())).toBe(true);
    expect(captions()!.parentElement!.className).toContain("bottom-full");
    expect(captions()!.closest(".pointer-events-none")).not.toBeNull();
  });

  it("float over the card's end from lg up, outside the bar", () => {
    installFakeSpeech();
    screenWidth(true);
    render(<ReplayView replay={replay} />);
    fireEvent.click(playButton());
    expect(screen.getByTestId("player-bar").contains(captions())).toBe(false);
    expect(captions()!.parentElement!.className).toContain("lg:absolute");
  });

  it("below lg the bar has its own ▶/⏸, so a reader scrolled past the header can still pause", () => {
    const speech = installFakeSpeech();
    screenWidth(false);
    render(<ReplayView replay={replay} />);
    const bar = screen.getByTestId("player-bar");
    const toggle = within(bar).getByRole("button", { name: "Play the replay" });
    // A 40 px round tap target, icon only.
    expect(toggle.className.split(" ")).toContain("size-10");

    fireEvent.click(toggle);
    expect(isPlaying()).toBe(true); // the header's button says Pause too: one Play state
    expect(spokenTexts(speech)).toEqual([sentences(1)[0]]);
    expect(within(bar).getByRole("button", { name: "Pause the replay" })).toBe(toggle);

    fireEvent.click(toggle);
    expect(isPlaying()).toBe(false);
    expect(captions()).toBeNull();
    expect(toggle.getAttribute("aria-label")).toBe("Play the replay");
  });

  it("below lg Play scrolls a chapter title sitting just above the bar clear of the captions", () => {
    installFakeSpeech();
    screenWidth(false);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(41);
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    try {
      render(<ReplayView replay={replay} />);
      // The first view at 320x640: the title at y 420-500, the bar's top at 535.
      const title = vi.spyOn(screen.getByRole("heading", { level: 2 }), "getBoundingClientRect");
      title.mockReturnValue(new DOMRect(64, 420, 232, 80));
      vi.spyOn(screen.getByTestId("player-bar"), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 535, 320, 105));

      fireEvent.click(playButton());
      // Clear of the tallest phone caption (120 px over the bar, not just this 41 px one), 8 px gap.
      expect(scrollBy).toHaveBeenCalledTimes(1);
      expect(scrollBy).toHaveBeenCalledWith({ top: 500 + 8 - (535 - 120), behavior: "smooth" });

      // A title that is already clear (or scrolled off the top) stays put.
      fireEvent.click(pauseButton());
      title.mockReturnValue(new DOMRect(64, 300, 232, 80));
      fireEvent.click(playButton());
      fireEvent.click(pauseButton());
      title.mockReturnValue(new DOMRect(64, -40, 232, 80));
      fireEvent.click(playButton());
      expect(scrollBy).toHaveBeenCalledTimes(1);
    } finally {
      height.mockRestore();
      scrollBy.mockRestore();
    }
  });

  it("from lg up Play never scrolls the page for the captions", () => {
    installFakeSpeech();
    screenWidth(true);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(41);
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    try {
      render(<ReplayView replay={replay} />);
      vi.spyOn(screen.getByRole("heading", { level: 2 }), "getBoundingClientRect").mockReturnValue(new DOMRect(64, 420, 232, 80));
      vi.spyOn(screen.getByTestId("player-bar"), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 535, 320, 105));
      fireEvent.click(playButton());
      expect(scrollBy).not.toHaveBeenCalled();
    } finally {
      height.mockRestore();
      scrollBy.mockRestore();
    }
  });

  it("from lg up the bar has no ▶/⏸ of its own (the header's stays in view)", () => {
    installFakeSpeech();
    screenWidth(true);
    render(<ReplayView replay={replay} />);
    expect(screen.queryByTestId("bar-play-toggle")).toBeNull();
  });
});

describe("Play mode: credits", () => {
  it("Finish stops Play, and nothing narrates or moves on behind the credits", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ canPost: false, mode: "off", reason: "off" }), { status: 200 })),
    );
    const speech = installFakeSpeech();
    render(<ReplayView replay={replay} />);
    fireEvent.click(playButton());
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[0]);

    fireEvent.click(screen.getByRole("button", { name: "Finish and roll the credits" }));
    expect(screen.getByTestId("credits")).toBeTruthy();
    expect(speech.current()).toBeUndefined();
    const spokenCount = speech.spoken.length;

    // Space on the credits doesn't start the hidden player, and time doesn't move it on.
    press(" ");
    advance(chapterMs(1) + 60_000);
    expect(speech.spoken.length).toBe(spokenCount);

    fireEvent.click(screen.getByRole("button", { name: "Back to the replay" }));
    expect(currentChapterId()).toBe("c1");
    expect(isPlaying()).toBe(false);
    // Back on the player, Play picks up at the same sentence.
    fireEvent.click(playButton());
    expect(lastSpoken(speech)!.text).toBe(sentences(1)[0]);
  });
});
