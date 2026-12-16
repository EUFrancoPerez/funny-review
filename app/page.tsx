import Link from "next/link";
import { ExampleReplays } from "@/components/home/ExampleReplays";
import { PrUrlForm } from "@/components/home/PrUrlForm";
import { Logo } from "@/components/Logo";
import { EXAMPLE_REPLAY_PATH } from "@/lib/player/paths";

const STEPS = [
  { emoji: "🔗", text: "Paste a PR link" },
  { emoji: "🎬", text: "Watch it in chapters" },
  { emoji: "✅", text: "Approve or reject each one" },
] as const;

export default function Home() {
  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden">
      {/* Stage lights and a faint grid: the projector look. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/2 h-[36rem] w-[60rem] -translate-x-1/2 rounded-full bg-replay/20 blur-3xl" />
        <div className="absolute top-1/3 -left-40 h-80 w-80 rounded-full bg-info/10 blur-3xl" />
        <div className="absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-ok/10 blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgb(139_147_167/0.07)_1px,transparent_1px),linear-gradient(to_bottom,rgb(139_147_167/0.07)_1px,transparent_1px)] mask-[radial-gradient(ellipse_at_center,black_30%,transparent_75%)] bg-size-[56px_56px]" />
      </div>

      <header className="relative flex items-center justify-between px-8 py-6">
        <Logo className="text-base" />
      </header>

      <section className="relative mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-6 pb-10 text-center">
        <p className="mb-7 inline-flex items-center gap-2 rounded-full border border-line bg-panel/70 px-4 py-1.5 text-xs font-bold tracking-widest text-dim uppercase [@media(max-height:960px)]:hidden">
          <span className="size-1.5 rounded-full bg-replay shadow-[0_0_8px_var(--color-replay)]" />
          Pull request replays
        </p>
        <h1 className="text-6xl leading-[0.95] font-black tracking-tight sm:text-7xl xl:[@media(min-height:961px)]:text-8xl">
          <span className="block">Don’t read the PR.</span>
          <span className="block bg-linear-to-r from-replay via-[#ff7a59] to-warn bg-clip-text pb-2 text-transparent">
            Replay it.
          </span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-dim text-pretty sm:text-xl">
          Any GitHub PR as ~6 chapters in build order, with the plot twists flagged.
        </p>

        <div className="mt-10 w-full max-w-2xl">
          <PrUrlForm />
          <p className="mt-1 text-sm text-dim">
            No PR handy?{" "}
            <Link
              href={EXAMPLE_REPLAY_PATH}
              className="font-semibold text-chalk underline decoration-replay decoration-2 underline-offset-4 transition hover:text-replay max-lg:py-3"
            >
              See an example
            </Link>
          </p>
        </div>

        <ExampleReplays />
      </section>

      <footer className="relative flex flex-wrap items-center justify-center gap-x-10 gap-y-3 px-6 pb-10 text-sm text-dim">
        {STEPS.map((step, i) => (
          <span key={step.text} className="inline-flex items-center gap-2.5">
            <span className="grid size-6 place-items-center rounded-full border border-line font-mono text-[11px] text-chalk/80">
              {i + 1}
            </span>
            <span aria-hidden>{step.emoji}</span>
            {step.text}
          </span>
        ))}
      </footer>
    </main>
  );
}
