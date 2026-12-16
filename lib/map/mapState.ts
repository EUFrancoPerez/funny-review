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
 * No edge runs behind a module:
 * - Neighbouring ranks: short curves. Neighbours inside one rank: a straight line ("side").
 * - One rank with modules in between: a "hop" that bulges just past the rank's after side (below
 *   it when flowing down), in the gap before the next rank.
 * - Two or more ranks apart: an "arc" out to the side of the line of ranks, wide enough to clear
 *   every module it passes; nested arcs on the same side step further out. The side is the one where
 *   both ends are their rank's outermost module when possible. An end with a module of its own rank
 *   further out on that side leaves through its before/after side instead and joins the arc between
 *   the ranks, past that rank's reach (`sourceVia` / `targetVia`).
 *
 * `fitViewport` fits the whole drawing to the panel, down to `MIN_FIT_ZOOM`; a bigger map stays at
 * that zoom and follows the current chapter's modules instead, so labels stay readable.
 */
import type { Chapter, Edge, Module } from "@/lib/replay/schema";

export type MapFlow = "down" | "right";
export type Side = "top" | "right" | "bottom" | "left";
export type Point = { x: number; y: number };
/** A cubic Bézier: start, two control points, end. */
export type Cubic = readonly [Point, Point, Point, Point];
export type Box = { x: number; y: number; width: number; height: number };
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
/** How far a hop bulges past its rank, and the extra for each hop nested outside another. */
const HOP_BULGE = 12;
const HOP_NEST_STEP = 8;
/** How far across the gap after a rank (from that rank) an arc's via points sit. */
const VIA_GAP_FRACTION = 0.7;
/** Smallest zoom `fitViewport` shrinks a map to (13.5 px labels → about 8 px). */
export const MIN_FIT_ZOOM = 0.6;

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
  /**
   * `flow`: neighbouring ranks. `side`: next to each other in one rank. `hop`: one rank, modules in
   * between. `arc`: two or more ranks apart.
   */
  route: "flow" | "side" | "hop" | "arc";
  sourceSide: Side;
  targetSide: Side;
  /** For arcs: the cross-axis coordinate of the arc's control line (x when flowing down, y when right). */
  cross?: number;
  /** For hops: the along-axis coordinate of the bulge's control line (y when flowing down, x when right). */
  along?: number;
  /** For arcs: where an end that can't leave sideways joins the arc, between the ranks. */
  sourceVia?: Point;
  targetVia?: Point;
}

