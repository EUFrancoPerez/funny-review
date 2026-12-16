import Link from "next/link";
import { playerPath } from "@/lib/replay/api";
import { EXAMPLES, SOURCE_REPO_URL } from "@/lib/replay/examples";

/**
 * Under the `demo_mode` error: the preloaded examples (they always play) and a pointer to running
 * Funny Review locally. Reads lib/replay/examples.ts only, so no replay JSON reaches the browser.
 */
export function DemoModeExamples() {
  return (
    <div data-testid="demo-mode-examples" className="mt-6 text-left">
      <p className="text-[11px] font-black tracking-[0.25em] text-dim uppercase">Press play on one of these</p>
      <ul className="mt-3 space-y-2">
        {EXAMPLES.map((example) => (
          <li key={`${example.owner}/${example.repo}#${example.number}`}>
            <Link
              href={playerPath(example)}
              className="group flex items-center gap-3 rounded-xl border border-line bg-raised/50 px-3.5 py-3 transition hover:border-replay/60 hover:bg-raised focus-visible:ring-2 focus-visible:ring-replay focus-visible:outline-none"
            >
              <span
                aria-hidden
                className="grid size-9 shrink-0 place-items-center rounded-lg bg-replay/15 text-xs text-replay transition group-hover:bg-replay group-hover:text-white"
              >
                ▶
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-chalk">{example.title}</span>
                <span className="mt-0.5 flex items-center gap-2 text-xs text-dim">
                  <span className="shrink-0 font-semibold whitespace-nowrap text-replay/90">{example.kicker}</span>
                  <span aria-hidden>·</span>
                  <span className="truncate font-mono">
                    {example.owner}/{example.repo}#{example.number}
                  </span>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-center text-sm text-dim">
        Want any PR?{" "}
        <a
          href={`${SOURCE_REPO_URL}#run-locally`}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-chalk underline decoration-replay decoration-2 underline-offset-4 transition hover:text-replay max-lg:py-3"
        >
          Run it locally
        </a>
      </p>
    </div>
  );
}
