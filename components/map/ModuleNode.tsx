"use client";

import type { CSSProperties } from "react";
import { Handle, Position, type Node, type NodeHandle, type NodeProps } from "@xyflow/react";
import type { Intent, Module } from "@/lib/replay/schema";
import { INTENT_META, chapterNumber } from "@/lib/player/format";
import { NODE_HEIGHT, NODE_WIDTH, type Lit, type Side } from "@/lib/map/mapState";

/** Accent per intent: the glow of a lit module. Red is kept for plot twists. */
export const INTENT_COLOR: Record<Intent, string> = {
  data: "#7aa2ff",
  api: "#b18cff",
  logic: "#ffb547",
  ui: "#3fd7f2",
  tests: "#3ddc97",
  config: "#a3adc2",
  docs: "#c8e66a",
  refactor: "#2dd4bf",
  other: "#8b93a7",
};

export const ALERT_COLOR = "#ff4d6d";

export type ModuleNodeData = {
  module: Module;
  lit: Lit;
  /** Lit by a high-risk chapter with a plot twist. */
  alert: boolean;
  firstChapter: number | null;
};
export type ModuleNodeType = Node<ModuleNodeData, "module">;

const SIDES: [Side, Position][] = [
  ["top", Position.Top],
  ["right", Position.Right],
  ["bottom", Position.Bottom],
  ["left", Position.Left],
];

function handleXY(side: Side): { x: number; y: number } {
  if (side === "top") return { x: NODE_WIDTH / 2 - 0.5, y: 0 };
  if (side === "bottom") return { x: NODE_WIDTH / 2 - 0.5, y: NODE_HEIGHT - 1 };
  if (side === "left") return { x: 0, y: NODE_HEIGHT / 2 - 0.5 };
  return { x: NODE_WIDTH - 1, y: NODE_HEIGHT / 2 - 0.5 };
}

/**
 * A source and a target handle on every side (`source-top`, `target-left`…). Given to xyflow up
 * front with the node's size, so edges can be drawn before (or without) measuring the DOM.
 */
export const NODE_HANDLES: NodeHandle[] = SIDES.flatMap(([side, position]) =>
  (["source", "target"] as const).map((type) => ({ id: `${type}-${side}`, type, position, width: 1, height: 1, ...handleXY(side) })),
);

const LIT_LABEL: Record<Lit, string> = { current: "in this chapter", seen: "built earlier", unlit: "coming up" };

export function ModuleNode({ data }: NodeProps<ModuleNodeType>) {
  const { module, lit, alert, firstChapter } = data;
  const meta = INTENT_META[module.kind];
  const style = { "--accent": alert ? ALERT_COLOR : INTENT_COLOR[module.kind] } as CSSProperties;
  return (
    <div
      data-testid="map-node"
      data-module-id={module.id}
      data-lit={lit}
      data-alert={alert ? "true" : undefined}
      title={`${module.label} · ${meta.label} · ${firstChapter ? `chapter ${firstChapter}` : "no chapter"} · ${LIT_LABEL[lit]}`}
      className={`fr-node fr-node--${lit}${alert ? " fr-node--alert" : ""}`}
      style={style}
    >
      <span aria-hidden className="fr-node__emoji">
        {meta.emoji}
      </span>
      <span className="fr-node__label">{module.label}</span>
      <span className="fr-node__chapter">{firstChapter ? chapterNumber(firstChapter) : "—"}</span>
      {SIDES.flatMap(([side, position]) =>
        (["source", "target"] as const).map((type) => (
          <Handle key={`${type}-${side}`} id={`${type}-${side}`} type={type} position={position} isConnectable={false} className="fr-handle" />
        )),
      )}
    </div>
  );
}
