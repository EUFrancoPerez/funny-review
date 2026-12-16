import type { ReactNode } from "react";
import type { Replay } from "@/lib/replay/schema";
import { linesToChaptersLabel, pluralize, reviewTimeLabel } from "@/lib/player/format";
import { Logo } from "@/components/Logo";
import { LineDelta } from "./badges";

/**
 * `children`: player-wide controls (tone, Play mode), shown before the chapter summary. Below lg
 * the logo and the "lines → chapters" pill share the top row, the PR title gets the full width
 * under them, and the controls take the last row. Below sm the review time moves under the title,
 * and the header packs tighter so the chapter's title still shows in the first screen of a phone:
 * the logo is just its ▶ (so the pill shares its row), a smaller PR title, less spacing, and one
 * meta line (repo and line counts; the author and the file count are left out).
 */
export function PlayerHeader({ replay, children }: { replay: Replay; children?: ReactNode }) {
  const { pr } = replay;
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line bg-ink/90 px-6 py-3 backdrop-blur max-sm:gap-x-3 max-sm:gap-y-2 max-sm:px-4 max-sm:py-2.5 lg:flex-nowrap">
      {/* Phones show just the ▶ (40 px to tap), so the "lines → chapters" pill fits beside it. */}
      <Logo className="shrink-0 text-sm max-sm:-m-1.5 max-sm:p-1.5" wordmarkClassName="max-sm:sr-only" />
      <div className="h-8 w-px shrink-0 bg-line max-lg:hidden" aria-hidden />
      <div className="min-w-0 flex-1 max-lg:order-1 max-lg:basis-full">
        <h1 className="truncate text-lg leading-tight font-bold max-sm:line-clamp-2 max-sm:text-base max-sm:whitespace-normal">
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
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-dim max-sm:flex-nowrap max-sm:gap-x-2">
          <span className="font-mono text-chalk/80 max-sm:min-w-0 max-sm:truncate">
            {pr.owner}/{pr.repo}#{pr.number}
          </span>
          <span aria-hidden className="max-sm:hidden">
            ·
          </span>
          <span className="max-sm:hidden">by {pr.author}</span>
          <span aria-hidden>·</span>
          <LineDelta additions={pr.additions} deletions={pr.deletions} className="max-sm:shrink-0" />
          <span aria-hidden className="max-sm:hidden">
            ·
          </span>
          <span className="max-sm:hidden">{pluralize(pr.changedFiles, "file")}</span>
        </p>
      </div>
      {children ? <div className="flex shrink-0 items-center gap-3 max-lg:order-last max-lg:w-full max-sm:gap-2">{children}</div> : null}
      <div className="flex shrink-0 flex-col items-end gap-1 max-lg:ml-auto max-sm:contents">
        {/* The headline moment: a wall of changed code becomes a handful of chapters. */}
        <span
          data-testid="lines-to-chapters"
          className="rounded-full border border-replay/40 bg-replay/10 px-4 py-1 text-base font-black whitespace-nowrap text-replay tabular-nums max-sm:ml-auto max-sm:px-3 max-sm:text-sm"
        >
          {linesToChaptersLabel(replay)}
        </span>
        <span
          data-testid="review-time"
          className="text-xs font-semibold whitespace-nowrap text-dim max-sm:order-1 max-sm:-mt-1 max-sm:basis-full max-sm:whitespace-normal"
        >
          {reviewTimeLabel(replay)}
        </span>
      </div>
    </header>
  );
}
