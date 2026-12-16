import "server-only";

import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema, type Replay } from "@/lib/replay/schema";
import type { ReplayStore } from "@/lib/replay/store";

/*
 * Where the posting route finds the replay a review is about. It never trusts a replay sent by the
 * browser: the review body is built from one of these, plus the client's verdicts.
 */

/** Replays the site ships as static JSON (the `?fixture=demo` replay; preloaded examples go here too). */
const PRELOADED_SOURCES: readonly unknown[] = [demo];

let preloaded: Map<string, Replay> | undefined;

/** A replay shipped with the site, by replay id. */
export function findPreloadedReplay(id: string): Replay | null {
  preloaded ??= new Map(
    PRELOADED_SOURCES.map((raw) => ReplaySchema.parse(raw)).map((replay) => [replay.id, replay] as const),
  );
  return preloaded.get(id) ?? null;
}

/** A shipped replay, else the one the replay cache holds for this id (owner/repo#n@headSha). */
export async function findReplay(id: string, store: Pick<ReplayStore, "get">): Promise<Replay | null> {
  return findPreloadedReplay(id) ?? (await store.get(id));
}
