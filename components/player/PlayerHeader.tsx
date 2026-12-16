import type { Replay } from "@/lib/replay/schema";
import { chaptersLabel, formatCount, pluralize } from "@/lib/player/format";
import { Logo } from "@/components/Logo";
import { LineDelta } from "./badges";

export function PlayerHeader({ replay }: { replay: Replay }) {
  const { pr } = replay;
  return (
    <header className="flex items-center gap-6 border-b border-line bg-ink/90 px-6 py-3 backdrop-blur">
      <Logo className="shrink-0 text-sm" />
      <div className="h-8 w-px shrink-0 bg-line" aria-hidden />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg leading-tight font-bold">
          <a
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            className="decoration-replay/60 underline-offset-4 hover:underline"
            title="Open the pull request on GitHub"
          >
            {pr.title}
          </a>
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-dim">
          <span className="font-mono text-chalk/80">
            {pr.owner}/{pr.repo}#{pr.number}
          </span>
          <span aria-hidden>·</span>
          <span>by {pr.author}</span>
          <span aria-hidden>·</span>
          <LineDelta additions={pr.additions} deletions={pr.deletions} />
          <span aria-hidden>·</span>
          <span>{pluralize(pr.changedFiles, "file")}</span>
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span
          data-testid="chapters-summary"
          className="rounded-full border border-replay/40 bg-replay/10 px-4 py-1.5 text-sm font-bold text-replay"
        >
          {chaptersLabel(replay)}
        </span>
        {/* The headline moment: a wall of changed lines becomes a handful of chapters. */}
        <span data-testid="lines-to-chapters" className="text-[13px] font-semibold text-dim">
          <span className="font-black text-chalk tabular-nums">{formatCount(replay.stats.totalLines)}</span>{" "}
          {replay.stats.totalLines === 1 ? "line" : "lines"}{" "}
          <span className="text-replay">→</span>{" "}
          <span className="font-black text-chalk tabular-nums">{formatCount(replay.chapters.length)}</span>{" "}
          {replay.chapters.length === 1 ? "chapter" : "chapters"}
        </span>
      </div>
    </header>
  );
}
