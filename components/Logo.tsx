import Link from "next/link";

/**
 * The ▶ Funny Review wordmark, linking home. `wordmarkClassName` styles the "Funny Review" text,
 * e.g. `max-sm:sr-only` where a phone header only has room for the ▶ (the link keeps its name).
 */
export function Logo({ className = "", wordmarkClassName = "" }: { className?: string; wordmarkClassName?: string }) {
  return (
    <Link href="/" className={`group inline-flex items-center gap-2 font-black tracking-tight ${className}`}>
      <span
        aria-hidden
        className="grid size-7 place-items-center rounded-lg bg-replay text-[11px] text-white shadow-[0_0_20px_rgb(255_77_109/0.45)] transition-transform group-hover:scale-110"
      >
        ▶
      </span>
      <span className={wordmarkClassName}>
        Funny <span className="text-replay">Review</span>
      </span>
    </Link>
  );
}
