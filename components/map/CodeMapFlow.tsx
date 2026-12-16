"use client";

import "@xyflow/react/dist/style.css";
import "./code-map.css";
import { useLayoutEffect, useMemo, useRef } from "react";
import { MarkerType, ReactFlow, useReactFlow, useStore, type EdgeTypes, type NodeTypes } from "@xyflow/react";
import type { Chapter, Replay } from "@/lib/replay/schema";
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  edgeLit,
  fitViewport,
  layoutMap,
  moduleLit,
  nodesBox,
  type Box,
  type Lit,
  type MapFlow,
  type MapLighting,
} from "@/lib/map/mapState";
import { MapEdge, type MapEdgeType } from "./MapEdge";
import { ALERT_COLOR, ModuleNode, NODE_HANDLES, type ModuleNodeType } from "./ModuleNode";

const NODE_TYPES: NodeTypes = { module: ModuleNode };
const EDGE_TYPES: EdgeTypes = { map: MapEdge };
/** Room around the drawing, in screen pixels. */
const FIT_PADDING = 14;
/** Don't blow a small map up past this. */
const FIT_MAX_ZOOM = 1.15;
/** Pan to the next chapter's modules over this long, when the map is too big to show whole. */
const FOLLOW_MS = 450;

const EDGE_STYLE: Record<Lit, { stroke: string; strokeWidth: number }> = {
  current: { stroke: "#e8ecf4", strokeWidth: 2.25 },
  seen: { stroke: "#4c5569", strokeWidth: 1.5 },
  unlit: { stroke: "#283042", strokeWidth: 1.25 },
};

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Fits the drawing (arcs included, which xyflow's own fitView ignores) before paint whenever the
 * panel resizes or the layout turns, then reports that the map can show. A map too big to fit at
 * a readable zoom follows the current chapter's modules (`focus`) with a short pan.
 */
function FitToBounds({ bounds, focus, onFit }: { bounds: Box; focus: Box | null; onFit: () => void }) {
  const { setViewport } = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const last = useRef<{ width: number; height: number; bounds: Box } | null>(null);
  useLayoutEffect(() => {
    if (!width || !height || !bounds.width || !bounds.height) return;
    const viewport = fitViewport({ width, height, bounds, focus, padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM });
    // Only a chapter change glides; the first fit, a resize or a new layout jump straight there.
    const sameFrame = last.current?.width === width && last.current.height === height && last.current.bounds === bounds;
    last.current = { width, height, bounds };
    void setViewport(viewport, sameFrame && !prefersReducedMotion() ? { duration: FOLLOW_MS } : undefined);
    onFit();
  }, [width, height, bounds, focus, setViewport, onFit]);
  return null;
}

/**
 * The xyflow drawing of the code map, loaded on demand by CodeMap (it only renders in the browser,
 * after the panel is measured, so xyflow stays out of the page's first load). Not interactive: no
 * dragging, panning, zooming, selection or key bindings.
 */
export function CodeMapFlow({
  replay,
  chapters,
  flow,
  lighting,
  onFit,
}: {
  replay: Replay;
  chapters: Chapter[];
  flow: MapFlow;
  lighting: MapLighting;
  onFit: () => void;
}) {
  const layout = useMemo(
    () => layoutMap({ modules: replay.modules, edges: replay.edges, chapters, flow }),
    [replay.modules, replay.edges, chapters, flow],
  );
  const focus = useMemo(() => nodesBox(layout, lighting.current), [layout, lighting]);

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
          data: {
            route: e.route,
            cross: e.cross,
            along: e.along,
            sourceVia: e.sourceVia,
            targetVia: e.targetVia,
            flow: layout.flow,
            glow: lit === "current",
          },
        };
      });
  }, [layout, lighting]);

  return (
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
      // No global key bindings: by default xyflow listens on window for Space (pan, and it
      // preventDefaults Space on anything that isn't a button or link), Shift, Ctrl/Meta and
      // Backspace. Space belongs to Play.
      panActivationKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      zoomActivationKeyCode={null}
      deleteKeyCode={null}
    >
      <FitToBounds bounds={layout.bounds} focus={focus} onFit={onFit} />
    </ReactFlow>
  );
}
