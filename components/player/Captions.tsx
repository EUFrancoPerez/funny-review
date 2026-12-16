"use client";

import { Fragment } from "react";
import type { Caption } from "@/lib/player/playback";
import type { Tone } from "@/lib/player/tone";

/**
 * Subtitles for Play mode, floating over the bottom of the chapter card: the chapter's narration
 * with the sentence being read lit up. Not a live region: the narrator already speaks it.
 */
export function Captions({ caption, tone }: { caption: Caption | null; tone: Tone }) {
  if (!caption) return null;
  return (
    <div className="pointer-events-none sticky bottom-20 z-20 flex justify-center px-4 pb-4 lg:absolute lg:inset-x-0 lg:bottom-0 lg:px-8 lg:pb-5">
      <div
        key={`${caption.chapterId}:${tone}`}
        data-testid="captions"
        className="pointer-events-auto w-full max-w-3xl rounded-2xl border border-white/10 bg-[#07080c]/90 px-6 py-4 shadow-[0_18px_60px_rgb(0_0_0/0.6)] backdrop-blur-md motion-safe:animate-rise"
      >
        <p className="flex items-center gap-2 text-[10px] font-black tracking-[0.3em] text-replay uppercase">
          <span aria-hidden className="size-1.5 rounded-full bg-replay motion-safe:animate-pulse" />
          Narrator · {tone}
        </p>
        <p className="mt-1.5 text-[17px] leading-relaxed font-semibold text-pretty">
          {caption.sentences.map((sentence, i) => (
            <Fragment key={i}>
              {i > 0 ? " " : null}
              <span
                data-testid="caption-sentence"
                aria-current={i === caption.current ? "true" : undefined}
                className={`transition-colors duration-300 ${
                  i === caption.current ? "text-white" : i < caption.current ? "text-chalk/45" : "text-chalk/30"
                }`}
              >
                {sentence}
              </span>
            </Fragment>
          ))}
        </p>
      </div>
    </div>
  );
}
