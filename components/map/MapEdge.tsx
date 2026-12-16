"use client";

import { BaseEdge, getBezierPath, getStraightPath, type Edge, type EdgeProps } from "@xyflow/react";
import { curvesPath, edgeCurves, type MapEdgeLayout, type MapFlow } from "@/lib/map/mapState";

export type MapEdgeData = Pick<MapEdgeLayout, "route" | "cross" | "along" | "sourceVia" | "targetVia"> & {
  flow: MapFlow;
  /** Lit by the current chapter: a soft, wide underlay (cheaper than a CSS drop-shadow filter). */
  glow?: boolean;
};
export type MapEdgeType = Edge<MapEdgeData, "map">;

/**
 * Neighbouring ranks: a soft curve. Neighbours in one rank: a straight line. Hops and arcs: the
 * cubics from `edgeCurves` (see lib/map/mapState.ts), between xyflow's handle positions.
 */
export function MapEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  style,
  markerEnd,
}: EdgeProps<MapEdgeType>) {
  const curves = data ? edgeCurves(data, data.flow, { x: sourceX, y: sourceY }, { x: targetX, y: targetY }) : null;
  let path: string;
  if (curves) {
    path = curvesPath(curves);
  } else if (data?.route === "side") {
    [path] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else {
    [path] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  }
  return (
    <>
      {data?.glow ? <path d={path} className="fr-edge__glow" /> : null}
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={0} />
    </>
  );
}
