"use client";

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Chapter, Replay } from "@/lib/replay/schema";
import { chapterLighting, type MapFlow } from "@/lib/map/mapState";
import { plotTwistLabel } from "@/lib/player/format";

/** xyflow (and d3) load only once the map is about to draw, not with the page. */
const CodeMapFlow = lazy(() => import("./CodeMapFlow").then((m) => ({ default: m.CodeMapFlow })));

/** A wide panel lays the build order out left → right, a tall one top → bottom. */
function flowFor(width: number, height: number): MapFlow {
  return width > height * 1.25 ? "right" : "down";
}

function Legend() {
  return (
    <ul aria-hidden className="flex items-center gap-3 text-[10px] font-bold tracking-wider text-dim uppercase">
      <li className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-chalk shadow-[0_0_8px_rgb(232_236_244/0.9)]" />
        Now
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2 rounded-full border border-chalk/40 bg-chalk/25" />
        Built
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2 rounded-full border border-dashed border-dim/70" />
        Later
      </li>
    </ul>
  );
}

/**
 * The live code map: one node per module, edges between them, lit for the current chapter (see
 * lib/map/mapState.ts). Not interactive: it fits its panel, or follows the current chapter when
 * the map is too big to read whole. The drawing (CodeMapFlow) only renders in the browser, after
 * the panel is measured, so SSR and hydration match; screen readers get the sr-only summary, and
 * the drawing is `inert` so its xyflow attribution link can't take keyboard focus either.
 * `flow` pins the direction instead of picking it from the panel's shape.
 */
export function CodeMap({
  replay,
  chapters,
  currentIndex,
  flow: pinnedFlow,
}: {
  replay: Replay;
  chapters: Chapter[];
  currentIndex: number;
  flow?: MapFlow;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [flow, setFlow] = useState<MapFlow | null>(null);
  const [fitted, setFitted] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    // No ResizeObserver (very old browsers, jsdom): xyflow can't size itself, so skip the drawing.
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      setFlow(pinnedFlow ?? flowFor(width, height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [pinnedFlow]);

  const lighting = useMemo(() => chapterLighting(chapters, currentIndex), [chapters, currentIndex]);
  const onFit = useCallback(() => setFitted(true), []);
  const chapter = chapters[currentIndex];
  const labels = replay.modules.filter((m) => lighting.current.has(m.id)).map((m) => m.label);
  const twistLabel = (chapter && plotTwistLabel(chapters, chapter.id)) ?? "Plot twist";

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="code-map">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 px-5 pt-3">
        <p className="text-[11px] font-bold tracking-widest text-dim uppercase">The map</p>
        {lighting.alert ? (
          <p
            data-testid="map-plot-twist"
            title={chapter?.risk.plotTwist?.text}
            className="inline-flex items-center gap-1.5 rounded-full border border-replay bg-replay/25 px-3 py-1 text-[11px] font-black tracking-[0.16em] whitespace-nowrap text-white uppercase shadow-[0_0_20px_rgb(255_77_109/0.5)] motion-safe:animate-glow"
          >
            <span aria-hidden>💥</span> {twistLabel}
          </p>
        ) : (
          <Legend />
        )}
      </div>
      <p className="sr-only" data-testid="map-summary">
        {chapter
          ? labels.length > 0
            ? `Chapter ${chapter.order} lights up ${labels.join(", ")}.${lighting.alert ? ` ${twistLabel}.` : ""}`
            : `Chapter ${chapter.order} touches no mapped module.`
          : ""}
      </p>
      <div
        ref={wrap}
        aria-hidden
        inert
        data-testid="code-map-canvas"
        data-flow={flow ?? undefined}
        className={`relative min-h-0 flex-1 transition-opacity duration-500 ${fitted ? "opacity-100" : "opacity-0"}`}
      >
        {flow ? (
          <Suspense fallback={null}>
            <CodeMapFlow replay={replay} chapters={chapters} flow={flow} lighting={lighting} onFit={onFit} />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
}
