/**
 * The validator: turns an ingestion plus a (never trusted) model plan into a `Replay`.
 *
 * Pure and total: any plan, however broken, gives a replay that passes `ReplaySchema`, in which
 * every non-filler hunk and every diffless non-filler file sits in exactly one chapter. The model
 * only ever contributes grouping and copy; `pr`, `files`, `hunks` and `filler` are copied from
 * the ingestion as they are, so hunk text is GitHub's, byte for byte.
 */
import {
  IntentSchema,
  ReplaySchema,
  RiskLevelSchema,
  replayId,
  type Chapter,
  type Edge,
  type Ingestion,
  type Intent,
  type Module,
  type PlotTwist,
  type Replay,
  type RiskLevel,
} from "@/lib/replay/schema";
import type { Plan, PlanChapter } from "./planSchema";
import { MAX_CHAPTERS, MAX_PLOT_TWISTS } from "./prompt";
import { changedLines, planningScope } from "./scope";

export interface BuildReplayOptions {
  /** Model id that produced the plan, e.g. "claude-opus-5-5". */
  model: string;
  now: Date;
}

/**
 * Longest model-written copy kept per field, in characters. Longer text is cut and ends in "…".
 * The player shows all of it and reads the narration aloud, so a diff that talks the model into an
 * essay can't flood the screen or the speech queue.
 */
export const COPY_LIMITS = {
  title: 120,
  why: 400,
  narration: 600,
  plotTwist: 300,
  moduleLabel: 60,
} as const;

/** Speaking pace used to estimate watch time. */
export const NARRATION_WPM = 150;
/** Extra time per chapter: reading the card, looking at the diff, deciding. */
export const MINUTES_PER_CHAPTER = 0.5;

