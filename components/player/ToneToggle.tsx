"use client";

import { useTone, type Tone } from "@/lib/player/tone";

const OPTIONS: { tone: Tone; emoji: string; label: string; active: string }[] = [
  { tone: "serious", emoji: "🧐", label: "Serious", active: "bg-chalk text-ink" },
  { tone: "funny", emoji: "🤡", label: "Funny", active: "bg-warn text-ink shadow-[0_0_16px_rgb(255_181_71/0.4)]" },
];

/** Serious / Funny switch for titles, narration and captions. */
export function ToneToggle() {
  const { tone, setTone } = useTone();
  return (
    <div role="group" aria-label="Tone" className="flex shrink-0 items-center rounded-full border border-line bg-panel p-0.5">
      {OPTIONS.map((o) => {
        const on = tone === o.tone;
        return (
          <button
            key={o.tone}
            type="button"
            onClick={() => setTone(o.tone)}
            aria-pressed={on}
            title={`${o.label} tone`}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-bold transition max-lg:h-10 ${
              on ? o.active : "text-dim hover:text-chalk"
            }`}
          >
            <span aria-hidden className={on ? "" : "opacity-60 grayscale"}>
              {o.emoji}
            </span>
            {/* Emoji only below 2xl, where the header is tight; the name stays for screen readers. */}
            <span className="sr-only 2xl:not-sr-only">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
