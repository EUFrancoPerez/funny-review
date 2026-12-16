"use client";

/**
 * Play mode state for the player: ▶/⏸, mute, speed, captions and the Space key.
 *
 *   const playback = usePlayback({ chapters, index, goTo });
 *
 * - Play reads the current chapter's narration in the current tone (then "Plot twist!" and the
 *   twist, if the chapter has one), then moves to the next chapter; after the last one it stops
 *   (pressing Play again starts over from chapter 1).
 * - Any chapter change while playing (Prev/Next, ←/→, the rail) cancels the current utterance and
 *   carries on from the new chapter. A tone switch restarts the chapter in the new tone. Pause,
 *   mute and speed changes pick up again at the current sentence.
 * - `hold` (the reject reason form is open) pauses Play, and while it holds, Play never moves to
 *   the next chapter on its own: that would remount the form and throw the half-typed reason away.
 *   A chapter that ends during a hold stops Play; the next Play moves on.
 * - `suspended` (the Credits screen covers the player) stops Play and leaves Space alone, so the
 *   hidden player never narrates or moves on behind another screen.
 * - Space toggles play/pause, except where Space already means something: a text field, anything
 *   in a form, or a button-like control reached with the keyboard (Space clicks it instead). After
 *   a mouse click on a button, Space plays/pauses and that button's own Space click is suppressed,
 *   so "click Funny (or Next), then Space" plays instead of clicking it again.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Chapter } from "@/lib/replay/schema";
import { browserSpeech, chapterScript, narrate, pickVoice, type Speed } from "./narrator";
import { useTone } from "./tone";

export interface Caption {
  chapterId: string;
  sentences: string[];
  /** Index of the sentence being read. */
  current: number;
  /** Index of the first plot-twist sentence ("Plot twist!"); `sentences.length` when there's none. */
  twistFrom: number;
}

export type SpeechSupport = "unknown" | "available" | "unavailable";

export interface Playback {
  playing: boolean;
  muted: boolean;
  speed: Speed;
  /** "unknown" until mounted (SSR); "unavailable" when the browser has no speechSynthesis. */
  speech: SpeechSupport;
  /** What the captions show, while playing. */
  caption: Caption | null;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  toggleMute: () => void;
  toggleSpeed: () => void;
}

/** Fields where Space types or toggles a value: always theirs. */
const SPACE_FIELDS =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="slider"], [role="spinbutton"]';
/** Controls that Space clicks. */
const SPACE_CONTROLS =
  'button, summary, [role="button"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"]';

/**
 * True when Space belongs to the focused element: typing, anything in a form (the reject reason
 * and its buttons), or a control that Space clicks, unless the last pointer press was on that
 * control (it was focused by a mouse click, not reached with the keyboard), or on a control that
 * has since left the page (Undo hides itself and hands focus to Approve: that focus came from the
 * click too).
 */
export function ownsSpaceKey(target: EventTarget | null, lastPointerDown: EventTarget | null = null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest("form") || target.closest(SPACE_FIELDS)) return true;
  const control = target.closest(SPACE_CONTROLS);
  if (!control) return false;
  return !(lastPointerDown instanceof Node && (control.contains(lastPointerDown) || !lastPointerDown.isConnected));
}

const isSpace = (e: KeyboardEvent) => e.key === " " || e.code === "Space";

