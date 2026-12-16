/**
 * The code map's layout and lighting, as pure functions (no React, no xyflow), so they can be
 * unit-tested and reused by anything that draws the map.
 *
 * Layout tells the build story. A module's rank is the first chapter (in build order) that touches
 * it; chapters that touch nothing new add no rank, and modules no chapter touches go in one last
 * rank. Ranks run along the panel's long side: left → right ("right", columns) in a wide panel, top
 * → bottom ("down", rows) in a tall one such as the player's side column. Inside a rank, modules
 * are spread evenly around the centre line, ordered by where their earlier neighbours sit
 * (barycentre), then by the order the chapter lists them.
 *
 * Edges between neighbouring ranks are short curves. Longer edges arc out to the side of the line
 * of ranks, wide enough to clear every module they pass, so they never run behind a node; nested
 * arcs on the same side step further out.
 */
import type { Chapter, Edge, Module } from "@/lib/replay/schema";

export type MapFlow = "down" | "right";
export type Side = "top" | "right" | "bottom" | "left";
/** How lit a module or edge is for the current chapter. */
export type Lit = "current" | "seen" | "unlit";

export const NODE_WIDTH = 156;
export const NODE_HEIGHT = 46;
/** The chapter tab sticks out above a node by this much. */
export const NODE_TAB = 10;

/** Centre-to-centre distance between ranks, along the flow. */
const RANK_STEP: Record<MapFlow, number> = { down: 92, right: NODE_WIDTH + 64 };
/** Centre-to-centre distance between modules of one rank, across the flow. */
const SLOT_STEP: Record<MapFlow, number> = { down: NODE_WIDTH + 14, right: NODE_HEIGHT + 30 };
/** Clearance between an arc and the modules it passes. */
const ARC_CLEARANCE = 14;
/** How far an arc bulges at least, beyond its own endpoints. */
const ARC_MIN_BULGE = 26;
/** Extra distance for each arc nested outside another on the same side. */
const ARC_NEST_STEP = 14;

export interface MapNodeLayout {
  id: string;
  module: Module;
  rank: number;
  /** `order` of the first chapter that touches the module, or null when none does. */
  firstChapter: number | null;
  /** Centre of the node, in flow coordinates. */
  x: number;
  y: number;
}

export interface MapEdgeLayout {
  id: string;
  from: string;
  to: string;
  /** `flow`: neighbouring ranks. `side`: same rank. `arc`: two or more ranks apart. */
  route: "flow" | "side" | "arc";
  sourceSide: Side;
  targetSide: Side;
  /** For arcs: the cross-axis coordinate of the arc's control line (x when flowing down, y when right). */
  cross?: number;
}

export interface MapLayout {
  flow: MapFlow;
  nodes: MapNodeLayout[];
  edges: MapEdgeLayout[];
  /** Number of ranks, the "untouched" rank included. */
  ranks: number;
  /** Everything drawn, arcs included (fitting the nodes alone would clip the arcs). */
  bounds: { x: number; y: number; width: number; height: number };
}

export function byOrder(chapters: readonly Chapter[]): Chapter[] {
  return [...chapters].sort((a, b) => a.order - b.order);
}

export function edgeId(edge: Pick<Edge, "from" | "to">): string {
  return `${edge.from}->${edge.to}`;
}

/**
 * Each module's rank and first chapter. Ranks are compact: only chapters that touch a module for
 * the first time open one, and untouched modules share the rank after the last.
 */
export function moduleRanks(
  modules: readonly Module[],
  chapters: readonly Chapter[],
): Map<string, { rank: number; firstChapter: number | null; listed: number }> {
  const known = new Set(modules.map((m) => m.id));
  const first = new Map<string, { chapterIndex: number; order: number; listed: number }>();
  byOrder(chapters).forEach((chapter, chapterIndex) => {
    chapter.modules.forEach((id, listed) => {
      if (known.has(id) && !first.has(id)) first.set(id, { chapterIndex, order: chapter.order, listed });
    });
  });
  const opening = [...new Set([...first.values()].map((f) => f.chapterIndex))].sort((a, b) => a - b);
  const rankOf = new Map(opening.map((chapterIndex, rank) => [chapterIndex, rank]));

  const out = new Map<string, { rank: number; firstChapter: number | null; listed: number }>();
  for (const m of modules) {
    const f = first.get(m.id);
    out.set(
      m.id,
      f
        ? { rank: rankOf.get(f.chapterIndex)!, firstChapter: f.order, listed: f.listed }
        : { rank: opening.length, firstChapter: null, listed: 0 },
    );
  }
  return out;
}

/** Edges whose ends are both known modules, without self-loops or repeats. */
export function mapEdges(modules: readonly Module[], edges: readonly Edge[]): Edge[] {
  const known = new Set(modules.map((m) => m.id));
  const seen = new Set<string>();
  const out: Edge[] = [];
  for (const e of edges) {
    if (e.from === e.to || !known.has(e.from) || !known.has(e.to)) continue;
    const id = edgeId(e);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(e);
  }
  return out;
}

