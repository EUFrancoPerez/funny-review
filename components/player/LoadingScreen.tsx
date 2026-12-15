"use client";

import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";

export const PLANNING_LINES = [
  "Reading every hunk so you don't have to…",
  "Sorting the mess into chapters…",
  "Putting the chapters in build order…",
  "Looking for plot twists…",
  "Writing the narration…",
  "Warming up the projector…",
] as const;

export const PLANNING_LINE_MS = 2000;

/** Shown while the planner works: rotating progress copy and an equalizer, never a blank page. */
export function LoadingScreen({ label }: { label: string }) {
  const [line, setLine] = useState(0);

  useEffect(() => {
    const t = window.setInterval(() => setLine((i) => (i + 1) % PLANNING_LINES.length), PLANNING_LINE_MS);
    return () => window.clearInterval(t);
  }, []);

  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-6">
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 size-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-replay/10 blur-3xl"
      />
      <Logo className="absolute top-6 left-6 text-sm" />
      <div className="relative flex flex-col items-center text-center" role="status" aria-live="polite">
        <div aria-hidden className="flex h-14 items-end gap-1.5">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className="h-full w-2.5 origin-bottom rounded-full bg-replay motion-safe:animate-eq"
              style={{ animationDelay: `${i * 0.14}s` }}
            />
          ))}
        </div>
        <p className="mt-8 text-xs font-bold tracking-[0.3em] text-dim uppercase">Planning your replay</p>
        <p className="mt-2 font-mono text-sm text-chalk/70">{label}</p>
        <p
          key={line}
          data-testid="planning-line"
          className="mt-6 min-h-9 text-2xl font-bold tracking-tight text-chalk motion-safe:animate-rise"
        >
          {PLANNING_LINES[line]}
        </p>
        <p className="mt-6 text-sm text-dim">Big PRs take up to half a minute. Worth it.</p>
      </div>
    </main>
  );
}
