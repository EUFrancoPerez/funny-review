import type { Chapter } from "@/lib/replay/schema";
import type { Verdicts } from "@/lib/player/verdicts";

/** Verdict progress at a glance: one square per chapter, colored by its verdict. */
export function VerdictTally({
  chapters,
  verdicts,
  currentIndex,
  onSelect,
  onFinish,
}: {
  chapters: Chapter[];
  verdicts: Verdicts;
  currentIndex: number;
  onSelect: (index: number) => void;
  /** Rolls the credits early (WO5): a small "Finish" link next to the progress line. */
  onFinish?: () => void;
}) {
  const approved = chapters.filter((c) => verdicts[c.id]?.status === "approved").length;
  const rejected = chapters.filter((c) => verdicts[c.id]?.status === "rejected").length;
  const left = chapters.length - approved - rejected;

  return (
    <section aria-label="Your verdicts" data-testid="verdict-tally" className="border-t border-line bg-panel/70 p-5">
      <div className="flex items-baseline justify-between">
        <span className="text-[11px] font-bold tracking-widest text-dim uppercase">Your verdicts</span>
        <span className="font-mono text-sm font-bold text-chalk tabular-nums">
          {approved + rejected}/{chapters.length}
        </span>
      </div>
      <ol className="mt-3 flex flex-wrap gap-1.5">
        {chapters.map((c, i) => {
          const v = verdicts[c.id]?.status;
          return (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onSelect(i)}
                aria-label={`Chapter ${c.order}: ${v ?? "no verdict yet"}`}
                className={`grid size-9 place-items-center rounded-lg border font-mono text-xs font-bold transition max-lg:size-10 ${
                  v === "approved"
                    ? "border-ok/60 bg-ok/20 text-ok"
                    : v === "rejected"
                      ? "border-replay/60 bg-replay/20 text-replay"
                      : "border-line text-dim hover:border-chalk/30"
                } ${i === currentIndex ? "ring-2 ring-chalk/70 ring-offset-2 ring-offset-ink" : ""}`}
              >
                {c.order}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-xs text-dim">
          {left === 0 ? "Every chapter has a verdict." : `${approved} ✅ · ${rejected} ❌ · ${left} to go`}
        </p>
        {onFinish ? (
          <button
            type="button"
            onClick={onFinish}
            aria-label="Finish and roll the credits"
            className="shrink-0 rounded-md text-xs font-bold text-replay underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-replay focus-visible:outline-none max-lg:-my-3 max-lg:py-3"
          >
            Finish 🎬
          </button>
        ) : null}
      </div>
    </section>
  );
}
