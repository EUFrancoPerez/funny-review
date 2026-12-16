"use client";

import type { Playback } from "@/lib/player/playback";

/** Below lg the header controls are the main touch targets: 40 px tall. */
const ROUND = "grid h-9 shrink-0 place-items-center rounded-full border text-sm font-bold transition max-lg:h-10";

/** Little equalizer shown on the Pause button while the narrator talks. */
function Eq() {
  return (
    <span aria-hidden className="flex h-3.5 items-end gap-[2px]">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-full w-[3px] origin-bottom rounded-full bg-current motion-safe:animate-eq motion-reduce:h-2/3"
          style={{ animationDelay: `${i * 0.18}s` }}
        />
      ))}
    </span>
  );
}

/**
 * ▶ Play / ⏸ Pause, mute and 1× / 1.5× speed, as one compact group. Each button either changes
 * its name (Play ⇄ Pause) or is a toggle with a fixed name (Mute narration, `aria-pressed`), never
 * both, so screen readers don't announce "Pause, pressed".
 */
export function PlayControls({ playback }: { playback: Playback }) {
  const { playing, muted, speed, speech } = playback;
  const noSpeech = speech === "unavailable";

  return (
    <div role="group" aria-label="Play mode" className="flex shrink-0 items-center gap-1.5" data-testid="play-controls">
      <button
        type="button"
        onClick={playback.toggle}
        aria-keyshortcuts="Space"
        title={playing ? "Pause (Space)" : "Play the replay with narration (Space)"}
        className={`inline-flex h-9 min-w-[6.5rem] shrink-0 items-center max-lg:h-10 max-sm:min-w-[5.5rem] justify-center gap-2 rounded-full px-4 text-sm font-black tracking-wide transition focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none ${
          playing
            ? "bg-chalk text-ink hover:bg-white"
            : "bg-replay text-white shadow-[0_0_22px_rgb(255_77_109/0.45)] hover:brightness-110"
        }`}
      >
        {playing ? (
          <>
            <Eq />
            Pause
          </>
        ) : (
          <>
            <span aria-hidden className="text-xs">
              ▶
            </span>
            Play
          </>
        )}
      </button>
      {/* aria-disabled, not disabled: the tooltip still explains why, and focus isn't dropped. */}
      <button
        type="button"
        onClick={() => !noSpeech && playback.toggleMute()}
        aria-pressed={noSpeech ? undefined : muted}
        aria-disabled={noSpeech}
        aria-label={noSpeech ? "Narration voice unavailable" : "Mute narration"}
        title={noSpeech ? "This browser can't speak. Play still runs with captions." : muted ? "Unmute narration" : "Mute narration"}
        data-testid="mute-button"
        className={`${ROUND} w-9 max-lg:w-10 ${
          noSpeech
            ? "cursor-not-allowed border-line text-dim/60"
            : muted
              ? "border-warn/50 bg-warn/10 text-warn hover:bg-warn/15"
              : "border-line text-chalk hover:border-chalk/40 hover:bg-raised"
        }`}
      >
        <span aria-hidden className={noSpeech ? "opacity-50 grayscale" : ""}>
          {muted ? "🔇" : "🔊"}
        </span>
      </button>
      <button
        type="button"
        onClick={playback.toggleSpeed}
        aria-label={`Speed ${speed}×`}
        title={speed === 1 ? "Switch to 1.5× speed" : "Back to 1× speed"}
        data-testid="speed-button"
        className={`${ROUND} w-12 font-mono text-xs ${
          speed === 1 ? "border-line text-chalk hover:border-chalk/40 hover:bg-raised" : "border-info/50 bg-info/10 text-info"
        }`}
      >
        {speed}×
      </button>
    </div>
  );
}

/**
 * The round ▶ / ⏸ button in the bottom bar, for phones and tablets (the player renders it below lg
 * only). Below lg the header scrolls away with the page and phones have no Space key, so without
 * it a reader scrolled down the diff had no way to pause. 40 px, icon only; its name ("Play the
 * replay" ⇄ "Pause the replay") differs from the header's Play/Pause so the two aren't confused.
 */
export function BarPlayToggle({ playback, className = "" }: { playback: Playback; className?: string }) {
  const { playing } = playback;
  const label = playing ? "Pause the replay" : "Play the replay";
  return (
    <button
      type="button"
      onClick={playback.toggle}
      aria-label={label}
      title={label}
      data-testid="bar-play-toggle"
      className={`grid size-10 shrink-0 place-items-center rounded-full transition focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none ${
        playing ? "bg-chalk text-ink" : "bg-replay text-white shadow-[0_0_18px_rgb(255_77_109/0.45)]"
      } ${className}`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
        {playing ? (
          <path d="M4 2.5h2.75v11H4zM9.25 2.5H12v11H9.25z" />
        ) : (
          <path d="M5 2.4v11.2a.6.6 0 0 0 .92.5l8.4-5.6a.6.6 0 0 0 0-1L5.92 1.9A.6.6 0 0 0 5 2.4z" />
        )}
      </svg>
    </button>
  );
}