/** Fraction along a cubic from (0,0) to (1,1) with control points (0,0),(1,1) on that axis: f(t) = 3t² − 2t³. Inverts it. */
function tAtFraction(f: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (3 * mid * mid - 2 * mid * mid * mid < f) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function layoutMap({
  modules,
  edges,
  chapters,
  flow,
}: {
  modules: readonly Module[];
  edges: readonly Edge[];
  chapters: readonly Chapter[];
  flow: MapFlow;
}): MapLayout {
  const ranks = moduleRanks(modules, chapters);
  const links = mapEdges(modules, edges);
  const rankCount = modules.length === 0 ? 0 : Math.max(...[...ranks.values()].map((r) => r.rank)) + 1;
  const moduleIndex = new Map(modules.map((m, i) => [m.id, i]));

  const neighbours = new Map<string, string[]>();
  for (const e of links) {
    neighbours.set(e.from, [...(neighbours.get(e.from) ?? []), e.to]);
    neighbours.set(e.to, [...(neighbours.get(e.to) ?? []), e.from]);
  }

  // Place rank by rank: initial order is the order the opening chapter lists the modules, then the
  // barycentre of neighbours already placed pulls each module towards them.
  const crossOf = new Map<string, number>();
  const slot = SLOT_STEP[flow];
  const nodes: MapNodeLayout[] = [];
  for (let rank = 0; rank < rankCount; rank++) {
    const members = modules
      .filter((m) => ranks.get(m.id)!.rank === rank)
      .sort((a, b) => ranks.get(a.id)!.listed - ranks.get(b.id)!.listed || moduleIndex.get(a.id)! - moduleIndex.get(b.id)!);
    const centred = (i: number) => (i - (members.length - 1) / 2) * slot;
    const keyed = members.map((m, i) => {
      const placed = (neighbours.get(m.id) ?? []).filter((n) => crossOf.has(n)).map((n) => crossOf.get(n)!);
      const key = placed.length > 0 ? placed.reduce((s, v) => s + v, 0) / placed.length : centred(i);
      return { m, i, key };
    });
    keyed.sort((a, b) => a.key - b.key || a.i - b.i);
    keyed.forEach(({ m }, i) => {
      const cross = centred(i);
      crossOf.set(m.id, cross);
      const along = rank * RANK_STEP[flow];
      nodes.push({
        id: m.id,
        module: m,
        rank,
        firstChapter: ranks.get(m.id)!.firstChapter,
        x: flow === "down" ? cross : along,
        y: flow === "down" ? along : cross,
      });
    });
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const alongOf = (n: MapNodeLayout) => (flow === "down" ? n.y : n.x);
  const crossPos = (n: MapNodeLayout) => (flow === "down" ? n.x : n.y);
  const halfCross = (flow === "down" ? NODE_WIDTH : NODE_HEIGHT) / 2;
  const halfAlong = (flow === "down" ? NODE_HEIGHT : NODE_WIDTH) / 2;
  const [before, after]: [Side, Side] = flow === "down" ? ["top", "bottom"] : ["left", "right"];
  const [low, high]: [Side, Side] = flow === "down" ? ["left", "right"] : ["top", "bottom"];

  const out: MapEdgeLayout[] = [];
  const arcs: { edge: Edge; span: number; s: MapNodeLayout; t: MapNodeLayout }[] = [];
  for (const e of links) {
    const s = byId.get(e.from)!;
    const t = byId.get(e.to)!;
    const span = t.rank - s.rank;
    if (span === 0) {
      const forward = crossPos(s) < crossPos(t);
      out.push({ id: edgeId(e), from: e.from, to: e.to, route: "side", sourceSide: forward ? high : low, targetSide: forward ? low : high });
    } else if (Math.abs(span) === 1) {
      out.push({
        id: edgeId(e),
        from: e.from,
        to: e.to,
        route: "flow",
        sourceSide: span > 0 ? after : before,
        targetSide: span > 0 ? before : after,
      });
    } else {
      arcs.push({ edge: e, span: Math.abs(span), s, t });
    }
  }

  // Arcs: shortest first, so longer ones nest outside them. A module off the centre line arcs out on
  // its own side; arcs from the centre line go to whichever side has fewer so far.
  arcs.sort((a, b) => a.span - b.span || Math.min(a.s.rank, a.t.rank) - Math.min(b.s.rank, b.t.rank) || edgeId(a.edge).localeCompare(edgeId(b.edge)));
  const placed: Record<1 | -1, { lo: number; hi: number; u: number }[]> = { 1: [], [-1]: [] };
  for (const { edge, s, t } of arcs) {
    const mid = (crossPos(s) + crossPos(t)) / 2;
    const sign: 1 | -1 = mid > 0.5 ? 1 : mid < -0.5 ? -1 : placed[1].length <= placed[-1].length ? 1 : -1;
    // Work in "u" = distance outward on the chosen side.
    const us = sign * crossPos(s) + halfCross;
    const ut = sign * crossPos(t) + halfCross;
    const as = alongOf(s);
    const at = alongOf(t);
    let u = Math.max(us, ut) + ARC_MIN_BULGE / 0.75;
    const lo = Math.min(s.rank, t.rank);
    const hi = Math.max(s.rank, t.rank);
    for (const n of nodes) {
      if (n.rank <= lo || n.rank >= hi) continue;
      const extent = sign * crossPos(n) + halfCross + ARC_CLEARANCE;
      for (const edgeAlong of [alongOf(n) - halfAlong, alongOf(n), alongOf(n) + halfAlong]) {
        const f = (edgeAlong - as) / (at - as);
        if (f <= 0 || f >= 1) continue;
        const tt = tAtFraction(f);
        const k = 3 * tt * (1 - tt);
        const ends = us * (1 - tt) ** 3 + ut * tt ** 3;
        u = Math.max(u, (extent - ends) / k);
      }
    }
    for (const other of placed[sign]) {
      if (other.hi > lo && other.lo < hi) u = Math.max(u, other.u + ARC_NEST_STEP);
    }
    placed[sign].push({ lo, hi, u });
    const side = sign === 1 ? high : low;
    out.push({ id: edgeId(edge), from: edge.from, to: edge.to, route: "arc", sourceSide: side, targetSide: side, cross: sign * u });
  }

  const order = new Map(links.map((e, i) => [edgeId(e), i]));
  out.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return { flow, nodes, edges: out, ranks: rankCount, bounds: boundsOf(flow, nodes, out, byId) };
}

function boundsOf(
  flow: MapFlow,
  nodes: readonly MapNodeLayout[],
  edges: readonly MapEdgeLayout[],
  byId: ReadonlyMap<string, MapNodeLayout>,
): MapLayout["bounds"] {
  if (nodes.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };
  for (const n of nodes) {
    add(n.x - NODE_WIDTH / 2, n.y - NODE_HEIGHT / 2 - NODE_TAB);
    add(n.x + NODE_WIDTH / 2, n.y + NODE_HEIGHT / 2);
  }
  for (const e of edges) {
    if (e.route !== "arc" || e.cross === undefined) continue;
    // Sample the arc's cubic across the flow (its endpoints are on the nodes' outer sides).
    const s = byId.get(e.from)!;
    const t = byId.get(e.to)!;
    const side = (n: MapNodeLayout) =>
      flow === "down" ? n.x + (e.cross! > n.x ? NODE_WIDTH / 2 : -NODE_WIDTH / 2) : n.y + (e.cross! > n.y ? NODE_HEIGHT / 2 : -NODE_HEIGHT / 2);
    const [cs, ct] = [side(s), side(t)];
    for (let i = 1; i < 32; i++) {
      const u = i / 32;
      const across = cs * (1 - u) ** 3 + e.cross * 3 * u * (1 - u) + ct * u ** 3;
      if (flow === "down") add(across, s.y);
      else add(s.x, across);
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export interface MapLighting {
  /** Lit state per module id. Modules missing from the map are "unlit". */
  modules: Map<string, Lit>;
  /** The current chapter's module ids. */
  current: Set<string>;
  /** The current chapter is high risk with a plot twist: its modules flash red. */
  alert: boolean;
}

/**
 * What the map shows for the chapter at `index` (in build order): its modules glow, modules of
 * earlier chapters stay dimly lit, the rest are unlit.
 */
export function chapterLighting(chapters: readonly Chapter[], index: number): MapLighting {
  const sorted = byOrder(chapters);
  const chapter = sorted[index];
  const current = new Set(chapter?.modules ?? []);
  const modules = new Map<string, Lit>();
  for (const c of sorted.slice(0, Math.max(0, index))) for (const id of c.modules) modules.set(id, "seen");
  for (const id of current) modules.set(id, "current");
  return {
    modules,
    current,
    alert: chapter !== undefined && chapter.risk.level === "high" && chapter.risk.plotTwist !== undefined,
  };
}

export function moduleLit(lighting: MapLighting, id: string): Lit {
  return lighting.modules.get(id) ?? "unlit";
}

/** An edge glows (and animates) when it touches the current chapter, stays dim when both ends were seen. */
export function edgeLit(lighting: MapLighting, edge: Pick<Edge, "from" | "to">): Lit {
  if (lighting.current.has(edge.from) || lighting.current.has(edge.to)) return "current";
  if (moduleLit(lighting, edge.from) !== "unlit" && moduleLit(lighting, edge.to) !== "unlit") return "seen";
  return "unlit";
}
