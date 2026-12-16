"use client";

import { Fragment, useLayoutEffect, useRef } from "react";
import type { Caption } from "@/lib/player/playback";
import type { Tone } from "@/lib/player/tone";

/**
 * Subtitles for Play mode, floating over the bottom of the chapter card: the chapter's narration
 * with the sentence being read lit up, and the plot twist (when there is one) in red.
 *
 * - The box itself isn't a live region (the narrator already speaks it). When there's no voice
 *   (`announce`: muted, or no speechSynthesis), the sentence being read is mirrored into a hidden
 *   polite live region instead, so screen reader users still follow along.
 * - From lg up it sits over the card's end, just above the bottom bar. Below lg (`overBar`) the
 *   player renders it inside its sticky bottom bar, anchored to the bar's top edge, so it rides
 *   along with the bar however far the page is scrolled (a sticky box couldn't rise above its own
 *   container, under the header and the rail). Phones show only the sentence being read, so the
 *   box stays short enough to leave the card readable.
 * - The box lets clicks and the wheel through to the card under it, and reports its height
 *   (`onHeight`, 0 when hidden) so the card can pad its end clear of it.
 */
export function Captions({
  caption,
  tone,
  announce = false,
  onHeight,
  overBar = false,
}: {
  caption: Caption | null;
  tone: Tone;
  announce?: boolean;
  onHeight?: (px: number) => void;
  /** Rendered inside the bottom bar (below lg): float just above it. */
  overBar?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const shown = caption !== null;

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!onHeight) return;
    if (!el) {
      onHeight(0);
      return;
    }
    const report = () => onHeight(el.offsetHeight);
    report();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(report);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      onHeight(0);
    };
  }, [shown, onHeight]);

  return (
    <>
      {/* Present before Play starts, so the first sentence is announced too. */}
      <p className="sr-only" aria-live="polite" data-testid="caption-live">
        {announce && caption ? caption.sentences[caption.current] : ""}
      </p>
      {caption ? (
        <div
          ref={boxRef}
          className={`pointer-events-none z-20 flex justify-center px-4 pb-4 ${
            overBar ? "absolute inset-x-0 bottom-full" : "sticky bottom-20 max-sm:bottom-30 lg:absolute lg:inset-x-0 lg:bottom-0 lg:px-8 lg:pb-5"
          }`}
        >
          <div
            key={`${caption.chapterId}:${tone}`}
            data-testid="captions"
            className="w-full max-w-3xl rounded-2xl border border-white/10 bg-[#07080c]/90 px-6 py-4 shadow-[0_18px_60px_rgb(0_0_0/0.6)] backdrop-blur-md motion-safe:animate-rise max-sm:px-4 max-sm:py-3"
          >
            <p className="flex items-center gap-2 text-[10px] font-black tracking-[0.3em] text-replay uppercase">
              <span aria-hidden className="size-1.5 rounded-full bg-replay motion-safe:animate-pulse" />
              Narrator · {tone}
            </p>
            <p className="mt-1.5 text-[17px] leading-relaxed font-semibold text-pretty max-sm:text-base">
              {caption.sentences.map((sentence, i) => {
                // The plot twist ("Plot twist!" and its text) reads in red, the rest in white.
                const twist = i >= caption.twistFrom;
                const shade =
                  i === caption.current
                    ? twist
                      ? "text-replay"
                      : "text-white"
                    : i < caption.current
                      ? twist
                        ? "text-replay/60"
                        : "text-chalk/45"
                      : twist
                        ? "text-replay/45"
                        : "text-chalk/30";
                return (
                  <Fragment key={i}>
                    {i > 0 ? " " : null}
                    <span
                      data-testid="caption-sentence"
                      data-plot-twist={twist || undefined}
                      aria-current={i === caption.current ? "true" : undefined}
                      className={`transition-colors duration-300 ${twist ? "font-black" : ""} ${shade} ${
                        i === caption.current ? "" : "max-sm:hidden"
                      }`}
                    >
                      {sentence}
                    </span>
                  </Fragment>
                );
              })}
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
