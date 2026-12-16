/**
 * The shared replay contract.
 *
 * WO1 (ingestion) produces an `Ingestion`; WO2 (planner) turns it into a `Replay`;
 * WO3 (player), WO4 (map + play) and WO5 (credits) only ever read a `Replay`.
 * Change these schemas deliberately: every Work Order and every cached replay depends on them.
 *
 * Invariants that the schema alone can't express (WO2's validator enforces them):
 * - Hunk IDs run H1..Hn over all files in GitHub file order, then patch order.
 * - Every non-filler hunk appears in exactly one chapter; filler hunks appear in none.
 * - Every non-filler file with `noDiff: true` appears in exactly one chapter's `files`, and
 *   `files` lists nothing else, so a changed file is never left out of the replay.
 * - Hunk `text` is a byte-identical slice of GitHub's patch, never model output.
 */
import { z } from "zod";

/* ----------------------------------------------------------------------------
 * Enums
 * ------------------------------------------------------------------------- */

export const INTENTS = ["data", "api", "logic", "ui", "tests", "config", "docs", "refactor", "other"] as const;
export const IntentSchema = z.enum(INTENTS);
export type Intent = z.infer<typeof IntentSchema>;

export const RISK_LEVELS = ["none", "low", "medium", "high"] as const;
export const RiskLevelSchema = z.enum(RISK_LEVELS);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const FILLER_REASONS = ["lockfile", "snapshot", "generated", "minified", "vendored"] as const;
export const FillerReasonSchema = z.enum(FILLER_REASONS);
export type FillerReason = z.infer<typeof FillerReasonSchema>;

/** File statuses as GitHub's "list pull request files" endpoint reports them. */
export const FILE_STATUSES = ["added", "removed", "modified", "renamed", "copied", "changed", "unchanged"] as const;
export const FileStatusSchema = z.enum(FILE_STATUSES);
export type FileStatus = z.infer<typeof FileStatusSchema>;

/**
 * Why a file has no hunks.
 * - `too_large`: GitHub counted changed lines but left the patch out. The diff is missing, and the
 *   UI must say so (never truncate silently).
 * - `no_line_changes`: there is nothing to show as text: a binary file, an empty file, a mode
 *   change, or a rename/copy without edits (`status` and `previousPath` tell which).
 */
export const NO_DIFF_REASONS = ["too_large", "no_line_changes"] as const;
export const NoDiffReasonSchema = z.enum(NO_DIFF_REASONS);
export type NoDiffReason = z.infer<typeof NoDiffReasonSchema>;

const count = z.int().nonnegative();

/* ----------------------------------------------------------------------------
 * Ingestion (WO1 output)
 * ------------------------------------------------------------------------- */

export const PrMetaSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.int().positive(),
  title: z.string(),
  url: z.url(),
  /** GitHub login of the PR author ("ghost" when the account was deleted). */
  author: z.string().min(1),
  headSha: z.string().regex(/^[0-9a-f]{7,64}$/, "headSha must be a hex commit SHA"),
  baseRef: z.string().min(1),
  headRef: z.string().min(1),
  additions: count,
  deletions: count,
  changedFiles: count,
});
export type PrMeta = z.infer<typeof PrMetaSchema>;

export const FileChangeSchema = z.object({
  path: z.string().min(1),
  /** Set for renamed/copied files. */
  previousPath: z.string().min(1).optional(),
  status: FileStatusSchema,
  additions: count,
  deletions: count,
  isFiller: z.boolean(),
  fillerReason: FillerReasonSchema.optional(),
  /** GitHub sent no patch, so the file has zero hunks. It is still listed, and still shown. */
  noDiff: z.boolean(),
  /** Set when `noDiff` is true. */
  noDiffReason: NoDiffReasonSchema.optional(),
});
export type FileChange = z.infer<typeof FileChangeSchema>;

export const HUNK_ID = /^H\d+$/;

export const HunkSchema = z.object({
  id: z.string().regex(HUNK_ID, "hunk id must look like H1"),
  /** Path of the file this hunk belongs to (matches FileChange.path). */
  file: z.string().min(1),
  /** The full `@@ -a,b +c,d @@ context` line. */
  header: z.string().startsWith("@@"),
  oldStart: count,
  oldLines: count,
  newStart: count,
  newLines: count,
  /**
   * Exact slice of GitHub's patch, from the @@ line up to (not including) the `\n` before the next
   * @@. Lines of a CRLF file keep their `\r`, so joining a file's hunks with "\n" rebuilds its patch.
   */
  text: z.string(),
  additions: count,
  deletions: count,
});
export type Hunk = z.infer<typeof HunkSchema>;

