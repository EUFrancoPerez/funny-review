"use client";

import { useEffect, useState } from "react";
import { prUrl, type PrRef } from "@/lib/github/parsePrUrl";
import { loadReplay, type ReplayLoadError } from "@/lib/player/loadReplay";
import type { Replay } from "@/lib/replay/schema";
import { ErrorCard } from "./ErrorCard";
import { LoadingScreen } from "./LoadingScreen";
import { ReplayView } from "./ReplayView";

type State = { kind: "loading" } | { kind: "ready"; replay: Replay } | { kind: "error"; error: ReplayLoadError };

/**
 * Loads a PR's replay from `POST /api/replays` and plays it. With `initialReplay` (the
 * `?fixture=demo` aid, or a preloaded replay) it skips the request.
 */
export function Player({ prRef, initialReplay }: { prRef: PrRef; initialReplay?: Replay }) {
  const url = prUrl(prRef);
  const [state, setState] = useState<State>(initialReplay ? { kind: "ready", replay: initialReplay } : { kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (initialReplay) return;
    let active = true;
    loadReplay(url).then((result) => {
      if (!active) return;
      setState(result.ok ? { kind: "ready", replay: result.replay } : { kind: "error", error: result.error });
    });
    return () => {
      active = false;
    };
  }, [url, attempt, initialReplay]);

  const label = `${prRef.owner}/${prRef.repo}#${prRef.number}`;

  if (state.kind === "loading") return <LoadingScreen label={label} />;
  if (state.kind === "error") {
    return (
      <ErrorCard
        code={state.error.code}
        message={state.error.message}
        label={label}
        onRetry={() => {
          setState({ kind: "loading" });
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  return <ReplayView replay={state.replay} />;
}
