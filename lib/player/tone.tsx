"use client";

/**
 * Serious / Funny tone for the whole player: rail and card titles, narration and captions.
 *
 *   const { tone, setTone } = useTone();
 *   const { main, alt } = chapterTitles(chapter, tone); // funny → funnyTitle first, title second
 *   chapter.narration[tone];
 *
 * The choice is kept per tab in sessionStorage (`TONE_STORAGE_KEY`), for every replay. Outside a
 * <ToneProvider>, `useTone()` reads "serious" and `setTone` does nothing, so components that show
 * titles also work on screens that don't offer the toggle.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Chapter } from "@/lib/replay/schema";

export const TONES = ["serious", "funny"] as const;
export type Tone = (typeof TONES)[number];

export const TONE_STORAGE_KEY = "funny-review:tone";

export interface ToneApi {
  tone: Tone;
  setTone: (tone: Tone) => void;
}

function isTone(value: unknown): value is Tone {
  return typeof value === "string" && (TONES as readonly string[]).includes(value);
}

/** The tone saved in this tab, or null. */
export function readStoredTone(): Tone | null {
  try {
    const raw = window.sessionStorage.getItem(TONE_STORAGE_KEY);
    return isTone(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** A chapter's main and secondary title in a tone. */
export function chapterTitles(chapter: Pick<Chapter, "title" | "funnyTitle">, tone: Tone): { main: string; alt: string } {
  return tone === "funny" ? { main: chapter.funnyTitle, alt: chapter.title } : { main: chapter.title, alt: chapter.funnyTitle };
}

const FALLBACK: ToneApi = { tone: "serious", setTone: () => {} };
const ToneContext = createContext<ToneApi>(FALLBACK);

export function ToneProvider({ children }: { children: ReactNode }) {
  // sessionStorage doesn't exist during SSR: start serious, then load the tab's choice.
  const [tone, setToneState] = useState<Tone>("serious");

  useEffect(() => {
    const stored = readStoredTone();
    if (stored) setToneState(stored);
  }, []);

  const setTone = useCallback((next: Tone) => {
    setToneState(next);
    try {
      window.sessionStorage.setItem(TONE_STORAGE_KEY, next);
    } catch {
      // Storage blocked: the tone still applies to this page view.
    }
  }, []);

  const value = useMemo(() => ({ tone, setTone }), [tone, setTone]);
  return <ToneContext value={value}>{children}</ToneContext>;
}

export function useTone(): ToneApi {
  return useContext(ToneContext);
}