export function usePlayback({
  chapters,
  index,
  goTo,
  hold = false,
  suspended = false,
}: {
  chapters: readonly Chapter[];
  index: number;
  goTo: (index: number) => void;
  /** Don't leave the current chapter on our own (the reader is typing a reject reason). */
  hold?: boolean;
  /** The player is hidden (the Credits screen): stop, and ignore Space. */
  suspended?: boolean;
}): Playback {
  const { tone } = useTone();
  const [synth, setSynth] = useState<SpeechSynthesis | null>(null);
  const [speech, setSpeech] = useState<SpeechSupport>("unknown");
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [cursor, setCursor] = useState<{ key: string; sentence: number } | null>(null);
  /** Where to pick up when the same chapter and tone play again. */
  const resume = useRef<{ key: string; sentence: number } | null>(null);
  /** Play reached the end of the last chapter. */
  const ended = useRef(false);
  /** The chapter ended during a hold: the next Play moves on to the next chapter. */
  const advanceOnPlay = useRef(false);
  const holdRef = useRef(hold);
  const suspendedRef = useRef(suspended);
  const voices = useRef<SpeechSynthesisVoice[]>([]);

  const chapter = chapters[index];
  const last = chapters.length - 1;
  const key = chapter ? `${chapter.id}:${tone}` : "";
  // The narration, then "Plot twist!" and the twist itself when the chapter has one.
  const script = useMemo(() => (chapter ? chapterScript(chapter, tone) : { sentences: [], twistFrom: 0 }), [chapter, tone]);
  const { sentences, twistFrom } = script;

  // Speech exists only in the browser, and voices often arrive after load (`voiceschanged`).
  useEffect(() => {
    const s = browserSpeech();
    setSynth(s);
    setSpeech(s ? "available" : "unavailable");
    if (!s) return;
    const load = () => {
      try {
        voices.current = s.getVoices?.() ?? [];
      } catch {
        voices.current = [];
      }
    };
    load();
    if (typeof s.addEventListener === "function") {
      s.addEventListener("voiceschanged", load);
      return () => s.removeEventListener("voiceschanged", load);
    }
    s.onvoiceschanged = load;
    return () => {
      s.onvoiceschanged = null;
    };
  }, []);

  // Another screen covers the player: stop (pause keeps the sentence for when it comes back).
  useEffect(() => {
    suspendedRef.current = suspended;
    if (suspended) setPlaying(false);
  }, [suspended]);

  // A new chapter always starts from its first sentence (this runs before the narration effect).
  useEffect(() => {
    ended.current = false;
    advanceOnPlay.current = false;
    resume.current = null;
  }, [index]);

  // Opening the reject form pauses Play (pause keeps the sentence, so Play picks up there).
  useEffect(() => {
    holdRef.current = hold;
    if (hold) setPlaying(false);
  }, [hold]);

  useEffect(() => {
    if (!playing || !chapter) return;
    const from = resume.current?.key === key ? resume.current.sentence : 0;
    return narrate({
      sentences,
      startAt: from,
      speech: muted ? null : synth,
      speed,
      voice: () => pickVoice(voices.current),
      onSentence: (sentence) => {
        resume.current = { key, sentence };
        setCursor({ key, sentence });
      },
      onDone: () => {
        resume.current = null;
        if (holdRef.current) {
          advanceOnPlay.current = true;
          setPlaying(false);
        } else if (index < last) {
          goTo(index + 1);
        } else {
          ended.current = true;
          setPlaying(false);
        }
      },
    });
  }, [playing, chapter, key, sentences, muted, synth, speed, index, last, goTo]);

  const play = useCallback(() => {
    if (advanceOnPlay.current) {
      advanceOnPlay.current = false;
      if (index < last) goTo(index + 1);
      else if (last > 0) goTo(0);
    } else if (ended.current && index === last && last > 0) goTo(0);
    ended.current = false;
    setPlaying(true);
  }, [index, last, goTo]);
  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => (playing ? pause() : play()), [playing, pause, play]);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  const toggleSpeed = useCallback(() => setSpeed((s) => (s === 1 ? 1.5 : 1)), []);

  const toggleRef = useRef(toggle);
  useEffect(() => {
    toggleRef.current = toggle;
  }, [toggle]);

  useEffect(() => {
    let lastPointerDown: EventTarget | null = null;
    let swallowKeyUp = false;
    const onPointerDown = (e: PointerEvent) => {
      lastPointerDown = e.target;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab") lastPointerDown = null; // focus moves by keyboard from here on
      if (!isSpace(e) || suspendedRef.current || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (ownsSpaceKey(e.target, lastPointerDown)) return;
      // No page scroll, and no click on a mouse-focused button (Chrome clicks on keydown's default,
      // Firefox on keyup's, so both are cancelled).
      e.preventDefault();
      swallowKeyUp = true;
      if (!e.repeat) toggleRef.current();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!isSpace(e) || !swallowKeyUp) return;
      swallowKeyUp = false;
      e.preventDefault();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  const caption =
    playing && chapter && cursor?.key === key
      ? { chapterId: chapter.id, sentences, current: cursor.sentence, twistFrom }
      : null;

  return {
    playing: playing && chapter !== undefined,
    muted: muted || speech === "unavailable",
    speed,
    speech,
    caption,
    play,
    pause,
    toggle,
    toggleMute,
    toggleSpeed,
  };
}
