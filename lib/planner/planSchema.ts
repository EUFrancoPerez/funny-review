/**
 * The MODEL-FACING plan: what Claude returns through structured outputs.
 *
 * It is deliberately separate from `ReplaySchema`. The model only decides the grouping and the
 * copy; it never returns diff content (there is no hunk text field anywhere in here), ids, order,
 * stats or PR data. `buildReplay` (validate.ts) turns a plan plus the ingestion into a `Replay`.
 *
 * Keep it simple for structured outputs: objects, arrays, strings, enums and one optional field.
 * No regex, no min/max, no refinements, no descriptions (they turn into `$ref`s); every rule the
 * schema can't express is enforced in code by the validator, and explained to the model in the
 * prompt (prompt.ts).
 */
import { z } from "zod";
import { IntentSchema, RiskLevelSchema } from "@/lib/replay/schema";

export const PlanPlotTwistSchema = z.object({
  text: z.string(),
  hunkId: z.string(),
});

export const PlanChapterSchema = z.object({
  title: z.string(),
  funnyTitle: z.string(),
  why: z.string(),
  narration: z.object({
    serious: z.string(),
    funny: z.string(),
  }),
  intent: IntentSchema,
  hunkIds: z.array(z.string()),
  /** Paths of diffless (noDiff) files placed in this chapter. */
  files: z.array(z.string()),
  /** Module ids from the plan's `modules`. */
  modules: z.array(z.string()),
  risk: z.object({
    level: RiskLevelSchema,
    plotTwist: PlanPlotTwistSchema.optional(),
  }),
});

export const PlanModuleSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: IntentSchema,
});

/** `from` depends on `to`. */
export const PlanEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
});

export const PlanSchema = z.object({
  chapters: z.array(PlanChapterSchema),
  modules: z.array(PlanModuleSchema),
  edges: z.array(PlanEdgeSchema),
});

export type PlanChapter = z.infer<typeof PlanChapterSchema>;
export type PlanModule = z.infer<typeof PlanModuleSchema>;
export type PlanEdge = z.infer<typeof PlanEdgeSchema>;
export type Plan = z.infer<typeof PlanSchema>;
