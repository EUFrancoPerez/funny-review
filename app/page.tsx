export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center gap-6 px-6 text-center">
      <p className="rounded-full border border-line px-3 py-1 font-mono text-xs uppercase tracking-widest text-dim">
        Funny Review
      </p>
      <h1 className="text-5xl font-black tracking-tight text-balance sm:text-6xl">
        Don&apos;t read the PR. <span className="text-replay">Replay it.</span>
      </h1>
      <p className="max-w-xl text-lg text-dim text-pretty">
        Paste a GitHub pull request and watch it play back as a short story: chapters in build order, with the plot
        twists flagged.
      </p>
    </main>
  );
}
