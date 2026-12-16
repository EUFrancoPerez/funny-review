/**
 * Play mode's narrator: reads a chapter's narration with the browser's Web Speech API
 * (`speechSynthesis`, no server TTS) and drives the captions.
 *
 * - Narration is split into sentences, one utterance each: Chrome cuts utterances off after about
 *   15 seconds, and one sentence at a time lets the captions highlight the current one.
 * - Without speech (muted, or no `speechSynthesis`), each sentence stays up for its share of the
 *   reading time, `words / (160 wpm × speed)`, at least 3 s per chapter.
 * - Speech can fail quietly (headless browsers, no voices, a stuck queue): a sentence that hasn't
 *   started after a moment or errors out falls back to the timer, and one that starts but never
 *   ends is flushed from the queue before the next is spoken, so Play always moves.
 */
import type { Chapter, Narration } from "@/lib/replay/schema";

/** Words per minute for the caption timer. */
export const READING_WPM = 160;
/** A chapter's captions stay up at least this long (at 1×). */
export const MIN_READING_MS = 3000;
/** Pause after a chapter's last sentence before moving on (at 1×), so the map change registers. */
export const CHAPTER_GAP_MS = 700;
/** A sentence that hasn't started speaking after this long is read on the timer instead. */
export const SPEECH_START_TIMEOUT_MS = 2500;
/** Longest sentence handed to speechSynthesis in one utterance (Chrome cuts long ones). */
export const MAX_UTTERANCE_CHARS = 180;

export type Speed = 1 | 1.5;
export const SPEEDS: readonly Speed[] = [1, 1.5];

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** How long a narration stays on screen without speech: words / (160 wpm × speed), at least 3 s (at 1×). */
export function readingTimeMs(text: string, speed: number): number {
  return Math.max(MIN_READING_MS, (wordCount(text) / READING_WPM) * 60_000) / speed;
}

/**
 * Splits `text` after each match of `mark` (a regex with one capture group for the punctuation to
 * keep, followed by the whitespace to drop), keeping the punctuation on the piece before it. Same
 * as splitting on a lookbehind, which older Safari (< 16.4) can't even parse.
 */
function splitAfter(text: string, mark: RegExp): string[] {
  const parts = text.split(mark);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 2) out.push(parts[i]! + (parts[i + 1] ?? ""));
  return out;
}

/** Splits a long sentence at commas, semicolons or dashes (or, failing that, between words). */
function chunk(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence];
  const pieces = splitAfter(sentence, /([,;:—–])\s+/);
  const out: string[] = [];
  let cur = "";
  const push = (piece: string) => {
    if (!cur) cur = piece;
    else if (cur.length + 1 + piece.length <= max) cur = `${cur} ${piece}`;
    else {
      out.push(cur);
      cur = piece;
    }
  };
  for (const piece of pieces) {
    if (piece.length <= max) push(piece);
    else for (const word of piece.split(/\s+/)) push(word);
  }
  if (cur) out.push(cur);
  return out;
}

