"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { elapsedInReplay, formatDuration } from "@/lib/credits/clock";
import { plotTwists, starringFiles, twistOutcome, twistWarning, type TwistOutcome } from "@/lib/credits/credits";
import { chapterNumber, formatCount } from "@/lib/player/format";
import { useVerdicts } from "@/lib/player/verdicts";
import { useWideLayout } from "@/lib/player/wideLayout";
import { reviewMarkdown } from "@/lib/review/markdown";
import { summarizeVerdicts } from "@/lib/review/verdicts";
import type { Chapter, Replay } from "@/lib/replay/schema";
import { CopyButton } from "./CopyButton";
import { PostReview } from "./PostReview";
import { WorkOrders } from "./WorkOrders";

/** Staggered entrance, like credits rolling in. */
const rise = (step: number): CSSProperties => ({ animationDelay: `${step * 90}ms` });

function BlockTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-4 text-[11px] font-black tracking-[0.35em] text-dim uppercase">
      <span aria-hidden className="h-px flex-1 bg-gradient-to-r from-transparent to-line" />
      {children}
      <span aria-hidden className="h-px flex-1 bg-gradient-to-l from-transparent to-line" />
    </h2>
  );
}

const TILE_TONE = {
  approved: { box: "border-ok/40 bg-ok/[0.07]", count: "text-ok", chip: "border-ok/40 text-ok" },
  rejected: { box: "border-replay/50 bg-replay/[0.08]", count: "text-replay", chip: "border-replay/50 text-replay" },
  notReviewed: { box: "border-line bg-panel/60", count: "text-chalk/70", chip: "border-line text-dim" },
} as const;

function VerdictTile({
  kind,
  mark,
  label,
  chapters,
}: {
  kind: keyof typeof TILE_TONE;
  mark: string;
  label: string;
  chapters: Chapter[];
}) {
  const tone = TILE_TONE[kind];
  return (
    <div data-testid={`tile-${kind}`} className={`rounded-2xl border px-5 py-4 ${tone.box}`}>
      <div className="flex items-center gap-3">
        <span aria-hidden className="text-2xl">
          {mark}
        </span>
        <span data-testid={`count-${kind}`} className={`text-4xl leading-none font-black tabular-nums ${tone.count}`}>
          {chapters.length}
        </span>
        <span className="text-sm font-bold text-chalk/90">{label}</span>
      </div>
      <ul className="mt-3 flex min-h-6 flex-wrap gap-1.5" aria-label={`${label} chapters`}>
        {chapters.length === 0 ? <li className="text-xs text-dim">None</li> : null}
        {chapters.map((c) => (
          <li
            key={c.id}
            title={`Chapter ${c.order}: ${c.title}`}
            className={`rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold ${tone.chip}`}
          >
            {chapterNumber(c.order)}
          </li>
        ))}
      </ul>
    </div>
  );
}

const TWIST_OUTCOME: Record<TwistOutcome, { mark: string; label: string; chip: string }> = {
  caught: { mark: "❌", label: "Caught", chip: "border-ok/40 bg-ok/10 text-ok" },
  approvedAnyway: { mark: "✅", label: "Approved anyway", chip: "border-warn/50 bg-warn/10 text-warn" },
  notReviewed: { mark: "⏭", label: "Not reviewed", chip: "border-line bg-panel/60 text-dim" },
};

function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf("/");
  return at === -1 ? { dir: "", name: path } : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
}

/**
 * The end screen: the PR's author and the time spent, verdict summary, "Starring", plot twists
 * (with what the reviewer did about each), next to the actions that turn verdicts into a GitHub
 * review or Chiron Work Orders. Rendered by the player in place of the chapters, inside its
 * VerdictsProvider, so Back keeps every verdict.
 */
