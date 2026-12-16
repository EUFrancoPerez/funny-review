// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema } from "@/lib/replay/schema";
import { CHAPTER_GAP_MS, readingTimeMs, sentenceTimesMs, splitSentences } from "@/lib/player/narrator";
import { TONE_STORAGE_KEY, type Tone } from "@/lib/player/tone";
import { fakeVoice, installFakeSpeech, type FakeSpeech } from "@/test/fakeSpeech";
import { ReplayView } from "./ReplayView";

const replay = ReplaySchema.parse(demo);
const chapter = (order: number) => replay.chapters.find((c) => c.order === order)!;
const sentences = (order: number, tone: Tone = "serious") => splitSentences(chapter(order).narration[tone]);
/** Muted/no-speech time for a whole chapter: its reading time, then the gap before the next one. */
const chapterMs = (order: number, speed = 1, tone: Tone = "serious") =>
  readingTimeMs(chapter(order).narration[tone], speed) + CHAPTER_GAP_MS / speed;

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
    expect(pauseButton().getAttribute("aria-pressed")).toBe("true");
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
    expect(playButton().getAttribute("aria-pressed")).toBe("false");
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
    // The interrupted chapter 1 narration doesn't come back to move us along.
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
    fireEvent.click(mute);
    expect(mute.getAttribute("aria-pressed")).toBe("true");
    expect(mute.getAttribute("aria-label")).toBe("Unmute narration");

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

    fireEvent.click(screen.getByRole("button", { name: "Funny" }));
    expect(railTitles()).toEqual(replay.chapters.map((c) => c.funnyTitle));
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

    fireEvent.click(playButton());
    expect(captions()!.textContent).toContain(chapter(1).narration.serious);
    advance(chapterMs(1) + 50);
    expect(currentChapterId()).toBe("c2");
    expect(isPlaying()).toBe(true);
  });
});