export const FillerBucketSchema = z.object({
  /** Paths of filler files, in GitHub file order. */
  files: z.array(z.string().min(1)),
  /** Changed lines (additions + deletions) across all filler files. */
  lines: count,
});
export type FillerBucket = z.infer<typeof FillerBucketSchema>;

export const IngestionSchema = z.object({
  pr: PrMetaSchema,
  files: z.array(FileChangeSchema),
  hunks: z.array(HunkSchema),
  filler: FillerBucketSchema,
});
export type Ingestion = z.infer<typeof IngestionSchema>;

/* ----------------------------------------------------------------------------
 * Replay (WO2 output, read by WO3/WO4/WO5)
 * ------------------------------------------------------------------------- */

export const ModuleSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: IntentSchema,
});
export type Module = z.infer<typeof ModuleSchema>;

export const EdgeSchema = z.object({
  /** Module id. */
  from: z.string().min(1),
  /** Module id. */
  to: z.string().min(1),
});
export type Edge = z.infer<typeof EdgeSchema>;

export const PlotTwistSchema = z.object({
  text: z.string().min(1),
  /** The hunk the twist points at. It belongs to the same chapter. */
  hunkId: z.string().regex(HUNK_ID),
  /**
   * Optional: the new-file line number, inside that hunk, of the exact line that shows the problem.
   * The diff marks it and "Show me the hunk" scrolls to it. A line the hunk doesn't show is ignored.
   */
  line: z.int().positive().optional(),
});
export type PlotTwist = z.infer<typeof PlotTwistSchema>;

export const RiskSchema = z.object({
  level: RiskLevelSchema,
  plotTwist: PlotTwistSchema.optional(),
});
export type Risk = z.infer<typeof RiskSchema>;

export const NarrationSchema = z.object({
  serious: z.string().min(1),
  funny: z.string().min(1),
});
export type Narration = z.infer<typeof NarrationSchema>;

export const ChapterSchema = z.object({
  id: z.string().regex(/^c\d+$/, "chapter id must look like c1"),
  /** 1-based position in build order. */
  order: z.int().positive(),
  title: z.string().min(1),
  funnyTitle: z.string().min(1),
  /** 1–2 sentences: why this step exists. */
  why: z.string().min(1),
  /** 2–3 spoken sentences per tone, read aloud in Play mode. */
  narration: NarrationSchema,
  intent: IntentSchema,
  hunkIds: z.array(z.string().regex(HUNK_ID)),
  /**
   * Paths of non-filler files without hunks (`noDiff`, e.g. an image or a plain rename) that belong
   * to this chapter. They have no hunk a chapter could claim, so they are placed by path.
   */
  files: z.array(z.string().min(1)).optional(),
  /** Module ids (Module.id) this chapter touches. */
  modules: z.array(z.string().min(1)),
  risk: RiskSchema,
  /** True for the validator's catch-all chapter of hunks the model didn't place. */
  unsorted: z.boolean().optional(),
});
export type Chapter = z.infer<typeof ChapterSchema>;

export const ReplayStatsSchema = z.object({
  /** Changed lines (additions + deletions) in non-filler hunks. */
  totalLines: count,
  /** Changed lines in hunks that a chapter covers. */
  coveredLines: count,
  /** Estimated minutes to watch the replay. */
  estMinutes: z.number().nonnegative(),
});
export type ReplayStats = z.infer<typeof ReplayStatsSchema>;

export const ReplaySchema = z.object({
  version: z.literal(1),
  /** `${owner}/${repo}#${number}@${headSha}`, also the cache key. See replayId(). */
  id: z.string().min(1),
  pr: PrMetaSchema,
  files: z.array(FileChangeSchema),
  hunks: z.array(HunkSchema),
  filler: FillerBucketSchema,
  modules: z.array(ModuleSchema),
  edges: z.array(EdgeSchema),
  chapters: z.array(ChapterSchema),
  stats: ReplayStatsSchema,
  /** ISO 8601 timestamp. */
  generatedAt: z.iso.datetime({ offset: true }),
  /** Model id that planned the chapters (e.g. "claude-opus-5-5"), or "fixture" for hand-written data. */
  model: z.string().min(1),
});
export type Replay = z.infer<typeof ReplaySchema>;

/** Stable identity of a replay: the same PR at the same head SHA is the same replay. */
export function replayId(pr: Pick<PrMeta, "owner" | "repo" | "number" | "headSha">): string {
  return `${pr.owner}/${pr.repo}#${pr.number}@${pr.headSha}`;
}
