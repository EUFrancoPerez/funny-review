import { useMemo } from "react";
import type { Chapter, Hunk, Replay } from "@/lib/replay/schema";
import { chapterFileGroups, parseHunkText, type DiffRow } from "@/lib/player/diff";
import { noDiffReason, pluralize } from "@/lib/player/format";
import { FileStatusBadge, LineDelta } from "./badges";

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i;

export function hunkElementId(hunkId: string): string {
  return `hunk-${hunkId}`;
}

const ROW_STYLE: Record<DiffRow["kind"], { row: string; gutter: string; sign: string }> = {
  add: { row: "bg-add-row", gutter: "bg-add-gutter text-ok/70", sign: "text-ok" },
  del: { row: "bg-del-row", gutter: "bg-del-gutter text-replay/70", sign: "text-replay" },
  context: { row: "bg-panel", gutter: "bg-panel text-dim/60", sign: "text-dim/50" },
  meta: { row: "bg-panel", gutter: "bg-panel", sign: "text-dim/60" },
};

function HunkView({ hunk, isTwist, flashing }: { hunk: Hunk; isTwist: boolean; flashing: boolean }) {
  const { header, rows } = useMemo(() => parseHunkText(hunk.text), [hunk.text]);
  return (
    <div
      id={hunkElementId(hunk.id)}
      data-testid="hunk"
      data-hunk-id={hunk.id}
      data-plot-twist={isTwist || undefined}
      className="relative scroll-mt-6"
    >
      {/* Drawn over the table so the sticky line-number cells can't hide the frame. */}
      {isTwist || flashing ? (
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-0 z-20 ${isTwist ? "ring-2 ring-replay ring-inset" : ""} ${
            flashing ? "motion-safe:animate-flash motion-reduce:bg-replay/20" : ""
          }`}
        />
      ) : null}
      {isTwist ? (
        <div className="flex items-center gap-2 bg-replay px-3 py-1 text-[11px] font-black tracking-widest text-white uppercase">
          <span aria-hidden>💥</span> Plot twist in this hunk
        </div>
      ) : null}
      {/* The player leaves ←/→ alone while this is focused and scrolls sideways (see ownsArrowKeys). */}
      <div data-diff-scroll className="overflow-x-auto">
        <table className="w-max min-w-full border-collapse font-mono text-[12.5px] leading-[1.6] [font-variant-ligatures:none]">
          <tbody>
            <tr className="bg-hunk-row text-info/90">
              <td colSpan={2} className="sticky left-0 bg-hunk-row px-2 select-none" aria-hidden />
              <td data-diff-line="header" className="py-1 pr-6 pl-3 whitespace-pre">
                {header}
              </td>
            </tr>
            {rows.map((row, i) => {
              const style = ROW_STYLE[row.kind];
              return (
                <tr key={i} data-kind={row.kind} className={style.row}>
                  <td
                    className={`sticky left-0 w-12 min-w-12 px-2 text-right text-[11px] tabular-nums select-none ${style.gutter}`}
                  >
                    {row.oldNo ?? ""}
                  </td>
                  <td
                    className={`sticky left-12 w-12 min-w-12 border-r border-line/60 px-2 text-right text-[11px] tabular-nums select-none ${style.gutter}`}
                  >
                    {row.newNo ?? ""}
                  </td>
                  {row.kind === "meta" ? (
                    <td data-diff-line="meta" className="pr-6 pl-3 whitespace-pre text-dim/60 italic">
                      {row.text}
                    </td>
                  ) : (
                    <td data-diff-line={row.kind} className="pr-6 pl-3 whitespace-pre text-chalk/90">
                      <span className={`inline-block w-3 select-none ${style.sign}`}>{row.text.slice(0, 1)}</span>
                      {row.text.slice(1)}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DiffViewer({
  replay,
  chapter,
  flashHunkId,
}: {
  replay: Replay;
  chapter: Chapter;
  /** Hunk to pulse once (set when the reader jumps to the plot twist). */
  flashHunkId?: string | null;
}) {
  const groups = useMemo(() => chapterFileGroups(replay, chapter), [replay, chapter]);
  const filesByPath = useMemo(() => new Map(replay.files.map((f) => [f.path, f])), [replay.files]);
  const noDiffFiles = chapter.files ?? [];
  const twistHunk = chapter.risk.plotTwist?.hunkId;
  const fileCount = groups.length + noDiffFiles.length;
  const additions = groups.reduce((s, g) => s + g.additions, 0);
  const deletions = groups.reduce((s, g) => s + g.deletions, 0);

  return (
    <section aria-label="Diff" data-testid="diff-viewer" className="space-y-4">
      <div className="flex items-center gap-3 text-xs text-dim">
        <span className="font-bold tracking-widest uppercase">The diff</span>
        <span aria-hidden className="h-px flex-1 bg-line" />
        <span>{pluralize(fileCount, "file")}</span>
        <LineDelta additions={additions} deletions={deletions} />
      </div>

      {groups.map((group) => (
        <div key={group.path} data-testid="diff-file" className="overflow-hidden rounded-xl border border-line bg-panel">
          <div className="flex items-center gap-3 border-b border-line bg-raised px-4 py-2">
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-chalk" title={group.path}>
              {group.file?.previousPath ? <span className="text-dim">{group.file.previousPath} → </span> : null}
              {group.path}
            </span>
            {group.file ? <FileStatusBadge status={group.file.status} /> : null}
            <LineDelta additions={group.additions} deletions={group.deletions} className="text-xs" />
          </div>
          <div className="space-y-px">
            {group.hunks.map((hunk) => (
              <HunkView key={hunk.id} hunk={hunk} isTwist={hunk.id === twistHunk} flashing={hunk.id === flashHunkId} />
            ))}
          </div>
        </div>
      ))}

      {noDiffFiles.map((path) => {
        const file = filesByPath.get(path);
        return (
          <div
            key={path}
            data-testid="no-diff-file"
            className="flex items-center gap-3 rounded-xl border border-dashed border-line bg-panel/60 px-4 py-3"
          >
            <span aria-hidden className="text-lg">
              {IMAGE_FILE.test(path) ? "🖼️" : "📄"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-[13px] text-chalk" title={path}>
                {path}
              </p>
              <p className="text-xs text-dim">
                <span className="font-semibold text-chalk/80">No diff available.</span> {noDiffReason(file)}
              </p>
            </div>
            {file ? <FileStatusBadge status={file.status} /> : null}
          </div>
        );
      })}
    </section>
  );
}
