"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Credits } from "@/components/credits/Credits";
import { NextOrFinishButton } from "@/components/credits/NextOrFinishButton";
import { useReplayClock } from "@/lib/credits/clock";
import type { Replay } from "@/lib/replay/schema";
import { VerdictsProvider, useVerdicts } from "@/lib/player/verdicts";
import { ToneProvider, chapterTitles, useTone } from "@/lib/player/tone";
import { usePlayback } from "@/lib/player/playback";
import { useWideLayout } from "@/lib/player/wideLayout";
import { Captions } from "./Captions";
import { BarPlayToggle, PlayControls } from "./PlayControls";
import { ToneToggle } from "./ToneToggle";
import { ChapterCard } from "./ChapterCard";
import { ChapterRail } from "./ChapterRail";
import { hunkElementId, plotTwistLineId } from "./DiffViewer";
import { MapSlot } from "./MapSlot";
import { PlayerHeader } from "./PlayerHeader";
import { VerdictBar } from "./VerdictBar";
import { VerdictTally } from "./VerdictTally";

/**
 * True when ←/→ belong to the focused element rather than to the player: a text field, anything
 * in a form (the reject form's buttons, so a half-typed reason isn't thrown away), or a diff that
 * scrolls sideways.
 */
function ownsArrowKeys(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  if (target.closest("form")) return true;
  const scroller = target.closest<HTMLElement>("[data-diff-scroll]");
  return scroller !== null && scroller.scrollWidth > scroller.clientWidth;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Below lg, room kept above the bar for the captions: the tallest preloaded sentence is 111 px at 320. */
const PHONE_CAPTION_ROOM = 120;

/** The player for a loaded replay: header, chapter rail, chapter card, map slot and controls. */
export function ReplayView({ replay }: { replay: Replay }) {
  return (
    <VerdictsProvider replayId={replay.id}>
      <ToneProvider>
        <PlayerShell replay={replay} />
      </ToneProvider>
    </VerdictsProvider>
  );
}

function PlayerShell({ replay }: { replay: Replay }) {
  const chapters = useMemo(() => [...replay.chapters].sort((a, b) => a.order - b.order), [replay.chapters]);
  const last = chapters.length - 1;
  const [index, setIndex] = useState(0);
  const [flashHunkId, setFlashHunkId] = useState<string | null>(null);
  /** Height of the captions box floating over the card's end, 0 when hidden. */
  const [captionSpace, setCaptionSpace] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  /** The chapter whose title has been cleared of the captions below lg since they appeared. */
  const titleClearedFor = useRef<number | null>(null);
  const { verdicts, approve, reject, clear } = useVerdicts();
  const [rollingCredits, setRollingCredits] = useState(false);
  useReplayClock(replay.id);

  const goTo = useCallback((i: number) => setIndex(Math.max(0, Math.min(last, i))), [last]);
  const step = useCallback((delta: number) => setIndex((i) => Math.max(0, Math.min(last, i + delta))), [last]);
  // The reject reason form is open: Play pauses and won't move on by itself (that would remount
  // the form and lose the half-typed reason).
  const [rejecting, setRejecting] = useState(false);
  // Play mode (▶, mute, speed, captions, Space) and the Serious/Funny tone. Any chapter change
  // while playing cancels the narration and carries on from the new chapter. The Credits screen
  // suspends it: no narration or Space toggle behind the credits.
  const playback = usePlayback({ chapters, index, goTo, hold: rejecting, suspended: rollingCredits });
  const { tone } = useTone();
  // From lg up the map fills the right-hand column. Below lg that column stacks under the whole
  // diff, so the map moves into the chapter card instead, ahead of the diff.
  const wide = useWideLayout();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || ownsArrowKeys(e.target)) return;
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

  // A new chapter starts at the top of the card. From lg up the card scrolls in its own column.
  // Below lg the page scrolls instead, so bring the card's top back if the reader is past it.
  // (Don't pick one by comparing scrollHeight with clientHeight: the card's rise animation
  // overflows by a few pixels, so the column always looks scrollable.)
  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
    const main = mainRef.current;
    if (main && main.getBoundingClientRect().top < 0) main.scrollIntoView?.({ block: "start" });
    setFlashHunkId(null);
  }, [index]);

  // Below lg the captions hang off the bar's top edge. When Play starts (or reaches a chapter) with
  // the chapter title just above the bar, as in the first view at 320x640, they would cover it:
  // scroll the page just enough for the title to clear the tallest caption, never past the
  // title's own top. Once per chapter while the captions show, so it never fights the reader.
  useEffect(() => {
    if (wide || captionSpace === 0) {
      titleClearedFor.current = null;
      return;
    }
    if (titleClearedFor.current === index) return;
    titleClearedFor.current = index;
    const title = mainRef.current?.querySelector("h2")?.getBoundingClientRect();
    const barTop = barRef.current?.getBoundingClientRect().top;
    if (!title || barTop === undefined || title.top <= 0 || title.top >= barTop) return;
    const gap = 8;
    const by = Math.min(title.bottom + gap - (barTop - Math.max(captionSpace, PHONE_CAPTION_ROOM)), title.top - gap);
    if (by > 0) window.scrollBy({ top: by, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [wide, captionSpace, index]);

  useEffect(() => {
    if (!flashHunkId) return;
    const t = window.setTimeout(() => setFlashHunkId(null), 1500);
    return () => window.clearTimeout(t);
  }, [flashHunkId]);

  // "Show me the hunk": straight to the plot twist's own line when it names one, else the hunk.
  const jumpToHunk = useCallback((hunkId: string) => {
    const target = document.getElementById(plotTwistLineId(hunkId)) ?? document.getElementById(hunkElementId(hunkId));
    target?.scrollIntoView?.({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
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

  if (rollingCredits) return <Credits replay={replay} chapters={chapters} onBack={() => setRollingCredits(false)} />;

  const verdict = verdicts[chapter.id];
  const map = <MapSlot replay={replay} chapters={chapters} currentIndex={index} inline={!wide} />;
  // From lg up the captions float over the card's end. Below lg they ride on top of the sticky bar.
  const captions = (
    <Captions caption={playback.caption} tone={tone} announce={playback.muted} onHeight={setCaptionSpace} overBar={!wide} />
  );

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden">
      <PlayerHeader replay={replay}>
        <ToneToggle />
        <PlayControls playback={playback} />
      </PlayerHeader>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)_300px] xl:grid-cols-[270px_minmax(0,1fr)_360px] 2xl:grid-cols-[300px_minmax(0,1fr)_440px]">
        <div className="flex min-h-0 flex-col border-line lg:border-r">
          <ChapterRail
            replay={replay}
            chapters={chapters}
            currentIndex={index}
            verdicts={verdicts}
            onSelect={goTo}
          />
        </div>

        <main ref={mainRef} className="flex min-h-0 min-w-0 flex-col">
          <div className="relative flex min-h-0 flex-1 flex-col">
            {/* The captions float over the card's end: pad it so it can scroll clear. */}
            <div
              ref={scrollRef}
              data-testid="card-scroll"
              className="min-h-0 flex-1 overflow-y-auto pb-(--caption-space)"
              style={captionSpace > 0 ? ({ "--caption-space": `${captionSpace}px` } as CSSProperties) : undefined}
            >
              {/* A plot twist arrives with a red flash over the whole player (once per visit). */}
              {chapter.risk.plotTwist ? (
                <div
                  key={`flash-${chapter.id}`}
                  aria-hidden
                  data-testid="plot-twist-flash"
                  className="pointer-events-none fixed inset-0 z-30 motion-safe:animate-flash"
                />
              ) : null}
              {/* Not keyed by chapter: the card keys its own intro and diff, so the map it holds
                  below lg stays mounted and glides from chapter to chapter. */}
              <ChapterCard
                replay={replay}
                chapter={chapter}
                total={chapters.length}
                verdict={verdict}
                flashHunkId={flashHunkId}
                onJumpToHunk={jumpToHunk}
                beforeDiff={wide ? null : map}
              />
            </div>
            {wide ? captions : null}
          </div>

          {/* One row from sm up. Below sm the verdict controls get the top row to themselves, and
              Prev, the chapter counter, ▶/⏸ and Next share the row under it. Below lg the page
              scrolls under the bar, so it stacks over the diff's own layers (the plot twist frame
              is z-20), the captions hang off its top edge, and it carries its own ▶/⏸ (the
              header's scrolls away, and phones have no Space key). */}
          <div
            ref={barRef}
            data-testid="player-bar"
            className="sticky bottom-0 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 border-t border-line bg-ink/95 px-4 py-2 backdrop-blur max-lg:z-20 sm:flex sm:gap-4 sm:px-6 sm:py-3"
          >
            {wide ? null : captions}
            {/* aria-disabled, not disabled: a disabled button drops keyboard focus to <body>. */}
            <button
              type="button"
              onClick={() => index > 0 && step(-1)}
              aria-disabled={index === 0}
              className="h-10 shrink-0 rounded-xl border border-line px-4 text-sm font-semibold transition not-aria-disabled:hover:border-chalk/40 not-aria-disabled:hover:bg-raised aria-disabled:cursor-not-allowed aria-disabled:opacity-30 max-sm:col-start-1 max-sm:row-start-2"
            >
              <span aria-hidden>← </span>Prev
            </button>
            <div className="flex min-w-0 flex-1 justify-center max-sm:col-span-full max-sm:row-start-1">
              <VerdictBar
                key={chapter.id}
                verdict={verdict}
                onApprove={() => approve(chapter.id)}
                onReject={(reason) => reject(chapter.id, reason)}
                onClear={() => clear(chapter.id)}
                onEditingChange={setRejecting}
              />
            </div>
            <span
              className="hidden shrink-0 font-mono text-xs text-dim tabular-nums max-sm:col-start-2 max-sm:row-start-2 max-sm:block max-sm:text-center xl:inline"
              aria-hidden
            >
              {index + 1} / {chapters.length}
            </span>
            <p role="status" data-testid="chapter-announcer" className="sr-only">
              Chapter {index + 1} of {chapters.length}: {chapterTitles(chapter, tone).main}
            </p>
            {wide ? null : <BarPlayToggle playback={playback} className="max-sm:col-start-3 max-sm:row-start-2" />}
            <NextOrFinishButton
              isLast={index === last}
              onNext={() => step(1)}
              onFinish={() => setRollingCredits(true)}
              className="max-sm:col-start-4 max-sm:row-start-2"
            />
          </div>
        </main>

        <div className="flex min-h-0 flex-col border-line lg:border-l">
          {wide ? map : null}
          <VerdictTally
            chapters={chapters}
            verdicts={verdicts}
            currentIndex={index}
            onSelect={goTo}
            onFinish={() => setRollingCredits(true)}
          />
        </div>
      </div>
    </div>
  );
}
