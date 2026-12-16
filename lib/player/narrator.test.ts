import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeUtterance, fakeVoice, installFakeSpeech } from "@/test/fakeSpeech";
import {
  CHAPTER_GAP_MS,
  MAX_UTTERANCE_CHARS,
  MIN_READING_MS,
  PLOT_TWIST_CUE,
  SPEECH_START_TIMEOUT_MS,
  chapterScript,
  narrate,
  pickVoice,
  readingTimeMs,
  sentenceTimesMs,
  splitSentences,
  type NarrateOptions,
} from "./narrator";

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

describe("splitSentences", () => {
  it("splits narration into sentences, keeping punctuation and closing quotes", () => {
    expect(splitSentences("We start with the data. Then pricing!  Done? “Yes.” Fine")).toEqual([
      "We start with the data.",
      "Then pricing!",
      "Done?",
      "“Yes.”",
      "Fine",
    ]);
  });

  it("keeps every closing mark on its sentence, and an ellipsis whole", () => {
    expect(splitSentences("Wait... what?! (Really.) 'Yes,' she said. Done")).toEqual([
      "Wait...",
      "what?!",
      "(Really.)",
      "'Yes,' she said.",
      "Done",
    ]);
  });

  it("doesn't split numbers or a dot without a following space", () => {
    expect(splitSentences("Speed goes to 1.5 now. See lib/a.ts for more.")).toEqual([
      "Speed goes to 1.5 now.",
      "See lib/a.ts for more.",
    ]);
  });

  it("cuts sentences longer than Chrome likes into chunks at commas, then words", () => {
    const long = `${words(20)}, ${words(20)}, ${words(20)}, ${words(20)}.`;
    const out = splitSentences(long);
    expect(out.length).toBeGreaterThan(1);
    expect(out.every((s) => s.length <= MAX_UTTERANCE_CHARS)).toBe(true);
    expect(out.join(" ")).toBe(long);

    // The comma stays on the chunk before it.
    expect(out[0]!.endsWith(",")).toBe(true);

    const noCommas = `${words(80)}.`;
    expect(splitSentences(noCommas).every((s) => s.length <= MAX_UTTERANCE_CHARS)).toBe(true);
    expect(splitSentences(noCommas).join(" ")).toBe(noCommas);
  });

  it("uses no lookbehind, which Safari before 16.4 can't parse", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("./narrator.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\(\?<[=!]/);
  });

  it("gives nothing for blank text", () => {
    expect(splitSentences("   ")).toEqual([]);
  });
});

describe("chapterScript", () => {
  const narration = { serious: "Retries arrive. Checkout uses them.", funny: "Ask again, politely." };

  it("reads the narration, then \"Plot twist!\" and the twist, and marks where the twist starts", () => {
    const risk = { level: "high" as const, plotTwist: { text: "One timeout can charge the card twice.", hunkId: "H1" } };
    expect(chapterScript({ narration, risk }, "serious")).toEqual({
      sentences: ["Retries arrive.", "Checkout uses them.", PLOT_TWIST_CUE, "One timeout can charge the card twice."],
      twistFrom: 2,
    });
    expect(chapterScript({ narration, risk }, "funny")).toEqual({
      sentences: ["Ask again, politely.", "Plot twist!", "One timeout can charge the card twice."],
      twistFrom: 1,
    });
  });

  it("is just the narration when the chapter has no plot twist", () => {
    expect(chapterScript({ narration, risk: { level: "low" } }, "serious")).toEqual({
      sentences: ["Retries arrive.", "Checkout uses them."],
      twistFrom: 2,
    });
  });
});

describe("reading time", () => {
  it("is words / (160 wpm × speed), at least 3 s", () => {
    expect(readingTimeMs(words(160), 1)).toBe(60_000);
    expect(readingTimeMs(words(160), 1.5)).toBe(40_000);
    expect(readingTimeMs("Short.", 1)).toBe(MIN_READING_MS);
    expect(readingTimeMs("Short.", 1.5)).toBe(MIN_READING_MS / 1.5);
  });

  it("shares the chapter's reading time between sentences by word count", () => {
    const sentences = [`${words(30)}.`, `${words(10)}.`];
    const times = sentenceTimesMs(sentences, 1);
    expect(times[0]! + times[1]!).toBeCloseTo(readingTimeMs(sentences.join(" "), 1));
    expect(times[0]!).toBeCloseTo(times[1]! * 3);
  });
});

describe("pickVoice", () => {
  it("prefers an English voice that runs on the device", () => {
    const voices = [
      fakeVoice("Google français", "fr-FR", false, true),
      fakeVoice("Google US English", "en-US", false),
      fakeVoice("Microsoft Zira", "en-US", true),
      fakeVoice("Microsoft Hazel", "en-GB", true),
    ];
    expect(pickVoice(voices)?.name).toBe("Microsoft Zira");
  });

  it("takes any English voice when none is local, and null when none is English", () => {
    expect(pickVoice([fakeVoice("Remote", "en_GB", false), fakeVoice("Local FR", "fr-FR", true)])?.name).toBe("Remote");
    expect(pickVoice([fakeVoice("Local FR", "fr-FR", true)])).toBeNull();
    expect(pickVoice([])).toBeNull();
  });
});