export interface MapLayout {
  flow: MapFlow;
  nodes: MapNodeLayout[];
  edges: MapEdgeLayout[];
  /** Number of ranks, the "untouched" rank included. */
  ranks: number;
  /** Everything drawn, arcs and hops included (fitting the nodes alone would clip them). */
  bounds: Box;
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

/** Where an edge meets a node's side: the handle anchors ModuleNode declares to xyflow. */
export function handlePoint(n: Pick<MapNodeLayout, "x" | "y">, side: Side): Point {
  if (side === "top") return { x: n.x, y: n.y - NODE_HEIGHT / 2 };
  if (side === "bottom") return { x: n.x, y: n.y + NODE_HEIGHT / 2 };
  if (side === "left") return { x: n.x - NODE_WIDTH / 2, y: n.y };
  return { x: n.x + NODE_WIDTH / 2, y: n.y };
}

/**
 * The cubics drawn for a hop or an arc between its source and target anchors (xyflow's handle
 * positions in MapEdge, `handlePoint` here). Null for `flow` and `side` edges, which MapEdge draws
 * with xyflow's bezier and straight paths.
 */
export function edgeCurves(
  edge: Pick<MapEdgeLayout, "route" | "cross" | "along" | "sourceVia" | "targetVia">,
  flow: MapFlow,
  source: Point,
  target: Point,
): Cubic[] | null {
  const pt = (along: number, cross: number): Point => (flow === "down" ? { x: cross, y: along } : { x: along, y: cross });
  const al = (p: Point) => (flow === "down" ? p.y : p.x);
  const cr = (p: Point) => (flow === "down" ? p.x : p.y);
  if (edge.route === "hop" && edge.along !== undefined) {
    return [[source, pt(edge.along, cr(source)), pt(edge.along, cr(target)), target]];
  }
  if (edge.route !== "arc" || edge.cross === undefined) return null;
  const curves: Cubic[] = [];
  // Via points: straight out of the before/after side, then across to the via, then the arc.
  const from = edge.sourceVia ?? source;
  if (edge.sourceVia) {
    const bend = pt(al(edge.sourceVia), cr(source));
    curves.push([source, bend, bend, edge.sourceVia]);
  }
  const to = edge.targetVia ?? target;
  curves.push([from, pt(al(from), edge.cross), pt(al(to), edge.cross), to]);
  if (edge.targetVia) {
    const bend = pt(al(edge.targetVia), cr(target));
    curves.push([edge.targetVia, bend, bend, target]);
  }
  return curves;
}

/** SVG path data for consecutive cubics. */
export function curvesPath(curves: readonly Cubic[]): string {
  const xy = (p: Point) => `${p.x},${p.y}`;
  return curves.map(([s, c1, c2, e], i) => `${i === 0 ? `M${xy(s)} ` : ""}C${xy(c1)} ${xy(c2)} ${xy(e)}`).join(" ");
}

export function pointOnCubic([p0, p1, p2, p3]: Cubic, t: number): Point {
  const a = (1 - t) ** 3;
  const b = 3 * t * (1 - t) ** 2;
  const c = 3 * t ** 2 * (1 - t);
  const d = t ** 3;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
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
  const alongAt = (p: Point) => (flow === "down" ? p.y : p.x);
  const crossAt = (p: Point) => (flow === "down" ? p.x : p.y);
  const point = (along: number, cross: number): Point => (flow === "down" ? { x: cross, y: along } : { x: along, y: cross });
  const halfCross = (flow === "down" ? NODE_WIDTH : NODE_HEIGHT) / 2;
  const halfAlong = (flow === "down" ? NODE_HEIGHT : NODE_WIDTH) / 2;
  const [before, after]: [Side, Side] = flow === "down" ? ["top", "bottom"] : ["left", "right"];
  const [low, high]: [Side, Side] = flow === "down" ? ["left", "right"] : ["top", "bottom"];
  const rankStep = RANK_STEP[flow];
  /** The gap between a rank and the next, along the flow (the chapter tabs stick into it when flowing down). */
  const gap = rankStep - 2 * halfAlong - (flow === "down" ? NODE_TAB : 0);
  const inRank = (rank: number) => nodes.filter((n) => n.rank === rank);
  /** No module of n's rank sits further out on side `sign`. */
  const outermost = (n: MapNodeLayout, sign: 1 | -1) => inRank(n.rank).every((m) => sign * crossPos(m) <= sign * crossPos(n));
  /** How far out a rank's modules reach on side `sign` (in "u", distance outward on that side). */
  const reach = (rank: number, sign: 1 | -1) => Math.max(...inRank(rank).map((m) => sign * crossPos(m))) + halfCross;

  const out: MapEdgeLayout[] = [];
  const arcs: { edge: Edge; span: number; s: MapNodeLayout; t: MapNodeLayout }[] = [];
  const hops: { edge: Edge; rank: number; lo: number; hi: number }[] = [];
  for (const e of links) {
    const s = byId.get(e.from)!;
    const t = byId.get(e.to)!;
    const span = t.rank - s.rank;
    if (span === 0) {
      const lo = Math.min(crossPos(s), crossPos(t));
      const hi = Math.max(crossPos(s), crossPos(t));
      if (inRank(s.rank).some((n) => crossPos(n) > lo && crossPos(n) < hi)) {
        hops.push({ edge: e, rank: s.rank, lo, hi });
        continue;
      }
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

  // Hops: shortest first, so longer ones over the same stretch of the rank nest further out.
  hops.sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.rank - b.rank || edgeId(a.edge).localeCompare(edgeId(b.edge)));
  const placedHops: { rank: number; lo: number; hi: number; depth: number }[] = [];
  for (const { edge, rank, lo, hi } of hops) {
    let depth = HOP_BULGE;
    for (const o of placedHops) if (o.rank === rank && o.hi > lo && o.lo < hi) depth = Math.max(depth, o.depth + HOP_NEST_STEP);
    placedHops.push({ rank, lo, hi, depth });
    // A cubic with both control points on one line reaches 3/4 of the way to it.
    const along = rank * rankStep + halfAlong + depth / 0.75;
    out.push({ id: edgeId(edge), from: edge.from, to: edge.to, route: "hop", sourceSide: after, targetSide: after, along });
  }

  // Arcs: shortest first, so longer ones nest outside them. Prefer the side where both ends are
  // their rank's outermost module; then a module off the centre line arcs out on its own side, and
  // arcs from the centre line go to whichever side has fewer so far.
  arcs.sort((a, b) => a.span - b.span || Math.min(a.s.rank, a.t.rank) - Math.min(b.s.rank, b.t.rank) || edgeId(a.edge).localeCompare(edgeId(b.edge)));
  const placed: Record<1 | -1, { lo: number; hi: number; u: number }[]> = { 1: [], [-1]: [] };
  for (const { edge, s, t } of arcs) {
    const mid = (crossPos(s) + crossPos(t)) / 2;
    const blocked = (sign: 1 | -1) => (outermost(s, sign) ? 0 : 1) + (outermost(t, sign) ? 0 : 1);
    const sign: 1 | -1 =
      blocked(1) !== blocked(-1)
        ? blocked(1) < blocked(-1)
          ? 1
          : -1
        : mid > 0.5
          ? 1
          : mid < -0.5
            ? -1
            : placed[1].length <= placed[-1].length
              ? 1
              : -1;
    const side = sign === 1 ? high : low;
    // An end with a module of its own rank further out on this side leaves (or enters) through its
    // before/after side, and joins the arc in the gap towards the other end, past its rank's reach.
    const via = (n: MapNodeLayout, other: MapNodeLayout): Point | undefined => {
      if (outermost(n, sign)) return undefined;
      const gapRank = n.rank < other.rank ? n.rank : n.rank - 1;
      return point(gapRank * rankStep + halfAlong + VIA_GAP_FRACTION * gap, sign * (reach(n.rank, sign) + ARC_CLEARANCE));
    };
    const sourceVia = via(s, t);
    const targetVia = via(t, s);
    const sourceSide = sourceVia ? (s.rank < t.rank ? after : before) : side;
    const targetSide = targetVia ? (t.rank < s.rank ? after : before) : side;
    const a = sourceVia ?? handlePoint(s, side);
    const b = targetVia ?? handlePoint(t, side);
    // Work in "u" = distance outward on the chosen side.
    const us = sign * crossAt(a);
    const ut = sign * crossAt(b);
    const as = alongAt(a);
    const at = alongAt(b);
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
    out.push({
      id: edgeId(edge),
      from: edge.from,
      to: edge.to,
      route: "arc",
      sourceSide,
      targetSide,
      cross: sign * u,
      ...(sourceVia ? { sourceVia } : {}),
      ...(targetVia ? { targetVia } : {}),
    });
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
): Box {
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
    const s = byId.get(e.from)!;
    const t = byId.get(e.to)!;
    for (const curve of edgeCurves(e, flow, handlePoint(s, e.sourceSide), handlePoint(t, e.targetSide)) ?? []) {
      for (let i = 1; i < 32; i++) {
        const p = pointOnCubic(curve, i / 32);
        add(p.x, p.y);
      }
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** The box around some modules (chapter tabs included), or null when none of them is on the map. */
export function nodesBox(layout: Pick<MapLayout, "nodes">, ids: ReadonlySet<string>): Box | null {
  const picked = layout.nodes.filter((n) => ids.has(n.id));
  if (picked.length === 0) return null;
  const x = Math.min(...picked.map((n) => n.x - NODE_WIDTH / 2));
  const y = Math.min(...picked.map((n) => n.y - NODE_HEIGHT / 2 - NODE_TAB));
  const right = Math.max(...picked.map((n) => n.x + NODE_WIDTH / 2));
  const bottom = Math.max(...picked.map((n) => n.y + NODE_HEIGHT / 2));
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * The viewport (xyflow's `{ x, y, zoom }`) for a `width` × `height` panel: the whole drawing,
 * centred, at up to `maxZoom`. When that would take it below `minZoom` (unreadable labels), it
 * stays at `minZoom` and centres on `focus` (the current chapter's modules) instead, without
 * scrolling past the drawing's edges. `padding` is kept clear on every side, in screen pixels.
 */
export function fitViewport({
  width,
  height,
  bounds,
  focus,
  padding,
  maxZoom,
  minZoom = MIN_FIT_ZOOM,
}: {
  width: number;
  height: number;
  bounds: Box;
  focus: Box | null;
  padding: number;
  maxZoom: number;
  minZoom?: number;
}): { x: number; y: number; zoom: number } {
  const fit = Math.min(maxZoom, (width - 2 * padding) / bounds.width, (height - 2 * padding) / bounds.height);
  const zoom = Math.max(fit, Math.min(minZoom, maxZoom));
  const centre = (start: number, size: number, view: number, focusStart?: number, focusSize?: number) => {
    const visible = (view - 2 * padding) / zoom;
    if (size <= visible + 1e-6) return start + size / 2;
    const want = focusStart === undefined || focusSize === undefined ? start + size / 2 : focusStart + focusSize / 2;
    return Math.min(Math.max(want, start + visible / 2), start + size - visible / 2);
  };
  const cx = centre(bounds.x, bounds.width, width, focus?.x, focus?.width);
  const cy = centre(bounds.y, bounds.height, height, focus?.y, focus?.height);
  return { x: width / 2 - cx * zoom, y: height / 2 - cy * zoom, zoom };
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

/**
 * An edge glows (and animates) when it joins the current chapter to a module that is built by now
 * (current or seen), stays dim when both ends were seen, and is unlit while either end is still to
 * come: nothing lights up toward a module no chapter has built yet.
 */
export function edgeLit(lighting: MapLighting, edge: Pick<Edge, "from" | "to">): Lit {
  const from = moduleLit(lighting, edge.from);
  const to = moduleLit(lighting, edge.to);
  if (from === "unlit" || to === "unlit") return "unlit";
  if (lighting.current.has(edge.from) || lighting.current.has(edge.to)) return "current";
  return "seen";
}
