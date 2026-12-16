"use client";

import "@xyflow/react/dist/style.css";
import "./code-map.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MarkerType, ReactFlow, useReactFlow, useStore, type EdgeTypes, type NodeTypes } from "@xyflow/react";
import type { Chapter, Replay } from "@/lib/replay/schema";
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  chapterLighting,
  edgeLit,
  layoutMap,
  moduleLit,
  type Lit,
  type MapFlow,
  type MapLayout,
} from "@/lib/map/mapState";
import { MapEdge, type MapEdgeType } from "./MapEdge";
import { ALERT_COLOR, ModuleNode, NODE_HANDLES, type ModuleNodeType } from "./ModuleNode";

const NODE_TYPES: NodeTypes = { module: ModuleNode };
const EDGE_TYPES: EdgeTypes = { map: MapEdge };
/** Room around the drawing, in screen pixels. */
const FIT_PADDING = 14;
/** Don't blow a small map up past this. */
const FIT_MAX_ZOOM = 1.15;

const EDGE_STYLE: Record<Lit, { stroke: string; strokeWidth: number }> = {
  current: { stroke: "#e8ecf4", strokeWidth: 2.25 },
  seen: { stroke: "#4c5569", strokeWidth: 1.5 },
  unlit: { stroke: "#283042", strokeWidth: 1.25 },
};

/** A wide panel lays the build order out left → right, a tall one top → bottom. */
function flowFor(width: number, height: number): MapFlow {
  return width > height * 1.25 ? "right" : "down";
}

/**
 * Fits the whole drawing (arcs included, which xyflow's own fitView ignores) whenever the panel
 * resizes or the layout turns, before paint, then reports that the map can show.
 */
function FitToBounds({ bounds, onFit }: { bounds: MapLayout["bounds"]; onFit: () => void }) {
  const { setViewport } = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  useLayoutEffect(() => {
    if (!width || !height || !bounds.width || !bounds.height) return;
    const zoom = Math.min(
      FIT_MAX_ZOOM,
      (width - 2 * FIT_PADDING) / bounds.width,
      (height - 2 * FIT_PADDING) / bounds.height,
    );
    const x = width / 2 - (bounds.x + bounds.width / 2) * zoom;
    const y = height / 2 - (bounds.y + bounds.height / 2) * zoom;
    void setViewport({ x, y, zoom });
    onFit();
  }, [width, height, bounds, setViewport, onFit]);
  return null;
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
 * lib/map/mapState.ts). Not interactive: no dragging, panning or zooming, it fits its panel. The
 * flow only renders in the browser, after the panel is measured, so SSR and hydration match.
 */
export function CodeMap({ replay, chapters, currentIndex }: { replay: Replay; chapters: Chapter[]; currentIndex: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [flow, setFlow] = useState<MapFlow | null>(null);
  const [fitted, setFitted] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    // No ResizeObserver (very old browsers, jsdom): xyflow can't size itself, so skip the drawing.
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      setFlow(flowFor(width, height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () => layoutMap({ modules: replay.modules, edges: replay.edges, chapters, flow: flow ?? "down" }),
    [replay.modules, replay.edges, chapters, flow],
  );
  const lighting = useMemo(() => chapterLighting(chapters, currentIndex), [chapters, currentIndex]);

  const nodes = useMemo<ModuleNodeType[]>(
    () =>
      layout.nodes.map((n) => ({
        id: n.id,
        type: "module",
        position: { x: n.x - NODE_WIDTH / 2, y: n.y - NODE_HEIGHT / 2 },
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        handles: NODE_HANDLES,
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
        data: {
          module: n.module,
          firstChapter: n.firstChapter,
          lit: moduleLit(lighting, n.id),
          alert: lighting.alert && lighting.current.has(n.id),
        },
      })),
    [layout, lighting],
  );

  const edges = useMemo<MapEdgeType[]>(() => {
    const order: Record<Lit, number> = { unlit: 0, seen: 1, current: 2 };
    return layout.edges
      .map((e) => ({ e, lit: edgeLit(lighting, e) }))
      // Lit edges last, so they draw over the dim ones.
      .sort((a, b) => order[a.lit] - order[b.lit])
      .map(({ e, lit }) => {
        const alert = lit === "current" && lighting.alert;
        const style = alert ? { stroke: ALERT_COLOR, strokeWidth: 2.5 } : EDGE_STYLE[lit];
        return {
          id: e.id,
          source: e.from,
          target: e.to,
          sourceHandle: `source-${e.sourceSide}`,
          targetHandle: `target-${e.targetSide}`,
          type: "map" as const,
          animated: lit === "current",
          className: `fr-edge fr-edge--${lit}${alert ? " fr-edge--alert" : ""}`,
          style,
          markerEnd: { type: MarkerType.ArrowClosed, color: style.stroke, width: 14, height: 14 },
          selectable: false,
          focusable: false,
          deletable: false,
          data: { route: e.route, cross: e.cross, flow: layout.flow },
        };
      });
  }, [layout, lighting]);

  const onFit = useCallback(() => setFitted(true), []);
  const chapter = chapters[currentIndex];
  const labels = replay.modules.filter((m) => lighting.current.has(m.id)).map((m) => m.label);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="code-map">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 px-5 pt-3">
        <p className="text-[11px] font-bold tracking-widest text-dim uppercase">The map</p>
        {lighting.alert ? (
          <p
            data-testid="map-plot-twist"
            title={chapter?.risk.plotTwist?.text}
            className="inline-flex items-center gap-1.5 rounded-full border border-replay bg-replay/25 px-3 py-1 text-[11px] font-black tracking-[0.2em] text-white uppercase shadow-[0_0_20px_rgb(255_77_109/0.5)] motion-safe:animate-glow"
          >
            <span aria-hidden>💥</span> Plot twist
          </p>
        ) : (
          <Legend />
        )}
      </div>
      <p className="sr-only" data-testid="map-summary">
        {chapter
          ? labels.length > 0
            ? `Chapter ${chapter.order} lights up ${labels.join(", ")}.${lighting.alert ? " Plot twist." : ""}`
            : `Chapter ${chapter.order} touches no mapped module.`
          : ""}
      </p>
      <div
        ref={wrap}
        aria-hidden
        className={`relative min-h-0 flex-1 transition-opacity duration-500 ${fitted ? "opacity-100" : "opacity-0"}`}
      >
        {flow ? (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            colorMode="dark"
            className="fr-map"
            minZoom={0.2}
            maxZoom={1.5}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            panOnDrag={false}
            panOnScroll={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
          >
            <FitToBounds bounds={layout.bounds} onFit={onFit} />
          </ReactFlow>
        ) : null}
      </div>
    </div>
  );
}
