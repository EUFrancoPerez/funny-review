"use client";

import { BaseEdge, getBezierPath, getStraightPath, type Edge, type EdgeProps } from "@xyflow/react";
import type { MapEdgeLayout, MapFlow } from "@/lib/map/mapState";

export type MapEdgeData = {
  route: MapEdgeLayout["route"];
  /** For arcs: where the arc's control line sits across the flow (see layoutMap). */
  cross?: number;
  flow: MapFlow;
};
export type MapEdgeType = Edge<MapEdgeData, "map">;

/** Neighbouring ranks: a soft curve. Same rank: a straight line. Further apart: an arc to the side. */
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
  let path: string;
  if (data?.route === "arc" && data.cross !== undefined) {
    const c = data.cross;
    path =
      data.flow === "down"
        ? `M${sourceX},${sourceY} C${c},${sourceY} ${c},${targetY} ${targetX},${targetY}`
        : `M${sourceX},${sourceY} C${sourceX},${c} ${targetX},${c} ${targetX},${targetY}`;
  } else if (data?.route === "side") {
    [path] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else {
    [path] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  }
  return <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />;
}
