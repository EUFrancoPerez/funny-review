/**
 * A fake Web Speech API for tests: `speechSynthesis` and `SpeechSynthesisUtterance`, installed as
 * globals with `vi.stubGlobal` (undo with `vi.unstubAllGlobals()`).
 *
 *   const speech = installFakeSpeech();
 *   // … press Play …
 *   speech.spoken.map((u) => u.text); // every utterance handed to speak(), in order
 *   act(() => speech.finish());       // the current utterance ends, the next queued one starts
 *
 * Like browsers, `speak()` queues, the first queued utterance starts right away (`start` fires
 * synchronously here), and `cancel()` empties the queue with an "interrupted"/"canceled" error.
 * With `{ silent: true }` utterances never start, like a browser with no working voice.
 */
import { vi } from "vitest";

type Handler = ((event: { error?: string }) => void) | null;

export class FakeUtterance {
  text: string;
  rate = 1;
  pitch = 1;
  volume = 1;
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  onstart: Handler = null;
  onend: Handler = null;
  onerror: Handler = null;
  constructor(text = "") {
    this.text = text;
  }
}

export type FakeVoice = Pick<SpeechSynthesisVoice, "name" | "lang" | "localService" | "default" | "voiceURI">;

export function fakeVoice(name: string, lang: string, localService = true, isDefault = false): FakeVoice {
  return { name, lang, localService, default: isDefault, voiceURI: name };
}

export function installFakeSpeech({ voices = [] as FakeVoice[], silent = false } = {}) {
  const spoken: FakeUtterance[] = [];
  let queue: FakeUtterance[] = [];
  let available = voices;
  const listeners = new Set<() => void>();

  const start = () => {
    if (!silent) queue[0]?.onstart?.({});
  };

  const synth = {
    get speaking() {
      return queue.length > 0;
    },
    pending: false,
    paused: false,
    onvoiceschanged: null as (() => void) | null,
    getVoices: vi.fn(() => available as SpeechSynthesisVoice[]),
    speak: vi.fn((utterance: SpeechSynthesisUtterance) => {
      const u = utterance as unknown as FakeUtterance;
      spoken.push(u);
      queue.push(u);
      if (queue.length === 1) start();
    }),
    cancel: vi.fn(() => {
      const dropped = queue;
      queue = [];
      dropped.forEach((u, i) => u.onerror?.({ error: i === 0 ? "interrupted" : "canceled" }));
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    addEventListener: vi.fn((type: string, fn: () => void) => {
      if (type === "voiceschanged") listeners.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: () => void) => {
      if (type === "voiceschanged") listeners.delete(fn);
    }),
  };

  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);

  return {
    synth,
    spoken,
    /** The utterance being said now. */
    current: () => queue[0],
    /** The current utterance ends (`end` fires); the next queued one starts. */
    finish() {
      const u = queue.shift();
      u?.onend?.({});
      start();
    },
    /** The current utterance fails with a speech error. */
    fail(error = "synthesis-failed") {
      const u = queue.shift();
      u?.onerror?.({ error });
      start();
    },
    /** Voices arrive late, as in Chrome. */
    setVoices(next: FakeVoice[]) {
      available = next;
      listeners.forEach((fn) => fn());
      synth.onvoiceschanged?.();
    },
  };
}

export type FakeSpeech = ReturnType<typeof installFakeSpeech>;
