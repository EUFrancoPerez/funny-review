/**
 * `npm run preload -- <pr-url>`: replays a PR through the normal ingestion + planner path and saves
 * it as data/preloaded/<owner>-<repo>-<n>.json, ready to commit as an example.
 *
 * Runs on a developer machine with real keys from the environment (or .env.local): it calls GitHub
 * and Claude, so it costs one planner call. It never runs on the public site, so demo mode and the
 * daily cap don't apply. Every failure (bad or missing URL, a PR over the size cap, any GitHub or
 * planner error, an invalid replay) exits non-zero with a message and writes no file.
 *
 * Run with `tsx --conditions=react-server` (see package.json): the pipeline imports `server-only`,
 * which throws unless it resolves to its react-server build.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { parsePrUrl } from "@/lib/github/parsePrUrl";
import { formatCount, pluralize } from "@/lib/player/format";
import { ReplayError, createReplay, type CreateReplayDeps } from "@/lib/replay/createReplay";
import { preloadedFileName, preloadedKey } from "@/lib/replay/examples";
import { ReplaySchema, type Replay } from "@/lib/replay/schema";
import { SingleFlight, createMemoryStore } from "@/lib/replay/store";

/** Where preloaded replays live, relative to the repo root. */
export const PRELOADED_DIR = path.join("data", "preloaded");

export const USAGE = "Usage: npm run preload -- https://github.com/{owner}/{repo}/pull/{n}";

/** Exit codes: 0 written, 1 the replay failed, 2 bad usage (nothing was called). */
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

export interface PreloadDeps {
  /**
   * Pipeline overrides for createReplay. Tests inject a fake `head`, `ingest` and `planner`; by
   * default it reads GitHub and calls Claude with the keys in the environment.
   */
  pipeline: Partial<CreateReplayDeps>;
  /** Folder to write into. Default: data/preloaded under the current directory. */
  outDir: string;
  writeFile: (file: string, data: string) => Promise<void>;
  /** A file's text, or undefined when it doesn't exist. */
  readFile: (file: string) => Promise<string | undefined>;
  mkdir: (dir: string) => Promise<void>;
  env: Readonly<Record<string, string | undefined>>;
  log: (line: string) => void;
  error: (line: string) => void;
}

function resolveDeps(overrides: Partial<PreloadDeps>): PreloadDeps {
  return {
    pipeline: overrides.pipeline ?? {},
    outDir: overrides.outDir ?? path.resolve(PRELOADED_DIR),
    writeFile: overrides.writeFile ?? ((file, data) => writeFile(file, data, "utf8")),
    readFile: overrides.readFile ?? readIfExists,
    mkdir: overrides.mkdir ?? (async (dir) => void (await mkdir(dir, { recursive: true }))),
    env: overrides.env ?? process.env,
    log: overrides.log ?? ((line) => console.log(line)),
    error: overrides.error ?? ((line) => console.error(line)),
  };
}

