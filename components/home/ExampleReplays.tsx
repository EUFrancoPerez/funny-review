import Link from "next/link";
import { LineDelta } from "@/components/player/badges";
import { chapterIcon, minutesLabel, pluralize } from "@/lib/player/format";
import { playerPath } from "@/lib/replay/api";
import { PRELOADED, type PreloadedReplay } from "@/lib/replay/preloaded";

/*
 * Home's example cards: the preloaded replays (static JSON, no API spend). A Server Component, so
 * only the card summaries reach the page, never the replays themselves. Each card links to the
 * player, which plays the preloaded replay without calling /api/replays.
 */

function plotTwistLabel(count: number): string {
  return count === 1 ? "Plot twist" : `${count} plot twists`;
}

function ExampleCard({ example, index }: { example: PreloadedReplay; index: number }) {
  const { replay } = example;
  const chapters = [...replay.chapters].sort((a, b) => a.order - b.order);
  const twists = chapters.filter((c) => c.risk.plotTwist).length;
  const ref = `${replay.pr.owner}/${replay.pr.repo}#${replay.pr.number}`;

  return (
    <li className="flex">
      <Link
        href={playerPath(replay.pr)}
        data-testid="example-card"
        data-example={ref}
        style={{ animationDelay: `${120 + index * 90}ms` }}
        className="group relative flex w-full flex-col overflow-hidden rounded-2xl border border-line bg-panel/85 px-5 py-4 text-left shadow-[0_24px_60px_-30px_rgb(0_0_0/0.9)] backdrop-blur transition duration-200 hover:-translate-y-1 hover:border-replay/60 hover:shadow-[0_24px_60px_-24px_rgb(255_77_109/0.45)] focus-visible:ring-2 focus-visible:ring-replay focus-visible:outline-none motion-safe:animate-rise"
      >
        {/* A sliver of stage light that brightens on hover. */}
        <span
          aria-hidden
          className="pointer-events-none absolute -top-16 -right-10 size-40 rounded-full bg-replay/10 blur-2xl transition group-hover:bg-replay/25"
        />

        <span className="relative flex items-center justify-between gap-3">
          <span className="text-[11px] font-black tracking-[0.22em] text-replay uppercase">{example.kicker}</span>
          {twists > 0 ? (
            <span
              data-testid="plot-twist-badge"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-replay/50 bg-replay/15 px-2 py-0.5 text-[10px] font-black tracking-wider text-replay uppercase"
            >
              <span aria-hidden>💥</span>
              {plotTwistLabel(twists)}
            </span>
          ) : null}
        </span>

        <span
          data-testid="example-title"
          className="relative mt-2 line-clamp-2 text-base md:min-h-11 leading-snug font-bold text-balance text-chalk"
        >
          {replay.pr.title}
        </span>
        <span className="relative mt-1 truncate font-mono text-xs text-dim">{ref}</span>

        {/* One tile per chapter, in build order; chapters with a plot twist glow. */}
        <span className="relative mt-3.5 mb-3.5 flex flex-wrap gap-1.5" aria-label="Chapters by intent">
          {chapters.map((chapter) => {
            const icon = chapterIcon(chapter);
            return (
              <span
                key={chapter.id}
                role="img"
                aria-label={`Chapter ${chapter.order}: ${icon.label}${chapter.risk.plotTwist ? ", plot twist" : ""}`}
                title={`Chapter ${chapter.order}: ${chapter.title}`}
                className={`grid size-7 place-items-center rounded-lg border text-sm leading-none ${
                  chapter.risk.plotTwist
                    ? "border-replay/60 bg-replay/15 shadow-[0_0_12px_rgb(255_77_109/0.35)]"
                    : "border-line bg-raised/70"
                }`}
              >
                {icon.emoji}
              </span>
            );
          })}
        </span>

        <span className="relative mt-auto flex items-center gap-2.5 border-t border-line/70 pt-3 text-xs text-dim">
          <LineDelta additions={replay.pr.additions} deletions={replay.pr.deletions} className="font-semibold" />
          <span aria-hidden>·</span>
          <span data-testid="example-chapters" className="font-semibold text-chalk/85">
            {pluralize(chapters.length, "chapter")}
          </span>
          <span aria-hidden>·</span>
          <span>{minutesLabel(replay.stats.estMinutes)}</span>
          <span
            aria-hidden
            className="ml-auto grid size-8 shrink-0 place-items-center rounded-full bg-replay/15 text-[11px] text-replay transition group-hover:scale-110 group-hover:bg-replay group-hover:text-white group-hover:shadow-[0_0_20px_rgb(255_77_109/0.6)]"
          >
            ▶
          </span>
        </span>
      </Link>
    </li>
  );
}

export function ExampleReplays() {
  return (
    <section aria-labelledby="examples-heading" className="mt-10 w-full [@media(max-height:860px)]:mt-7">
      <h2
        id="examples-heading"
        className="flex items-center gap-4 text-xs font-bold tracking-[0.25em] text-dim uppercase before:h-px before:flex-1 before:bg-linear-to-r before:from-transparent before:to-line after:h-px after:flex-1 after:bg-linear-to-l after:from-transparent after:to-line"
      >
        Or press play on a real one
      </h2>
      <ul className="mt-5 grid gap-4 md:grid-cols-3">
        {PRELOADED.map((example, i) => (
          <ExampleCard key={example.file} example={example} index={i} />
        ))}
      </ul>
    </section>
  );
}
