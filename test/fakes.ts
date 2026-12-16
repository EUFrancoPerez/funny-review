/**
 * Test doubles for the planner pipeline: ingestions, plans, a counted fake Anthropic client.
 * Nothing in here touches the network: no GitHub, no Claude.
 */
import { vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import type { Plan } from "@/lib/planner/planSchema";
import type { PlannerClient } from "@/lib/planner/plan";
import { MAX_CHAPTERS, MIN_CHAPTERS } from "@/lib/planner/prompt";
import { planningScope } from "@/lib/planner/scope";
import {
  IngestionSchema,
  type FileChange,
  type FillerReason,
  type Hunk,
  type Ingestion,
  type NoDiffReason,
} from "@/lib/replay/schema";

export const SHA_A = "a".repeat(40);
export const SHA_B = "b".repeat(40);

/** The demo PR (fixtures/replay-demo.json) as an ingestion: 18 hunks, H15 is lockfile filler. */
export function demoIngestion(overrides: { headSha?: string } = {}): Ingestion {
  const { pr, files, hunks, filler } = demo;
  return IngestionSchema.parse({ pr: { ...pr, ...overrides }, files, hunks, filler });
}

export interface FakeFile {
  path: string;
  /** Changed lines per hunk (all additions). Omit or [] for a file without hunks. */
  hunks?: number[];
  filler?: FillerReason;
  noDiff?: NoDiffReason;
}

/** A small, consistent ingestion built from a file list. */
export function makeIngestion(
  fakeFiles: FakeFile[],
  pr: { owner?: string; repo?: string; number?: number; headSha?: string } = {},
): Ingestion {
  const hunks: Hunk[] = [];
  const files: FileChange[] = fakeFiles.map((f) => {
    let line = 1;
    for (const size of f.hunks ?? []) {
      const body = Array.from({ length: size }, (_, i) => `+${f.path} line ${line + i}`);
      const header = `@@ -${line},0 +${line},${size} @@`;
      hunks.push({
        id: `H${hunks.length + 1}`,
        file: f.path,
        header,
        oldStart: line,
        oldLines: 0,
        newStart: line,
        newLines: size,
        text: [header, ...body].join("\n"),
        additions: size,
        deletions: 0,
      });
      line += size;
    }
    const additions = (f.hunks ?? []).reduce((a, b) => a + b, 0);
    const noDiff = (f.hunks ?? []).length === 0;
    return {
      path: f.path,
      status: "modified",
      additions,
      deletions: 0,
      isFiller: Boolean(f.filler),
      ...(f.filler ? { fillerReason: f.filler } : {}),
      noDiff,
      ...(noDiff ? { noDiffReason: f.noDiff ?? "no_line_changes" } : {}),
    };
  });
  const fillerFiles = files.filter((f) => f.isFiller);
  const owner = pr.owner ?? "acme";
  const repo = pr.repo ?? "shop";
  const number = pr.number ?? 7;
  return IngestionSchema.parse({
    pr: {
      owner,
      repo,
      number,
      title: "feat: a test PR",
      url: `https://github.com/${owner}/${repo}/pull/${number}`,
      author: "octo-agent",
      headSha: pr.headSha ?? SHA_A,
      baseRef: "main",
      headRef: "agent/test",
      additions: files.reduce((s, f) => s + f.additions, 0),
      deletions: 0,
      changedFiles: files.length,
    },
    files,
    hunks,
    filler: { files: fillerFiles.map((f) => f.path), lines: fillerFiles.reduce((s, f) => s + f.additions, 0) },
  });
}

/**
 * Splits ids into contiguous chapters the way a good plan would: about 3 per chapter, clamped to
 * MIN_CHAPTERS–MAX_CHAPTERS once there are at least MIN_CHAPTERS ids, else one chapter per id
 * (and one empty chapter when there are none).
 */
export function chapterGroups(ids: readonly string[]): string[][] {
  const count =
    ids.length >= MIN_CHAPTERS
      ? Math.min(MAX_CHAPTERS, Math.max(MIN_CHAPTERS, Math.ceil(ids.length / 3)))
      : Math.max(ids.length, 1);
  const groups = Array.from({ length: count }, (): string[] => []);
  ids.forEach((id, i) => groups[Math.floor((i * count) / ids.length)]!.push(id));
  return groups;
}

/** A well-formed plan that places every plannable hunk and diffless file in 4–8 chapters. */
export function planFor(ingestion: Ingestion): Plan {
  const scope = planningScope(ingestion);
  const groups = chapterGroups(scope.hunks.map((h) => h.id));
  return {
    chapters: groups.map((hunkIds, i) => ({
      title: `Step ${i + 1}`,
      funnyTitle: `Episode ${i + 1}`,
      why: "This step exists for a reason.",
      narration: { serious: "First this. Then that.", funny: "Hold my coffee. Watch this." },
      intent: "logic",
      hunkIds,
      files: i === 0 ? scope.diffless.map((f) => f.path) : [],
      modules: ["m-core"],
      risk: { level: "low" },
    })),
    modules: [
      { id: "m-core", label: "Core", kind: "logic" },
      { id: "m-ui", label: "UI", kind: "ui" },
    ],
    edges: [{ from: "m-ui", to: "m-core" }],
  };
}

type Reply = Record<string, unknown>;

/** A reply like the one `messages.parse` resolves with. */
export function parsedMessage(parsedOutput: Plan | null, fields: Reply = {}): Reply {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: parsedOutput ? [{ type: "text", text: JSON.stringify(parsedOutput) }] : [],
    stop_reason: "end_turn",
    stop_details: null,
    parsed_output: parsedOutput,
    ...fields,
  };
}

/**
 * A fake Anthropic client whose `beta.messages.parse` is a counted mock. By default it answers
 * with a 4–8 chapter plan worked out from the prompt's hunk ids, so it fits any ingestion.
 */
export function fakeAnthropic(reply?: (params: { system: string; messages: { content: string }[] }) => unknown) {
  const parse = vi.fn(async (params: { system: string; messages: { content: string }[] }) => {
    if (reply) {
      const value = await reply(params);
      if (value instanceof Error) throw value;
      return value;
    }
    return parsedMessage(planFromPrompt(params.messages[0]!.content));
  });
  return { client: { beta: { messages: { parse } } } as unknown as PlannerClient, parse };
}

/** Reads the hunk ids and diffless paths back out of a planner prompt and plans them. */
function planFromPrompt(user: string): Plan {
  const ids = [...user.matchAll(/^(H\d+) · /gm)].map((m) => m[1]!);
  const diffless = /<diffless_files>\n([\s\S]*?)\n<\/diffless_files>/.exec(user)?.[1] ?? "(none)";
  const paths = diffless === "(none)" ? [] : diffless.split("\n").map((l) => l.split(" · ")[0]!);
  const chapters: Plan["chapters"] = chapterGroups(ids).map((hunkIds, i) => ({
    title: `Step ${i + 1}`,
    funnyTitle: "A funny title",
    why: "Because.",
    narration: { serious: "One. Two.", funny: "Ha. Ha." },
    intent: "logic",
    hunkIds,
    files: i === 0 ? paths : [],
    modules: ["m-core"],
    risk: { level: "none" },
  }));
  return { chapters, modules: [{ id: "m-core", label: "Core", kind: "logic" }], edges: [] };
}
