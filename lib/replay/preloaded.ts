import "server-only";

import { z } from "zod";
import demoReplay from "@/data/preloaded/eufrancoperez-funny-review-demo-1.json";
import dogfoodReplay from "@/data/preloaded/eufrancoperez-funny-review-2.json";
import viteReplay from "@/data/preloaded/vitejs-vite-22883.json";
import { EXAMPLES, preloadedFileName, preloadedKey, type Example } from "./examples";
import { ReplaySchema, type Replay } from "./schema";

/*
 * Preloaded example replays: real replays made once through the normal ingestion + planner path
 * (POST /api/replays on a local server; `npm run preload` now does the same) and committed as
 * static JSON. They play with no GitHub or Anthropic call, don't
 * count toward the daily cap, and work on a server without any keys.
 *
 * Static imports, so the JSON is bundled with the server code (no fs reads at runtime, nothing for
 * Vercel's file tracing to miss). Server-only: the three files weigh ~450 KB.
 *
 * Adding one: `npm run preload -- <pr-url>`, import the file in PRELOADED_FILES, add it to EXAMPLES.
 */

/** Every committed preloaded file, by file name. preloaded.test.ts checks this against the folder. */
export const PRELOADED_FILES: Readonly<Record<string, unknown>> = {
  "eufrancoperez-funny-review-demo-1.json": demoReplay,
  "eufrancoperez-funny-review-2.json": dogfoodReplay,
  "vitejs-vite-22883.json": viteReplay,
};

export interface PreloadedReplay extends Example {
  /** File name under data/preloaded/. */
  file: string;
  replay: Replay;
}

/**
 * Validated with ReplaySchema in development and tests, so a schema change that breaks a file fails
 * loudly. Production trusts the committed file (the test suite has already checked it).
 */
function load(file: string): Replay {
  const data = PRELOADED_FILES[file];
  if (data === undefined) throw new Error(`data/preloaded/${file} is missing: run npm run preload, then import it here.`);
  if (process.env.NODE_ENV === "production") return data as Replay;
  const parsed = ReplaySchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`data/preloaded/${file} doesn't match ReplaySchema:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** The example replays in home-card order. */
export const PRELOADED: readonly PreloadedReplay[] = EXAMPLES.map((example) => {
  const file = preloadedFileName(example);
  return { ...example, file, replay: load(file) };
});

const byKey = new Map(PRELOADED.map((p) => [preloadedKey(p.replay.pr), p]));

/** The preloaded replay for a PR (owner and repo ignore case), or undefined. */
export function findPreloaded(ref: { owner: string; repo: string; number: number }): Replay | undefined {
  return byKey.get(preloadedKey(ref))?.replay;
}