const UNSORTED_COPY = {
  title: "Unsorted",
  funnyTitle: "The junk drawer",
  why: "Changes the planner didn't place in any chapter. Review them on their own.",
  narration: {
    serious:
      "These changes didn't make it into any chapter the planner wrote. Review them on their own, without a story around them.",
    funny:
      "Every house has a junk drawer, and this is the replay's. The planner skipped these changes, so give them a look on your own.",
  },
} as const;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** `text(value)` cut to `max` characters (code points, so no emoji is split), ending in "…" when cut. */
function clip(value: unknown, max: number): string {
  const s = text(value);
  const chars = Array.from(s);
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

function intentOf(value: unknown): Intent {
  const parsed = IntentSchema.safeParse(value);
  return parsed.success ? parsed.data : "other";
}

function riskLevelOf(value: unknown): RiskLevel {
  const parsed = RiskLevelSchema.safeParse(value);
  return parsed.success ? parsed.data : "none";
}

/** Modules deduped by id (first wins), with blank ids dropped and blank labels filled in. */
function cleanModules(plan: Plan): Module[] {
  const seen = new Set<string>();
  const modules: Module[] = [];
  for (const raw of list(plan.modules)) {
    const m = (raw ?? {}) as Partial<Module>;
    const id = text(m.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    modules.push({ id, label: clip(m.label, COPY_LIMITS.moduleLabel) || id, kind: intentOf(m.kind) });
  }
  return modules;
}

/** Edges between known modules only: no unknown ends, no self-loops, no duplicates. */
function cleanEdges(plan: Plan, moduleIds: ReadonlySet<string>): Edge[] {
  const seen = new Set<string>();
  const edges: Edge[] = [];
  for (const raw of list(plan.edges)) {
    const e = (raw ?? {}) as Partial<Edge>;
    const from = text(e.from);
    const to = text(e.to);
    const key = JSON.stringify([from, to]);
    if (!moduleIds.has(from) || !moduleIds.has(to) || from === to || seen.has(key)) continue;
    seen.add(key);
    edges.push({ from, to });
  }
  return edges;
}

/** Keeps the ids `accept` allows that `taken` doesn't hold yet, and claims them. First occurrence wins. */
function claim(values: unknown, accept: ReadonlySet<string>, taken: Set<string>): string[] {
  const kept: string[] = [];
  for (const raw of list(values)) {
    const value = text(raw);
    if (!accept.has(value) || taken.has(value)) continue;
    taken.add(value);
    kept.push(value);
  }
  return kept;
}

type DraftChapter = Omit<Chapter, "id" | "order">;

function draftChapter(
  raw: PlanChapter,
  index: number,
  claimed: { hunkIds: string[]; files: string[] },
  moduleIds: ReadonlySet<string>,
): DraftChapter {
  const title = clip(raw.title, COPY_LIMITS.title) || `Chapter ${index + 1}`;
  const why = clip(raw.why, COPY_LIMITS.why) || title;
  const serious = clip(raw.narration?.serious, COPY_LIMITS.narration);
  const funny = clip(raw.narration?.funny, COPY_LIMITS.narration);

  const modules = [...new Set(list(raw.modules).map(text))].filter((id) => moduleIds.has(id));

  // A plot twist must point at one of this chapter's own (validated) hunks; otherwise it goes,
  // but the risk level the model chose stays.
  const twist = raw.risk?.plotTwist;
  const twistText = clip(twist?.text, COPY_LIMITS.plotTwist);
  const twistHunk = text(twist?.hunkId);
  const plotTwist: PlotTwist | undefined =
    twistText && claimed.hunkIds.includes(twistHunk) ? { text: twistText, hunkId: twistHunk } : undefined;

  return {
    title,
    funnyTitle: clip(raw.funnyTitle, COPY_LIMITS.title) || title,
    why,
    narration: { serious: serious || funny || why, funny: funny || serious || why },
    intent: intentOf(raw.intent),
    hunkIds: claimed.hunkIds,
    ...(claimed.files.length ? { files: claimed.files } : {}),
    modules,
    risk: { level: riskLevelOf(raw.risk?.level), ...(plotTwist ? { plotTwist } : {}) },
  };
}

const higherRisk = (a: RiskLevel, b: RiskLevel): RiskLevel =>
  RiskLevelSchema.options.indexOf(a) >= RiskLevelSchema.options.indexOf(b) ? a : b;

/**
 * At most MAX_CHAPTERS chapters: every chapter after the last allowed one is folded into it, in
 * order. The folded chapter keeps its own copy and intent, gains the others' hunks, files and
 * modules, takes the highest risk level, and keeps the first plot twist among them (every one of
 * those twists now points into it).
 */
function capChapters(drafts: DraftChapter[]): DraftChapter[] {
  if (drafts.length <= MAX_CHAPTERS) return drafts;
  const [last, ...overflow] = drafts.slice(MAX_CHAPTERS - 1);
  const merged = overflow.reduce<DraftChapter>((into, next) => {
    const files = [...(into.files ?? []), ...(next.files ?? [])];
    const plotTwist = into.risk.plotTwist ?? next.risk.plotTwist;
    return {
      ...into,
      hunkIds: [...into.hunkIds, ...next.hunkIds],
      ...(files.length ? { files } : {}),
      modules: [...new Set([...into.modules, ...next.modules])],
      risk: { level: higherRisk(into.risk.level, next.risk.level), ...(plotTwist ? { plotTwist } : {}) },
    };
  }, last!);
  return [...drafts.slice(0, MAX_CHAPTERS - 1), merged];
}

/** Keeps the first MAX_PLOT_TWISTS plot twists in chapter order; later ones go (their risk level stays). */
function capPlotTwists(drafts: DraftChapter[]): DraftChapter[] {
  let kept = 0;
  return drafts.map((draft) => {
    if (!draft.risk.plotTwist) return draft;
    if (kept++ < MAX_PLOT_TWISTS) return draft;
    return { ...draft, risk: { level: draft.risk.level } };
  });
}

function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

/** Narration time at a spoken pace (the longer tone of each chapter) plus a fixed time per chapter. */
export function estimateMinutes(chapters: ReadonlyArray<Pick<Chapter, "narration">>): number {
  const words = chapters.reduce(
    (sum, c) => sum + Math.max(wordCount(c.narration.serious), wordCount(c.narration.funny)),
    0,
  );
  const minutes = words / NARRATION_WPM + chapters.length * MINUTES_PER_CHAPTER;
  return Math.round(minutes * 10) / 10;
}

/**
 * Builds a validated replay from an ingestion and a model plan. Enforces, in code:
 * - hunk ids: unknown and filler ids dropped, duplicates across chapters dropped (first kept);
 * - diffless files: same rules by path (unknown, filler and duplicate paths dropped);
 * - anything left unplaced goes to a last "Unsorted" chapter (`unsorted: true`);
 * - chapters left empty are dropped, the rest renumbered c1..cn / order 1..n;
 * - at most MAX_CHAPTERS planned chapters: the overflow is folded into the last one (see capChapters);
 *   fewer than MIN_CHAPTERS is kept as it is: the replay is still complete, and asking again costs
 *   another paid call for a plan that is likely no better;
 * - a plot twist whose hunk isn't in its chapter is dropped (the risk level stays), and only the
 *   first MAX_PLOT_TWISTS twists in chapter order are kept;
 * - copy is cut to COPY_LIMITS;
 * - module refs and edges must resolve; modules deduped by id; no self-loops or duplicate edges.
 */
export function buildReplay(ingestion: Ingestion, plan: Plan, options: BuildReplayOptions): Replay {
  const scope = planningScope(ingestion);
  const hunkIds = new Set(scope.hunks.map((h) => h.id));
  const filePaths = new Set(scope.diffless.map((f) => f.path));

  const modules = cleanModules(plan);
  const moduleIds = new Set(modules.map((m) => m.id));
  const edges = cleanEdges(plan, moduleIds);

  const takenHunks = new Set<string>();
  const takenFiles = new Set<string>();
  const planned: DraftChapter[] = [];

  list(plan.chapters).forEach((raw, index) => {
    const chapter = (raw ?? {}) as PlanChapter;
    const claimed = {
      hunkIds: claim(chapter.hunkIds, hunkIds, takenHunks),
      files: claim(chapter.files, filePaths, takenFiles),
    };
    if (claimed.hunkIds.length === 0 && claimed.files.length === 0) return;
    planned.push(draftChapter(chapter, index, claimed, moduleIds));
  });

  const drafts = capPlotTwists(capChapters(planned));

  const leftoverHunks = scope.hunks.map((h) => h.id).filter((id) => !takenHunks.has(id));
  const leftoverFiles = scope.diffless.map((f) => f.path).filter((path) => !takenFiles.has(path));
  if (leftoverHunks.length || leftoverFiles.length) {
    drafts.push({
      ...UNSORTED_COPY,
      narration: { ...UNSORTED_COPY.narration },
      intent: "other",
      hunkIds: leftoverHunks,
      ...(leftoverFiles.length ? { files: leftoverFiles } : {}),
      modules: [],
      risk: { level: "none" },
      unsorted: true,
    });
  }

  const chapters: Chapter[] = drafts.map((draft, i) => ({ id: `c${i + 1}`, order: i + 1, ...draft }));

  const placed = new Set(chapters.flatMap((c) => c.hunkIds));
  const coveredLines = scope.hunks.filter((h) => placed.has(h.id)).reduce((sum, h) => sum + changedLines(h), 0);

  return ReplaySchema.parse({
    version: 1,
    id: replayId(ingestion.pr),
    pr: ingestion.pr,
    files: ingestion.files,
    hunks: ingestion.hunks,
    filler: ingestion.filler,
    modules,
    edges,
    chapters,
    stats: { totalLines: scope.lines, coveredLines, estMinutes: estimateMinutes(chapters) },
    generatedAt: options.now.toISOString(),
    model: options.model,
  } satisfies Replay);
}

/** True when the model placed at least one hunk or diffless file itself (outside Unsorted). */
export function hasPlannedChapters(replay: Replay): boolean {
  return replay.chapters.some((c) => !c.unsorted);
}