export function Credits({ replay, chapters, onBack }: { replay: Replay; chapters: Chapter[]; onBack: () => void }) {
  const { pr } = replay;
  const { verdicts } = useVerdicts();
  const summary = useMemo(() => summarizeVerdicts(chapters, verdicts), [chapters, verdicts]);
  const stars = useMemo(() => starringFiles(replay), [replay]);
  const twists = useMemo(
    () => plotTwists(chapters).map((t) => ({ ...t, outcome: twistOutcome(Object.hasOwn(verdicts, t.chapter.id) ? verdicts[t.chapter.id] : undefined) })),
    [chapters, verdicts],
  );
  const warning = twistWarning(twists.map((t) => t.outcome));
  const [elapsed] = useState(() => elapsedInReplay(replay.id));
  // Below lg the byline can wrap, so "29 s" is glued with a no-break space. From lg up it never
  // wraps, and plain spaces keep the desktop roll exactly as recorded (U+00A0 nudges the glyphs).
  const wide = useWideLayout();
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    // Capture phase, so this runs before the player's ←/→ handler, which skips handled events:
    // the hidden player must not change chapters behind the credits. Escape goes back.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.preventDefault();
      else if (e.key === "Escape" && !e.defaultPrevented) onBack();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onBack]);

  return (
    <div data-testid="credits" className="relative flex min-h-dvh flex-col overflow-hidden lg:h-dvh">
      {/* House lights down: the projector glow from the home page. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-56 left-[38%] h-[34rem] w-[56rem] -translate-x-1/2 rounded-full bg-replay/15 blur-3xl" />
        <div className="absolute bottom-[-12rem] left-[-8rem] h-96 w-96 rounded-full bg-info/10 blur-3xl" />
        <div className="absolute right-[-6rem] bottom-[-10rem] h-[28rem] w-[28rem] rounded-full bg-ok/[0.07] blur-3xl" />
      </div>

      <header className="relative z-10 flex items-center gap-5 border-b border-line bg-ink/80 px-6 py-3 backdrop-blur">
        <Logo className="shrink-0 text-sm" />
        <div className="h-8 w-px shrink-0 bg-line" aria-hidden />
        {/* Just "Back" on phones, where the full label runs off a 320 px screen. */}
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to the replay"
          className="h-9 shrink-0 rounded-xl border border-line px-4 text-sm font-semibold transition hover:border-chalk/40 hover:bg-raised focus-visible:ring-2 focus-visible:ring-chalk/60 focus-visible:outline-none max-lg:h-10"
        >
          <span aria-hidden>← </span>Back<span className="max-sm:hidden"> to the replay</span>
        </button>
        <span className="flex-1" />
        <span className="hidden truncate font-mono text-sm text-dim sm:inline">
          {pr.owner}/{pr.repo}#{pr.number}
        </span>
      </header>

      <div className="relative grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_440px]">
        <section aria-labelledby="credits-title" className="flex min-h-0 flex-col overflow-y-auto px-8 pt-9 pb-12 xl:px-14">
          {/* my-auto: centered when the screen is taller than the roll, scrolls from the top when not. */}
          <div className="mx-auto my-auto w-full max-w-4xl">
            <div className="text-center motion-safe:animate-rise">
              <p className="text-xs font-black tracking-[0.4em] text-replay uppercase">
                <span aria-hidden>🎬 </span>That&apos;s a wrap
              </p>
              <h1
                ref={titleRef}
                id="credits-title"
                tabIndex={-1}
                className="mt-2 bg-linear-to-r from-replay via-[#ff7a59] to-warn bg-clip-text pb-1 text-6xl font-black tracking-tight text-transparent outline-none xl:text-7xl"
              >
                Credits
              </h1>
              <p data-testid="credits-pr-title" className="mx-auto mt-3 max-w-3xl text-2xl leading-snug font-bold text-balance">
                {pr.title}
              </p>
              <p data-testid="credits-byline" className="mt-2 text-base font-semibold text-dim">
                Directed by{" "}
                <span data-testid="credits-director" className="font-black text-chalk">
                  @{pr.author}
                </span>
                {" · "}
                <span data-testid="credits-time" className="font-black text-chalk tabular-nums">
                  {formatDuration(elapsed, { nbsp: !wide })}
                </span>{" "}
                in the replay
              </p>
            </div>

            <div data-testid="verdict-summary" className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3 motion-safe:animate-rise" style={rise(1)}>
              <VerdictTile kind="approved" mark="✅" label="Approved" chapters={summary.approved} />
              <VerdictTile kind="rejected" mark="❌" label="Rejected" chapters={summary.rejected.map((r) => r.chapter)} />
              <VerdictTile kind="notReviewed" mark="⏭" label="Not reviewed" chapters={summary.notReviewed} />
            </div>

            {summary.rejected.length > 0 ? (
              <ul data-testid="rejected-list" className="mt-3 space-y-2 motion-safe:animate-rise" style={rise(2)}>
                {summary.rejected.map(({ chapter, reason }) => (
                  <li
                    key={chapter.id}
                    data-testid="rejected-chapter"
                    className="flex items-baseline gap-3 rounded-xl border border-replay/40 bg-replay/[0.07] px-4 py-3"
                  >
                    <span aria-hidden>❌</span>
                    <p className="min-w-0 text-[15px]">
                      <span className="font-bold">
                        <span className="font-mono text-replay">{chapterNumber(chapter.order)}</span> {chapter.title}
                      </span>
                      <span className="text-dim"> · </span>
                      {/* Below lg a long URL in the note wraps instead of running off the card. */}
                      <span data-testid="rejected-reason" className="text-chalk/90 italic max-lg:[overflow-wrap:anywhere]">
                        “{reason}”
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            ) : null}

            {/* grid-cols-1, not the implicit auto column: that one grows to the longest one-line Starring row. */}
            <div className="mt-10 grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-8 xl:gap-12">
              <section aria-labelledby="starring-title" className="motion-safe:animate-rise" style={rise(3)}>
                <BlockTitle>
                  <span id="starring-title">Starring</span>
                </BlockTitle>
                {stars.length === 0 ? (
                  <p className="mt-4 text-center text-sm text-dim">Only filler this time.</p>
                ) : (
                  <ol className="mt-4 space-y-2.5">
                    {stars.map((f) => {
                      const { dir, name } = splitPath(f.path);
                      return (
                        <li key={f.path} data-testid="starring-file" title={f.path} className="flex items-baseline gap-2 font-mono text-sm">
                          {/* Below lg a long path gives way folder first, down to its first letter and
                              "…" (an ellipsis never hides the first letter, so a narrower folder showed
                              a clipped lone letter). The name keeps its full width unless it alone
                              overflows the rest, then truncates too: it never runs into the counts.
                              Below sm the dotted leader can shrink away first, so a name that nearly
                              fits shows whole. lg and up keeps the original layout. */}
                          <span className="flex min-w-0 shrink items-baseline">
                            <span data-testid="starring-dir" className={`truncate text-dim ${dir ? "max-lg:min-w-[2.5ch]" : ""}`}>
                              {dir}
                            </span>
                            <span
                              data-testid="starring-name"
                              className={`shrink-0 font-bold text-chalk max-lg:truncate ${dir ? "max-lg:max-w-[calc(100%-2.5ch)]" : "max-lg:max-w-full"}`}
                            >
                              {name}
                            </span>
                          </span>
                          <span aria-hidden className="min-w-6 flex-1 -translate-y-1 border-b border-dotted border-chalk/20 max-lg:min-w-3 max-sm:min-w-0" />
                          <span className="shrink-0 text-xs tabular-nums">
                            <span className="text-ok">+{formatCount(f.additions)}</span>
                            {f.deletions > 0 ? <span className="text-replay"> −{formatCount(f.deletions)}</span> : null}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>

              <section aria-labelledby="twists-title" className="motion-safe:animate-rise" style={rise(4)}>
                <BlockTitle>
                  <span id="twists-title">Plot twists</span>
                </BlockTitle>
                {twists.length === 0 ? (
                  <p className="mt-4 text-center text-sm text-dim">None. Smooth ride.</p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {twists.map(({ chapter, twist, outcome }) => {
                      const o = TWIST_OUTCOME[outcome];
                      return (
                        <li key={chapter.id} data-testid="credits-twist" data-outcome={outcome} className="flex gap-3">
                          <span aria-hidden className="text-lg leading-6">
                            💥
                          </span>
                          <p className="min-w-0 text-[15px] leading-6">
                            <span className="mr-1.5 font-mono text-xs font-bold text-replay">CH {chapterNumber(chapter.order)}</span>
                            {twist.text}{" "}
                            <span
                              data-testid="twist-outcome"
                              className={`ml-0.5 inline-flex translate-y-[-1px] items-center gap-1 rounded-full border px-2 py-px align-middle text-[11px] font-bold whitespace-nowrap ${o.chip}`}
                            >
                              <span aria-hidden>{o.mark}</span>
                              {o.label}
                            </span>
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </section>

        <aside
          aria-label="Send your verdicts"
          className="min-h-0 overflow-y-auto border-line bg-panel/40 px-6 pt-7 pb-8 backdrop-blur lg:border-l"
        >
          <div className="space-y-3.5 motion-safe:animate-rise" style={rise(2)}>
            <div className="pb-1">
              <p className="text-[11px] font-black tracking-[0.35em] text-dim uppercase">What now?</p>
              <p className="mt-1.5 text-xl leading-snug font-black">Send the verdicts where they matter.</p>
            </div>

            {warning ? (
              <p
                data-testid="twist-warning"
                className="rounded-xl border border-warn/40 bg-warn/10 px-4 py-2.5 text-sm font-bold text-warn"
              >
                <span aria-hidden>⚠ </span>
                {warning}
              </p>
            ) : null}

            <PostReview replay={replay} verdicts={verdicts} summary={summary} />

            <section aria-labelledby="markdown-title" className="rounded-2xl border border-line bg-panel/80 p-4">
              <div className="flex items-center gap-3">
                <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-raised text-lg">
                  📋
                </span>
                <h3 id="markdown-title" className="text-base font-black">
                  Review markdown
                </h3>
              </div>
              <p className="mt-2 text-[13px] leading-snug text-dim">Every chapter, its verdict and why.</p>
              <CopyButton text={() => reviewMarkdown(replay, verdicts)} className="mt-3">
                Copy review markdown
              </CopyButton>
            </section>

            <WorkOrders replay={replay} verdicts={verdicts} />
          </div>
        </aside>
      </div>
    </div>
  );
}
