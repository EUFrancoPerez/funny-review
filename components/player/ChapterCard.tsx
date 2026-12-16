"use client";

import { Fragment, type ReactNode } from "react";
import type { Chapter, Replay } from "@/lib/replay/schema";
import { chapterIcon, plotTwistLabel } from "@/lib/player/format";
import type { Verdict } from "@/lib/player/verdicts";
import { chapterTitles, useTone } from "@/lib/player/tone";
import { IntentIcon, RiskBadge } from "./badges";
import { DiffViewer } from "./DiffViewer";

function PlotTwist({ replay, chapter, onJump }: { replay: Replay; chapter: Chapter; onJump: (hunkId: string) => void }) {
  const twist = chapter.risk.plotTwist;
  if (!twist) return null;
  // The twist must point at one of this chapter's hunks to be jumpable.
  const hunk = chapter.hunkIds.includes(twist.hunkId) ? replay.hunks.find((h) => h.id === twist.hunkId) : undefined;
  return (
    <aside
      data-testid="plot-twist"
      className="relative overflow-hidden rounded-2xl border border-replay/60 bg-gradient-to-br from-replay/25 via-replay/10 to-transparent p-5 shadow-[0_0_40px_rgb(255_77_109/0.15)]"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-6 -right-4 text-8xl opacity-40 select-none motion-safe:animate-pop"
      >
        💥
      </div>
      <p data-testid="plot-twist-label" className="text-xs font-black tracking-[0.25em] text-replay uppercase">
        {plotTwistLabel(replay.chapters, chapter.id) ?? "Plot twist"}
      </p>
      {/* relative: the text paints over the 💥 where they meet (a short twist fits one line at 1600). */}
      <p className="relative mt-1.5 max-w-3xl text-xl leading-snug font-bold text-balance text-white">{twist.text}</p>
      {hunk ? (
        <button
          type="button"
          onClick={() => onJump(hunk.id)}
          className="mt-3 inline-flex items-center gap-2 rounded-full bg-replay px-4 py-1.5 text-sm font-bold text-white transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none max-lg:min-h-10 max-lg:max-w-full"
        >
          {/* Below lg the file path gives way (truncates) before the label wraps. lg and up keeps
              the original layout. */}
          <span className="max-lg:shrink-0 max-lg:whitespace-nowrap">Show me the hunk</span>{" "}
          <span className="font-mono text-xs font-normal opacity-80 max-lg:min-w-0 max-lg:truncate">{hunk.file}</span>
          <span aria-hidden>↓</span>
        </button>
      ) : null}
    </aside>
  );
}

function VerdictBanner({ verdict }: { verdict: Verdict | undefined }) {
  if (!verdict) return null;
  if (verdict.status === "approved") {
    return (
      <div
        data-testid="chapter-verdict"
        className="flex items-center gap-2 rounded-xl border border-ok/30 bg-ok/10 px-4 py-2.5 text-sm font-semibold text-ok"
      >
        <span aria-hidden>✅</span> Approved. Ship this chapter.
      </div>
    );
  }
  return (
    <div
      data-testid="chapter-verdict"
      className="flex items-start gap-2 rounded-xl border border-replay/40 bg-replay/10 px-4 py-2.5 text-sm"
    >
      <span aria-hidden>❌</span>
      <p className="min-w-0">
        <span className="font-bold text-replay">Rejected: </span>
        {/* Below lg a long URL in the note wraps instead of running out of the box (lg and up as before). */}
        <span data-testid="reject-reason" className="text-chalk max-lg:[overflow-wrap:anywhere]">
          {verdict.reason}
        </span>
      </p>
    </div>
  );
}

export function ChapterCard({
  replay,
  chapter,
  total,
  verdict,
  flashHunkId,
  onJumpToHunk,
  beforeDiff,
}: {
  replay: Replay;
  chapter: Chapter;
  total: number;
  verdict: Verdict | undefined;
  flashHunkId: string | null;
  onJumpToHunk: (hunkId: string) => void;
  /** Shown between the chapter's intro and its diff (the code map, below lg). It stays mounted from chapter to chapter. */
  beforeDiff?: ReactNode;
}) {
  const icon = chapterIcon(chapter);
  const { tone } = useTone();
  const titles = chapterTitles(chapter, tone);
  return (
    <article
      data-testid="chapter-card"
      data-chapter-id={chapter.id}
      aria-labelledby={`chapter-title-${chapter.id}`}
      className="mx-auto max-w-5xl space-y-5 px-4 pt-5 pb-10 sm:px-8 sm:pt-7"
    >
      {/* The intro and the diff are keyed by chapter, so each chapter rises in fresh, while
          `beforeDiff` keeps its place (the map's lights and pan glide instead of starting over). */}
      <div key={`intro-${chapter.id}`} className="space-y-5 motion-safe:animate-rise">
        <header className="space-y-3">
          <div className="flex items-center gap-3 text-xs font-bold tracking-widest text-dim uppercase max-sm:flex-wrap max-sm:gap-y-2">
            <span className="text-replay max-sm:whitespace-nowrap">
              Chapter {chapter.order} of {total}
            </span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1.5">
              <IntentIcon chapter={chapter} /> {icon.label}
            </span>
            <span className="flex-1" />
            <RiskBadge level={chapter.risk.level} size="md" />
          </div>
          <div className="flex items-start gap-4 max-sm:gap-3">
            <span
              aria-hidden
              className={`grid size-14 shrink-0 place-items-center rounded-2xl border text-3xl max-sm:size-11 max-sm:text-2xl ${
                chapter.unsorted ? "border-dashed border-warn/50 bg-warn/5" : "border-line bg-raised"
              }`}
            >
              {icon.emoji}
            </span>
            <div className="min-w-0">
              <h2 id={`chapter-title-${chapter.id}`} className="text-3xl leading-tight font-black tracking-tight text-balance max-sm:text-2xl">
                {titles.main}
              </h2>
              <p data-testid="chapter-alt-title" className="mt-1 text-lg font-semibold text-replay/90 italic">
                {tone === "funny" ? titles.alt : `“${titles.alt}”`}
              </p>
            </div>
          </div>
          {chapter.unsorted ? (
            <p className="rounded-lg border border-dashed border-warn/40 bg-warn/5 px-3 py-2 text-sm text-warn">
              The planner didn&apos;t place these hunks, so they&apos;re collected here. Nothing gets skipped.
            </p>
          ) : null}
          <p data-testid="chapter-why" className="max-w-3xl text-base leading-relaxed text-chalk/85">
            <span className="mr-2 text-xs font-black tracking-widest text-dim uppercase">Why</span>
            {chapter.why}
          </p>
        </header>

        <PlotTwist replay={replay} chapter={chapter} onJump={onJumpToHunk} />
        <VerdictBanner verdict={verdict} />
      </div>
      <Fragment key="before-diff">{beforeDiff}</Fragment>
      <div key={`diff-${chapter.id}`} className="motion-safe:animate-rise">
        <DiffViewer replay={replay} chapter={chapter} flashHunkId={flashHunkId} />
      </div>
    </article>
  );
}