/** Narration → sentences (long ones cut into speakable chunks). Empty text gives no sentences. */
export function splitSentences(text: string, max = MAX_UTTERANCE_CHARS): string[] {
  return splitAfter(text.replace(/\s+/g, " ").trim(), /([.!?…]["'”’)\]]*)\s+(?=\S)/)
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((s) => chunk(s, max));
}

/** Said before a chapter's plot twist, as its own sentence. */
export const PLOT_TWIST_CUE = "Plot twist!";

export interface ChapterScript {
  /** What Play reads, in order: the narration, then the cue and the plot twist (if any). */
  sentences: string[];
  /** Index of the first plot-twist sentence (the cue); `sentences.length` when there's no twist. */
  twistFrom: number;
}

/**
 * What Play reads for a chapter: its narration in the tone, then "Plot twist!" and the twist's
 * text when the chapter has one, so the moment the map flashes red is also said out loud.
 */
export function chapterScript(chapter: Pick<Chapter, "narration" | "risk">, tone: keyof Narration): ChapterScript {
  const sentences = splitSentences(chapter.narration[tone]);
  const twist = chapter.risk.plotTwist;
  if (!twist) return { sentences, twistFrom: sentences.length };
  const told = splitSentences(twist.text);
  if (told.length === 0) return { sentences, twistFrom: sentences.length };
  return { sentences: [...sentences, PLOT_TWIST_CUE, ...told], twistFrom: sentences.length };
}

/**
 * Each sentence's share of the chapter's reading time, by word count, so the captions' total is
 * exactly `readingTimeMs(narration, speed)`.
 */
export function sentenceTimesMs(sentences: readonly string[], speed: number): number[] {
  const total = readingTimeMs(sentences.join(" "), speed);
  const words = sentences.map((s) => Math.max(1, wordCount(s)));
  const sum = words.reduce((a, b) => a + b, 0);
  return words.map((w) => (total * w) / sum);
}

type VoiceLike = Pick<SpeechSynthesisVoice, "lang" | "localService" | "default" | "name">;

/**
 * The voice to read with: an English voice that runs on the device (`localService`), preferring
 * the default and then en-US; else any English voice; else null (the browser's default).
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[]): V | null {
  const lang = (v: V) => (v.lang ?? "").toLowerCase().replace("_", "-");
  const english = voices.filter((v) => lang(v).startsWith("en"));
  const rank = (v: V) => (v.localService ? 0 : 4) + (v.default ? 0 : 2) + (lang(v) === "en-us" ? 0 : 1);
  return [...english].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** The browser's speech synthesis, or null when there is none (SSR, old browsers, some webviews). */
export function browserSpeech(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  const synth = (window as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  const Utterance = (window as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  return synth && typeof Utterance === "function" ? synth : null;
}

export interface NarrateOptions {
  sentences: readonly string[];
  /** Sentence to start from (resuming after pause, mute or a speed change). */
  startAt?: number;
  /** Null reads on the timer (muted, or no speech synthesis). */
  speech: Pick<SpeechSynthesis, "speak" | "cancel"> | null;
  /** Speech rate and timer speed. */
  speed: number;
  /** Called at speak time, so voices that load late are still used. */
  voice?: () => SpeechSynthesisVoice | null;
  createUtterance?: (text: string) => SpeechSynthesisUtterance;
  onSentence: (index: number) => void;
  /** The chapter's narration is over (after a short gap). Not called once cancelled. */
  onDone: () => void;
}

/** Reads one chapter's sentences in order. Returns a cancel function that silences it at once. */
export function narrate({
  sentences,
  startAt = 0,
  speech,
  speed,
  voice,
  createUtterance = (text) => new SpeechSynthesisUtterance(text),
  onSentence,
  onDone,
}: NarrateOptions): () => void {
  const times = sentenceTimesMs(sentences, speed);
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped per utterance, so events from a dropped utterance are ignored. */
  let token = 0;
  let speechBroken = false;
  let spoke = false;
  // Chrome can garbage-collect an utterance mid-sentence and never fire `end`; hold on to it.
  const held: { utterance: SpeechSynthesisUtterance | null } = { utterance: null };

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const after = (ms: number, fn: () => void) => {
    clear();
    timer = setTimeout(fn, ms);
  };

  const finish = () => {
    after(CHAPTER_GAP_MS / speed, () => {
      if (cancelled) return;
      cancelled = true;
      held.utterance = null;
      onDone();
    });
  };

  const run = (i: number) => {
    if (cancelled) return;
    if (i >= sentences.length) return finish();
    onSentence(i);
    const ms = times[i]!;
    if (!speech || speechBroken) {
      after(ms, () => run(i + 1));
      return;
    }

    const mine = ++token;
    const live = () => !cancelled && mine === token;
    const next = () => {
      if (!live()) return;
      token++;
      run(i + 1);
    };
    // Started but never ended (Chrome's ~15 s cut-off, an audio hiccup). The browser keeps a stuck
    // utterance at the head of its queue until cancel(), and the next sentence would wait behind it,
    // so flush it first (the token bump makes its "interrupted" error a no-op).
    const stalled = () => {
      if (!live()) return;
      token++;
      speech.cancel();
      run(i + 1);
    };
    // This sentence didn't make it: read the rest of the chapter on the timer.
    const fallBack = () => {
      if (!live()) return;
      token++;
      speechBroken = true;
      speech.cancel();
      after(ms, () => run(i + 1));
    };

    const u = createUtterance(sentences[i]!);
    const v = voice?.() ?? null;
    u.rate = speed;
    u.lang = v?.lang ?? "en-US";
    if (v) u.voice = v;
    u.onstart = () => {
      // Started: now only a missing `end` can stall us. Give it plenty of time.
      if (live()) after(ms * 3 + 4000, stalled);
    };
    u.onend = next;
    u.onerror = fallBack;
    held.utterance = u;
    after(SPEECH_START_TIMEOUT_MS, fallBack);
    spoke = true;
    speech.speak(u);
  };

  if (sentences.length === 0) finish();
  else run(Math.max(0, Math.min(startAt, sentences.length - 1)));

  return () => {
    if (cancelled) return;
    cancelled = true;
    token++;
    clear();
    held.utterance = null;
    if (spoke) speech?.cancel();
  };
}
