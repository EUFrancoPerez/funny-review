/**
 * The player's forward button: "Next →" until the last chapter, then "Finish 🎬", which rolls the
 * credits. Same element in both states, so keyboard focus stays on it at the last chapter.
 */
export function NextOrFinishButton({
  isLast,
  onNext,
  onFinish,
  className = "",
}: {
  isLast: boolean;
  onNext: () => void;
  onFinish: () => void;
  /** Extra classes, e.g. the player's grid placement on small screens. */
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={isLast ? onFinish : onNext}
      data-testid="next-or-finish"
      className={`h-10 shrink-0 rounded-xl px-4 text-sm font-bold transition ${
        isLast
          ? "bg-replay text-white shadow-[0_0_18px_rgb(255_77_109/0.45)] hover:brightness-110"
          : "bg-chalk text-ink hover:bg-white"
      } ${className}`}
    >
      {isLast ? (
        <>
          Finish<span aria-hidden> 🎬</span>
        </>
      ) : (
        <>
          Next<span aria-hidden> →</span>
        </>
      )}
    </button>
  );
}
