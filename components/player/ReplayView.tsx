"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Replay } from "@/lib/replay/schema";
import { VerdictsProvider, useVerdicts } from "@/lib/player/verdicts";
import { ChapterCard } from "./ChapterCard";
import { ChapterRail } from "./ChapterRail";
import { hunkElementId } from "./DiffViewer";
import { MapSlot } from "./MapSlot";
import { PlayerHeader } from "./PlayerHeader";
import { VerdictBar } from "./VerdictBar";
import { VerdictTally } from "./VerdictTally";

/** True when a key press belongs to a text field (or other control) rather than to the player. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** The player for a loaded replay: header, chapter rail, chapter card, map slot and controls. */
export function ReplayView({ replay }: { replay: Replay }) {
  return (
    <VerdictsProvider replayId={replay.id}>
      <PlayerShell replay={replay} />
    </VerdictsProvider>
  );
}

function PlayerShell({ replay }: { replay: Replay }) {
  const chapters = useMemo(() => [...replay.chapters].sort((a, b) => a.order - b.order), [replay.chapters]);
  const last = chapters.length - 1;
  const [index, setIndex] = useState(0);
  const [flashHunkId, setFlashHunkId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { verdicts, approve, reject, clear } = useVerdicts();

  const goTo = useCallback((i: number) => setIndex(Math.max(0, Math.min(last, i))), [last]);
  const step = useCallback((delta: number) => setIndex((i) => Math.max(0, Math.min(last, i + delta))), [last]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isTyping(e.target)) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  // A new chapter starts at the top of the card.
  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
    setFlashHunkId(null);
  }, [index]);

  useEffect(() => {
    if (!flashHunkId) return;
    const t = window.setTimeout(() => setFlashHunkId(null), 1500);
    return () => window.clearTimeout(t);
  }, [flashHunkId]);

  const jumpToHunk = useCallback((hunkId: string) => {
    document.getElementById(hunkElementId(hunkId))?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setFlashHunkId(hunkId);
  }, []);

  const chapter = chapters[index];

  if (!chapter) {
    return (
      <div className="flex min-h-dvh flex-col">
        <PlayerHeader replay={replay} />
        <div className="grid flex-1 place-items-center p-8 text-center">
          <div>
            <p className="text-5xl" aria-hidden>
              🧺
            </p>
            <p className="mt-4 text-xl font-bold">Nothing to replay</p>
            <p className="mt-1 text-dim">This PR only changes filler, like lockfiles and generated files.</p>
            <Link href="/" className="mt-6 inline-block font-semibold text-replay hover:underline">
              Try another PR →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const verdict = verdicts[chapter.id];

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden">
      <PlayerHeader replay={replay} />
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)_260px] xl:grid-cols-[320px_minmax(0,1fr)_300px]">
        <div className="flex min-h-0 flex-col border-line lg:border-r">
          <ChapterRail
            replay={replay}
            chapters={chapters}
            currentIndex={index}
            verdicts={verdicts}
            onSelect={goTo}
          />
        </div>

        <main className="flex min-h-0 min-w-0 flex-col">
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
            <ChapterCard
              key={chapter.id}
              replay={replay}
              chapter={chapter}
              total={chapters.length}
              verdict={verdict}
              flashHunkId={flashHunkId}
              onJumpToHunk={jumpToHunk}
            />
          </div>

          <div className="sticky bottom-0 flex items-center gap-4 border-t border-line bg-ink/95 px-6 py-3 backdrop-blur">
            <button
              type="button"
              onClick={() => step(-1)}
              disabled={index === 0}
              className="h-10 shrink-0 rounded-xl border border-line px-4 text-sm font-semibold transition enabled:hover:border-chalk/40 enabled:hover:bg-raised disabled:cursor-not-allowed disabled:opacity-30"
            >
              <span aria-hidden>← </span>Prev
            </button>
            <div className="flex min-w-0 flex-1 justify-center">
              <VerdictBar
                key={chapter.id}
                verdict={verdict}
                onApprove={() => approve(chapter.id)}
                onReject={(reason) => reject(chapter.id, reason)}
                onClear={() => clear(chapter.id)}
              />
            </div>
            <span className="hidden shrink-0 font-mono text-xs text-dim tabular-nums xl:inline" aria-live="polite">
              {index + 1} / {chapters.length}
            </span>
            <button
              type="button"
              onClick={() => step(1)}
              disabled={index === last}
              className="h-10 shrink-0 rounded-xl bg-chalk px-4 text-sm font-bold text-ink transition enabled:hover:bg-white disabled:cursor-not-allowed disabled:opacity-30"
            >
              Next<span aria-hidden> →</span>
            </button>
          </div>
        </main>

        <div className="flex min-h-0 flex-col border-line lg:border-l">
          <MapSlot replay={replay} chapters={chapters} currentIndex={index} />
          <VerdictTally chapters={chapters} verdicts={verdicts} currentIndex={index} onSelect={goTo} />
        </div>
      </div>
    </div>
  );
}