describe("narrate", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const sentences = ["One two three.", "Four five six seven.", "Eight."];
  const setup = (opts: Partial<NarrateOptions> & { silent?: boolean } = {}) => {
    const speech = installFakeSpeech({ silent: opts.silent });
    const onSentence = vi.fn();
    const onDone = vi.fn();
    const cancel = narrate({
      sentences,
      speech: speech.synth,
      speed: 1,
      createUtterance: (text) => new FakeUtterance(text) as unknown as SpeechSynthesisUtterance,
      onSentence,
      onDone,
      ...opts,
    });
    return { speech, onSentence, onDone, cancel };
  };

  it("speaks one sentence at a time with the rate, voice and language, then finishes after a gap", () => {
    const voice = fakeVoice("Zira", "en-US") as SpeechSynthesisVoice;
    const { speech, onSentence, onDone } = setup({ speed: 1.5, voice: () => voice });

    expect(speech.spoken.map((u) => u.text)).toEqual(["One two three."]);
    expect(speech.spoken[0]).toMatchObject({ rate: 1.5, voice, lang: "en-US" });
    expect(onSentence).toHaveBeenLastCalledWith(0);

    speech.finish();
    speech.finish();
    expect(speech.spoken.map((u) => u.text)).toEqual(sentences.slice(0, 3));
    expect(onSentence).toHaveBeenLastCalledWith(2);
    speech.finish();

    expect(onDone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(CHAPTER_GAP_MS / 1.5);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("starts from a later sentence when resuming", () => {
    const { speech, onSentence } = setup({ startAt: 1 });
    expect(speech.spoken.map((u) => u.text)).toEqual(["Four five six seven."]);
    expect(onSentence).toHaveBeenCalledWith(1);
  });

  it("cancel silences speech at once and never finishes", () => {
    const { speech, onDone, cancel } = setup();
    cancel();
    expect(speech.synth.cancel).toHaveBeenCalled();
    expect(speech.current()).toBeUndefined();
    vi.advanceTimersByTime(120_000);
    expect(onDone).not.toHaveBeenCalled();
    expect(speech.spoken).toHaveLength(1);
  });

  it("reads on the timer without speech", () => {
    const { speech, onSentence, onDone } = setup({ speech: null });
    const times = sentenceTimesMs(sentences, 1);
    expect(speech.spoken).toHaveLength(0);
    expect(onSentence).toHaveBeenLastCalledWith(0);
    vi.advanceTimersByTime(times[0]!);
    expect(onSentence).toHaveBeenLastCalledWith(1);
    vi.advanceTimersByTime(times[1]! + times[2]!);
    expect(onSentence).toHaveBeenLastCalledWith(2);
    expect(onDone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(CHAPTER_GAP_MS);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("falls back to the timer when speech never starts", () => {
    const { speech, onSentence, onDone } = setup({ silent: true });
    expect(speech.spoken).toHaveLength(1);
    vi.advanceTimersByTime(SPEECH_START_TIMEOUT_MS);
    expect(speech.synth.cancel).toHaveBeenCalled();
    // The rest of the chapter runs on the timer, without retrying speech each sentence.
    vi.advanceTimersByTime(readingTimeMs(sentences.join(" "), 1) + CHAPTER_GAP_MS);
    expect(onSentence).toHaveBeenLastCalledWith(2);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(speech.spoken).toHaveLength(1);
  });

  it("falls back to the timer when speech errors, and ignores errors from its own cancel", () => {
    const { speech, onSentence, onDone } = setup();
    speech.fail("synthesis-failed");
    expect(onSentence).toHaveBeenLastCalledWith(0);
    vi.advanceTimersByTime(readingTimeMs(sentences.join(" "), 1) + CHAPTER_GAP_MS);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("flushes a started utterance that never ends, so the next sentence is still spoken", () => {
    const { speech, onSentence, onDone } = setup();
    const stuck = speech.current()!;
    expect(stuck.text).toBe("One two three.");
    const stall = sentenceTimesMs(sentences, 1)[0]! * 3 + 4000;
    vi.advanceTimersByTime(stall - 1);
    expect(speech.synth.cancel).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    // The stuck utterance is cancelled; otherwise the browser keeps it at the head of the queue and
    // the next sentence never starts.
    expect(speech.synth.cancel).toHaveBeenCalledTimes(1);
    expect(onSentence).toHaveBeenLastCalledWith(1);
    expect(speech.current()?.text).toBe("Four five six seven.");
    // Its "interrupted" error didn't switch the chapter to the timer: speech carries on.
    vi.advanceTimersByTime(SPEECH_START_TIMEOUT_MS + 10);
    expect(speech.synth.cancel).toHaveBeenCalledTimes(1);
    speech.finish();
    expect(speech.current()?.text).toBe("Eight.");
    speech.finish();
    vi.advanceTimersByTime(CHAPTER_GAP_MS);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("flushes a stuck last sentence too, so the next chapter's speech isn't queued behind it", () => {
    const { speech, onDone, cancel } = setup({ startAt: 2 });
    expect(speech.current()?.text).toBe("Eight.");
    vi.advanceTimersByTime(sentenceTimesMs(sentences, 1)[2]! * 3 + 4000);
    expect(speech.synth.cancel).toHaveBeenCalledTimes(1);
    expect(speech.current()).toBeUndefined();
    vi.advanceTimersByTime(CHAPTER_GAP_MS);
    expect(onDone).toHaveBeenCalledTimes(1);
    cancel(); // after onDone: nothing left to silence
    expect(speech.synth.cancel).toHaveBeenCalledTimes(1);
  });
});
