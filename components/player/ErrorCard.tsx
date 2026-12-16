import Link from "next/link";
import { Logo } from "@/components/Logo";
import type { ReplayLoadErrorCode } from "@/lib/player/loadReplay";
import { DemoModeExamples } from "./DemoModeExamples";

const TITLES: Record<ReplayLoadErrorCode, { emoji: string; title: string }> = {
  invalid_url: { emoji: "🔗", title: "That link won't play" },
  not_found: { emoji: "🔍", title: "PR not found" },
  rate_limited: { emoji: "😮‍💨", title: "GitHub needs a breather" },
  unauthorized: { emoji: "🔒", title: "GitHub said no" },
  github_unavailable: { emoji: "📡", title: "GitHub isn't answering" },
  too_large: { emoji: "🐘", title: "Too big to replay" },
  daily_limit: { emoji: "🌙", title: "That's a wrap for today" },
  refused: { emoji: "🙅", title: "Claude passed on this one" },
  planner_failed: { emoji: "🎬", title: "The planner tripped" },
  network: { emoji: "📡", title: "Lost the signal" },
  bad_response: { emoji: "🎞️", title: "The projector jammed" },
  demo_mode: { emoji: "🍿", title: "Demo mode: examples only" },
};

/** Codes where trying the same PR again can work. */
const RETRYABLE = new Set<ReplayLoadErrorCode>([
  "rate_limited",
  "github_unavailable",
  "planner_failed",
  "network",
  "bad_response",
]);

/** A friendly error with a way out. `message` is shown as-is, so it must already be user-safe. */
export function ErrorCard({
  code,
  message,
  label,
  onRetry,
}: {
  code: ReplayLoadErrorCode;
  message: string;
  /** e.g. `owner/repo#12`, shown under the title. */
  label?: string;
  onRetry?: () => void;
}) {
  const { emoji, title } = TITLES[code] ?? TITLES.network;
  // grid-cols-1 (minmax(0, 1fr)): an auto column grows to the card's min-content, and the
  // examples' one-line titles made that wider than a phone, so the card was clipped on the right.
  // py-20 keeps a card taller than the screen clear of the logo.
  return (
    <main className="relative grid min-h-dvh grid-cols-1 place-items-center overflow-hidden px-6 py-20">
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/3 left-1/2 size-[36rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-replay/10 blur-3xl"
      />
      <Logo className="absolute top-6 left-6 text-sm" />
      <div
        role="alert"
        data-testid="error-card"
        data-code={code}
        className="relative w-full max-w-lg rounded-3xl border border-line bg-panel p-6 text-center shadow-2xl motion-safe:animate-rise sm:p-8"
      >
        <p className="text-6xl" aria-hidden>
          {emoji}
        </p>
        <h1 className="mt-4 text-2xl font-black tracking-tight">{title}</h1>
        {label ? <p className="mt-1 font-mono text-sm wrap-anywhere text-dim">{label}</p> : null}
        <p data-testid="error-message" className="mt-4 text-base leading-relaxed text-chalk/85 text-pretty">
          {message}
        </p>
        {code === "demo_mode" ? <DemoModeExamples /> : null}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="rounded-xl bg-replay px-5 py-2.5 text-sm font-bold text-white transition hover:brightness-110"
          >
            {code === "demo_mode" ? "Back home" : "Try another PR"}
          </Link>
          {onRetry && RETRYABLE.has(code) ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-xl border border-line px-5 py-2.5 text-sm font-semibold transition hover:bg-raised"
            >
              Try again
            </button>
          ) : null}
        </div>
      </div>
    </main>
  );
}