async function readIfExists(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/** What preloadedFileName may produce: lowercase GitHub owner/repo characters, a number, `.json`. */
const SAFE_FILE_NAME = /^[a-z0-9][a-z0-9._-]*\.json$/;

/** The part of an existing file's `pr` that says which PR it replays. */
const ExistingPrSchema = z.object({ owner: z.string(), repo: z.string(), number: z.number() });
type Pr = z.infer<typeof ExistingPrSchema>;

/**
 * Where the replay of `pr` goes, or why it can't go there. The name comes from GitHub's answer, so
 * it is checked to be a plain file name inside `outDir`. `<owner>-<repo>-<n>` is ambiguous (owner
 * `a-b` + repo `c` and owner `a` + repo `b-c` share `a-b-c-1.json`), so an existing file is only
 * overwritten when it holds a replay of the same PR.
 */
async function outputFile(pr: Pr, deps: PreloadDeps): Promise<{ file: string } | { error: string }> {
  const name = preloadedFileName(pr);
  const dir = path.resolve(deps.outDir);
  const file = path.join(deps.outDir, name);
  if (!SAFE_FILE_NAME.test(name) || path.dirname(path.resolve(file)) !== dir) {
    return { error: `"${name}" isn't a safe file name inside ${deps.outDir}.` };
  }

  const existing = await deps.readFile(file);
  if (existing === undefined) return { file };
  let other: Pr | undefined;
  try {
    const parsed = ExistingPrSchema.safeParse((JSON.parse(existing) as { pr?: unknown }).pr);
    if (parsed.success) other = parsed.data;
  } catch {
    // Not JSON: refused below like any other file.
  }
  if (other && preloadedKey(other) === preloadedKey(pr)) return { file };
  const what = other ? `the replay of ${other.owner}/${other.repo}#${other.number}` : "something that isn't a replay";
  return { error: `${file} already holds ${what}. Move or delete it first.` };
}

/** Replays one PR and writes it. Resolves to the process exit code; never throws. */
export async function runPreload(args: readonly string[], overrides: Partial<PreloadDeps> = {}): Promise<number> {
  const deps = resolveDeps(overrides);
  const urls = args.filter((arg) => arg.trim() !== "");

  if (urls.length !== 1) {
    deps.error(urls.length === 0 ? "preload: missing PR URL." : "preload: give exactly one PR URL.");
    deps.error(USAGE);
    return EXIT.usage;
  }
  const parsed = parsePrUrl(urls[0]!);
  if (!parsed.ok) {
    deps.error(`preload: ${parsed.error.message}`);
    deps.error(USAGE);
    return EXIT.usage;
  }
  if (!deps.pipeline.planner && !deps.env.ANTHROPIC_API_KEY?.trim()) {
    deps.error("preload: ANTHROPIC_API_KEY is not set. Put it in .env.local or the environment.");
    return EXIT.usage;
  }

  const { owner, repo, number } = parsed.ref;
  deps.log(`Replaying ${owner}/${repo}#${number}: reading GitHub, then planning with Claude (about a minute)…`);

  let replay: Replay;
  try {
    // The normal path: PR head → file cap → full read → size cap → Claude → validator. A fresh
    // memory store means no cache hit and one daily slot, just for this run.
    const result = await createReplay(urls[0]!, {
      store: createMemoryStore(),
      dailyLimit: 1,
      flights: new SingleFlight(),
      ...deps.pipeline,
    });
    replay = ReplaySchema.parse(result.replay);
  } catch (err) {
    if (err instanceof ReplayError) deps.error(`preload failed (${err.code}): ${err.message}`);
    else if (err instanceof z.ZodError) deps.error(`preload failed: the replay doesn't match ReplaySchema.\n${z.prettifyError(err)}`);
    else deps.error(`preload failed: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.failed;
  }

  if (replay.chapters.length === 0) {
    deps.error("preload failed: this PR only changes filler (lockfiles, generated files), so there is nothing to replay.");
    return EXIT.failed;
  }

  let file: string;
  try {
    const target = await outputFile(replay.pr, deps);
    if ("error" in target) {
      deps.error(`preload failed: ${target.error}`);
      return EXIT.failed;
    }
    file = target.file;
  } catch (err) {
    deps.error(`preload failed: couldn't check ${deps.outDir}: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.failed;
  }

  try {
    await deps.mkdir(deps.outDir);
    await deps.writeFile(file, `${JSON.stringify(replay, null, 2)}\n`);
  } catch (err) {
    deps.error(`preload failed: couldn't write ${file}: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.failed;
  }

  deps.log(
    `Wrote ${path.relative(process.cwd(), file) || file}: ${pluralize(replay.chapters.length, "chapter")}, ` +
      `${formatCount(replay.stats.totalLines)} lines, planned by ${replay.model}.`,
  );
  deps.log("To serve it: import it in lib/replay/preloaded.ts and add it to EXAMPLES in lib/replay/examples.ts.");
  return EXIT.ok;
}

/** Loads .env.local, then .env, like Next does. Variables already set in the shell win. */
function loadLocalEnv(): void {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

// Run only as a script (`tsx scripts/preload.ts`), not when a test imports runPreload.
if (/(^|[\\/])preload\.ts$/.test(process.argv[1] ?? "")) {
  loadLocalEnv();
  void runPreload(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
