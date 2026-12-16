"use client";

import { useEffect, useRef } from "react";
import type { Chapter, Replay } from "@/lib/replay/schema";
import { chapterNumber, coverageLabel, coveragePercent, plotTwistLabel, pluralize } from "@/lib/player/format";
import type { Verdict, Verdicts } from "@/lib/player/verdicts";
import { chapterTitles, useTone, type Tone } from "@/lib/player/tone";
import { IntentIcon, RiskBadge, VerdictMark } from "./badges";

function tooltip(chapter: Chapter, tone: Tone, verdict: Verdict | undefined): string {
  const base = `Chapter ${chapter.order}: ${chapterTitles(chapter, tone).main}`;
  if (!verdict) return base;
  if (verdict.status === "approved") return `${base}\n✅ Approved`;
  return `${base}\n❌ Rejected: ${verdict.reason ?? ""}`;
}

function CoverageMeter({ replay }: { replay: Replay }) {
  const pct = coveragePercent(replay.stats);
  const fillerFiles = replay.filler.files.length;
  // Below lg it's one row (label, bar, percentage), so the chapter card starts higher.
  return (
    <div className="border-b border-line px-5 py-4 max-lg:grid max-lg:grid-cols-[auto_minmax(0,1fr)_auto] max-lg:items-center max-lg:gap-3 max-lg:py-3">
      <div className="flex items-baseline justify-between max-lg:contents">
        <span className="text-[11px] font-bold tracking-widest text-dim uppercase">Coverage</span>
        <span className={`font-mono text-lg font-black ${pct === 100 ? "text-ok" : "text-warn"}`}>{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Lines covered by chapters"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-line max-lg:col-start-2 max-lg:row-start-1 max-lg:mt-0"
      >
        <div
          className={`h-full rounded-full ${pct === 100 ? "bg-ok shadow-[0_0_10px_rgb(61_220_151/0.6)]" : "bg-warn"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {/* Below lg the header's "lines → chapters" and "filler lines skipped" already say this. */}
      <p data-testid="coverage" className="mt-2 text-xs text-chalk/80 max-lg:hidden">
        {coverageLabel(replay.stats)}
      </p>
      {fillerFiles > 0 ? (
        <p className="mt-0.5 text-[11px] text-dim max-lg:hidden" title={replay.filler.files.join("\n")}>
          + {pluralize(fillerFiles, "filler file")} skipped ({pluralize(replay.filler.lines, "line")})
        </p>
      ) : null}
    </div>
  );
}

export function ChapterRail({
  replay,
  chapters,
  currentIndex,
  verdicts,
  onSelect,
}: {
  replay: Replay;
  chapters: Chapter[];
  currentIndex: number;
  verdicts: Verdicts;
  onSelect: (index: number) => void;
}) {
  const { tone } = useTone();
  const listRef = useRef<HTMLOListElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  // Keep the current chapter in view when it changes (Next, ←/→, Play). Only the rail's own list
  // scrolls, never the page. From lg up the list is a column that scrolls down; below lg it's a
  // strip that scrolls sideways (and isn't height-bound, so only the sideways check fires there).
  useEffect(() => {
    const list = listRef.current;
    const item = activeRef.current;
    if (!list || !item) return;
    const box = list.getBoundingClientRect();
    const at = item.getBoundingClientRect();
    const margin = 8;
    let dy = 0;
    if (at.top < box.top + margin) dy = at.top - box.top - margin;
    else if (at.bottom > box.bottom - margin) dy = at.bottom - box.bottom + margin;
    let dx = 0;
    if (at.left < box.left + margin) dx = at.left - box.left - margin;
    else if (at.right > box.right - margin) dx = at.right - box.right + margin;
    if (dy === 0 && dx === 0) return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo?.({
      ...(dy !== 0 && { top: list.scrollTop + dy }),
      ...(dx !== 0 && { left: list.scrollLeft + dx }),
      behavior: reduce ? "auto" : "smooth",
    });
  }, [currentIndex]);

  return (
    <nav aria-label="Chapters" className="flex min-h-0 flex-1 flex-col bg-panel/40">
      <CoverageMeter replay={replay} />
      {/* Below lg: a strip of compact chapter cards that scrolls sideways, so the chapter card
          (and the bottom bar) start in the first screen. From lg up: the full list, scrolling down. */}
      <ol
        ref={listRef}
        data-testid="rail-list"
        className="flex min-h-0 flex-1 gap-2 overflow-x-auto overflow-y-hidden px-3 py-2.5 [scrollbar-width:thin] lg:block lg:space-y-1 lg:overflow-y-auto lg:p-3"
      >
        {chapters.map((chapter, i) => {
          const active = i === currentIndex;
          const verdict = verdicts[chapter.id];
          const titles = chapterTitles(chapter, tone);
          const twist = plotTwistLabel(chapters, chapter.id);
          return (
            <li
              key={chapter.id}
              data-testid="rail-chapter"
              data-chapter-id={chapter.id}
              className="max-lg:w-64 max-lg:shrink-0"
            >
              <button
                ref={active ? activeRef : undefined}
                type="button"
                onClick={() => onSelect(i)}
                aria-current={active ? "step" : undefined}
                title={tooltip(chapter, tone, verdict)}
                className={`group relative flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors max-lg:h-full ${
                  active
                    ? "border-replay/50 bg-raised shadow-[inset_3px_0_0_var(--color-replay)]"
                    : chapter.unsorted
                      ? "border-dashed border-line hover:bg-raised/60"
                      : "border-transparent hover:bg-raised/60"
                }`}
              >
                <span
                  className={`mt-0.5 font-mono text-sm font-black tabular-nums ${active ? "text-replay" : "text-dim"}`}
                >
                  {chapterNumber(chapter.order)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-start gap-2">
                    <IntentIcon chapter={chapter} className="mt-px text-base" />
                    <span
                      data-testid="rail-title"
                      className={`text-sm leading-snug font-semibold max-lg:line-clamp-2 ${active ? "text-chalk" : "text-chalk/85"} ${
                        chapter.unsorted ? "italic" : ""
                      }`}
                    >
                      {titles.main}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-dim italic max-lg:hidden">{titles.alt}</span>
                  <span className="mt-1.5 flex items-center gap-2">
                    <RiskBadge level={chapter.risk.level} />
                    {twist ? (
                      <span data-testid="rail-plot-twist" role="img" aria-label={twist} title={twist} className="text-sm leading-none">
                        💥
                      </span>
                    ) : null}
                    {chapter.unsorted ? (
                      <span className="text-[10px] font-bold tracking-wider text-warn uppercase">Unsorted</span>
                    ) : null}
                    <span className="text-[11px] text-dim max-lg:whitespace-nowrap">{pluralize(chapter.hunkIds.length, "hunk")}</span>
                  </span>
                </span>
                <VerdictMark verdict={verdict} className="mt-0.5 shrink-0 text-sm" />
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
