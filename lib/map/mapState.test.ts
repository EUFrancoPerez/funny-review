import { describe, expect, it } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema, type Chapter, type Module } from "@/lib/replay/schema";
import {
  MIN_FIT_ZOOM,
  NODE_HEIGHT,
  NODE_TAB,
  NODE_WIDTH,
  chapterLighting,
  curvesPath,
  edgeCurves,
  edgeLit,
  fitViewport,
  handlePoint,
  layoutMap,
  moduleLit,
  moduleRanks,
  nodesBox,
  pointOnCubic,
  type MapFlow,
  type MapLayout,
} from "./mapState";

const replay = ReplaySchema.parse(demo);
const chapters = [...replay.chapters].sort((a, b) => a.order - b.order);
const layout = (flow: MapFlow = "down") => layoutMap({ modules: replay.modules, edges: replay.edges, chapters, flow });
const node = (l: MapLayout, id: string) => l.nodes.find((n) => n.id === id)!;

/** Points along an edge's drawn path: the cubics MapEdge draws, between the declared handle anchors. */
function pathPoints(l: MapLayout, id: string): { x: number; y: number }[] {
  const e = l.edges.find((x) => x.id === id)!;
  const source = handlePoint(node(l, e.from), e.sourceSide);
  const target = handlePoint(node(l, e.to), e.targetSide);
  if (e.route === "side") return Array.from({ length: 41 }, (_, i) => ({ x: source.x + ((target.x - source.x) * i) / 40, y: source.y + ((target.y - source.y) * i) / 40 }));
  const curves = edgeCurves(e, l.flow, source, target)!;
  return curves.flatMap((c) => Array.from({ length: 41 }, (_, i) => pointOnCubic(c, i / 40)));
}

/** The modules (other than its own ends' insides) that an edge's drawn path runs behind. */
function hiddenBehind(l: MapLayout, id: string): string[] {
  const hits = new Set<string>();
  for (const p of pathPoints(l, id)) {
    for (const n of l.nodes) {
      // 1 px inset: an edge starts and ends on its modules' borders.
      if (Math.abs(p.x - n.x) < NODE_WIDTH / 2 - 1 && Math.abs(p.y - n.y) < NODE_HEIGHT / 2 - 1) hits.add(n.id);
    }
  }
  return [...hits];
}

const mod = (id: string): Module => ({ id, label: id, kind: "logic" });
const chap = (order: number, modules: string[]): Chapter => ({ ...chapters[0]!, id: `k${order}`, order, modules });
/**
 * Ranks: A B C | D | E | F G H. A→C and F→H hop over a module in their own rank (H is the last
 * rank); B→E leaves the middle of its rank; A→G lands in the middle of its rank.
 */
const crowded = {
  modules: ["A", "B", "C", "D", "E", "F", "G", "H"].map(mod),
  chapters: [chap(1, ["A", "B", "C"]), chap(2, ["D"]), chap(3, ["E"]), chap(4, ["F", "G", "H"])],
  edges: [
    { from: "A", to: "C" },
    { from: "C", to: "A" },
    { from: "A", to: "B" },
    { from: "B", to: "E" },
    { from: "D", to: "B" },
    { from: "E", to: "A" },
    { from: "A", to: "G" },
    { from: "F", to: "H" },
    { from: "E", to: "G" },
  ],
};

describe("moduleRanks", () => {
  it("ranks each module by the first chapter that touches it, in build order", () => {
    const ranks = moduleRanks(replay.modules, chapters);
    expect(Object.fromEntries([...ranks].map(([id, r]) => [id, r.rank]))).toEqual({
      "m-db": 0,
      "m-pricing": 1,
      "m-renewal": 2,
      "m-payments": 3,
      "m-webhooks": 4,
      "m-receipts": 4,
      "m-ui": 5,
    });
    expect(ranks.get("m-payments")!.firstChapter).toBe(4);
  });

  it("skips chapters that touch nothing new, and puts untouched modules in a last rank", () => {
    const lonely: Module = { id: "m-docs", label: "Docs", kind: "docs" };
    const quiet: Chapter = { ...chapters[0]!, id: "c9", order: 2, modules: ["m-db"] };
    const shifted = chapters.map((c) => (c.order >= 2 ? { ...c, order: c.order + 1 } : c));
    const ranks = moduleRanks([...replay.modules, lonely], [...shifted, quiet]);
    expect(ranks.get("m-pricing")!.rank).toBe(1);
    expect(ranks.get("m-ui")!.rank).toBe(5);
    expect(ranks.get("m-docs")).toEqual({ rank: 6, firstChapter: null, listed: 0 });
  });
});

describe("layoutMap", () => {
  it("has one node per module and one edge per known, distinct edge", () => {
    const l = layout();
    expect(l.nodes.map((n) => n.id).sort()).toEqual(replay.modules.map((m) => m.id).sort());
    expect(l.edges.map((e) => `${e.from}->${e.to}`).sort()).toEqual(replay.edges.map((e) => `${e.from}->${e.to}`).sort());

    const messy = layoutMap({
      modules: replay.modules,
      edges: [...replay.edges, replay.edges[0]!, { from: "m-db", to: "m-db" }, { from: "m-db", to: "m-ghost" }],
      chapters,
      flow: "down",
    });
    expect(messy.edges).toHaveLength(replay.edges.length);
  });

  it("runs build order top → bottom in a tall panel and left → right in a wide one", () => {
    const down = layout("down");
    const right = layout("right");
    const order = ["m-db", "m-pricing", "m-renewal", "m-payments", "m-webhooks", "m-ui"];
    for (let i = 1; i < order.length; i++) {
      expect(node(down, order[i]!).y).toBeGreaterThan(node(down, order[i - 1]!).y);
      expect(node(right, order[i]!).x).toBeGreaterThan(node(right, order[i - 1]!).x);
    }
    // A rank's modules are spread evenly around the centre line.
    expect(node(down, "m-webhooks").y).toBe(node(down, "m-receipts").y);
    expect(node(down, "m-webhooks").x).toBe(-node(down, "m-receipts").x);
    expect(node(right, "m-webhooks").x).toBe(node(right, "m-receipts").x);
  });

  it("is deterministic", () => {
    expect(layout()).toEqual(layout());
  });

  it("routes neighbouring ranks as curves, the same rank side by side, and long edges as arcs", () => {
    const l = layout();
    const route = (id: string) => l.edges.find((e) => e.id === id)!;
    expect(route("m-pricing->m-db")).toMatchObject({ route: "flow", sourceSide: "top", targetSide: "bottom" });
    expect(route("m-webhooks->m-receipts")).toMatchObject({ route: "side", sourceSide: "right", targetSide: "left" });
    for (const id of ["m-renewal->m-db", "m-receipts->m-db", "m-ui->m-pricing"]) expect(route(id).route).toBe("arc");
  });

  it.each(["down", "right"] as const)("draws side edges, hops and arcs clear of every module (%s)", (flow) => {
    for (const l of [layout(flow), layoutMap({ ...crowded, flow })]) {
      for (const e of l.edges.filter((x) => x.route !== "flow")) expect(hiddenBehind(l, e.id), e.id).toEqual([]);
    }
  });

  it.each(["down", "right"] as const)("hops over modules in between, in the gap past the rank (%s)", (flow) => {
    const l = layoutMap({ ...crowded, flow });
    const edge = (id: string) => l.edges.find((e) => e.id === id)!;
    const after = flow === "down" ? "bottom" : "right";
    expect(edge("A->B")).toMatchObject({ route: "side" }); // neighbours: still a straight line
    expect(edge("A->C")).toMatchObject({ route: "hop", sourceSide: after, targetSide: after });
    // The reverse edge over the same stretch nests further out instead of drawing on top of it.
    expect(Math.abs(edge("C->A").along! - edge("A->C").along!)).toBeGreaterThan(5);
    // Every hop stays in the gap: past its own rank, clear of the next rank (and its chapter tabs).
    const step = flow === "down" ? 92 : NODE_WIDTH + 64;
    for (const e of l.edges.filter((x) => x.route === "hop")) {
      const rankAlong = node(l, e.from).rank * step;
      for (const p of pathPoints(l, e.id)) {
        const along = flow === "down" ? p.y : p.x;
        expect(along).toBeGreaterThanOrEqual(rankAlong + (flow === "down" ? NODE_HEIGHT : NODE_WIDTH) / 2 - 0.01);
        expect(along).toBeLessThan(rankAlong + step - (flow === "down" ? NODE_HEIGHT / 2 + NODE_TAB : NODE_WIDTH / 2));
      }
    }
  });

  it.each(["down", "right"] as const)("lets an arc end hemmed in by its own rank leave from its before/after side (%s)", (flow) => {
    const l = layoutMap({ ...crowded, flow });
    const edge = (id: string) => l.edges.find((e) => e.id === id)!;
    const [before, after] = flow === "down" ? ["top", "bottom"] : ["left", "right"];
    // B sits between A and C: it leaves through its after side and joins the arc past C or A.
    expect(edge("B->E")).toMatchObject({ route: "arc", sourceSide: after });
    expect(edge("B->E").sourceVia).toBeDefined();
    expect(edge("B->E").targetVia).toBeUndefined();
    // G sits between F and H: the arc lands on its before side.
    expect(edge("A->G")).toMatchObject({ route: "arc", targetSide: before });
    expect(edge("A->G").targetVia).toBeDefined();
    // E→A picks A's free side, so A needs no via.
    expect(edge("E->A").targetVia).toBeUndefined();
    // The path is one continuous line: out of B, across to the via, then the arc.
    const e = edge("B->E");
    const curves = edgeCurves(e, flow, handlePoint(node(l, "B"), e.sourceSide), handlePoint(node(l, "E"), e.targetSide))!;
    expect(curves).toHaveLength(2);
    expect(curves[0]![3]).toEqual(curves[1]![0]);
    expect(curvesPath(curves)).toMatch(/^M[-\d.]+,[-\d.]+ C.+ C.+$/);
  });

  it("bounds every node (with its chapter tab) and every arc", () => {
    const l = layout();
    const { x, y, width, height } = l.bounds;
    for (const n of l.nodes) {
      expect(n.x - NODE_WIDTH / 2).toBeGreaterThanOrEqual(x);
      expect(n.x + NODE_WIDTH / 2).toBeLessThanOrEqual(x + width);
      expect(n.y - NODE_HEIGHT / 2 - NODE_TAB).toBeGreaterThanOrEqual(y);
      expect(n.y + NODE_HEIGHT / 2).toBeLessThanOrEqual(y + height);
    }
    for (const e of l.edges.filter((a) => a.route === "arc")) {
      for (const p of pathPoints(l, e.id)) {
        expect(p.x).toBeGreaterThanOrEqual(x - 0.5);
        expect(p.x).toBeLessThanOrEqual(x + width + 0.5);
      }
    }
    // A hop under the last rank (F→H) is inside the bounds too.
    const c = layoutMap({ ...crowded, flow: "down" });
    for (const e of c.edges.filter((a) => a.route !== "flow")) {
      for (const p of pathPoints(c, e.id)) {
        expect(p.y).toBeLessThanOrEqual(c.bounds.y + c.bounds.height + 0.5);
        expect(p.x).toBeGreaterThanOrEqual(c.bounds.x - 0.5);
        expect(p.x).toBeLessThanOrEqual(c.bounds.x + c.bounds.width + 0.5);
      }
    }
  });

  it("handles a replay without modules", () => {
    const l = layoutMap({ modules: [], edges: [], chapters, flow: "down" });
    expect(l).toMatchObject({ nodes: [], edges: [], ranks: 0, bounds: { width: 0, height: 0 } });
  });
});

describe("fitViewport", () => {
  const PADDING = 14;
  /** One module per chapter, each using the one before: a map with `n` ranks. */
  const chain = (n: number) => {
    const ids = Array.from({ length: n }, (_, i) => `m${i + 1}`);
    return {
      modules: ids.map(mod),
      edges: ids.slice(1).map((id, i) => ({ from: id, to: ids[i]! })),
      chapters: ids.map((id, i) => chap(i + 1, [id])),
    };
  };
  /** The flow-coordinate window a viewport shows inside the padding. */
  const visible = (vp: { x: number; y: number; zoom: number }, width: number, height: number) => ({
    left: (PADDING - vp.x) / vp.zoom,
    right: (width - PADDING - vp.x) / vp.zoom,
    top: (PADDING - vp.y) / vp.zoom,
    bottom: (height - PADDING - vp.y) / vp.zoom,
  });

  it("fits a small map whole, centred, at no more than maxZoom", () => {
    const l = layout("down");
    const vp = fitViewport({ width: 440, height: 560, bounds: l.bounds, focus: null, padding: PADDING, maxZoom: 1.15 });
    expect(vp.zoom).toBeGreaterThanOrEqual(MIN_FIT_ZOOM);
    const w = visible(vp, 440, 560);
    expect(w.left).toBeLessThanOrEqual(l.bounds.x + 0.01);
    expect(w.right).toBeGreaterThanOrEqual(l.bounds.x + l.bounds.width - 0.01);
    expect(w.top).toBeLessThanOrEqual(l.bounds.y + 0.01);
    expect(w.bottom).toBeGreaterThanOrEqual(l.bounds.y + l.bounds.height - 0.01);
    expect(fitViewport({ width: 4000, height: 4000, bounds: l.bounds, focus: null, padding: PADDING, maxZoom: 1.15 }).zoom).toBe(1.15);
  });

  it.each(["down", "right"] as const)("keeps labels readable on a 16-module map by following the current chapter (%s)", (flow) => {
    const l = layoutMap({ ...chain(16), flow });
    const [width, height] = flow === "down" ? [360, 450] : [900, 440];
    const whole = Math.min((width - 2 * PADDING) / l.bounds.width, (height - 2 * PADDING) / l.bounds.height);
    expect(whole).toBeLessThan(MIN_FIT_ZOOM); // fitting it all would shrink the 13.5 px labels below 8 px

    for (const current of ["m1", "m9", "m16"]) {
      const focus = nodesBox(l, new Set([current]))!;
      const vp = fitViewport({ width, height, bounds: l.bounds, focus, padding: PADDING, maxZoom: 1.15 });
      expect(vp.zoom).toBe(MIN_FIT_ZOOM);
      expect(13.5 * vp.zoom).toBeGreaterThanOrEqual(8);
      // The current chapter's module is on screen…
      const w = visible(vp, width, height);
      expect(focus.x).toBeGreaterThanOrEqual(w.left - 0.01);
      expect(focus.x + focus.width).toBeLessThanOrEqual(w.right + 0.01);
      expect(focus.y).toBeGreaterThanOrEqual(w.top - 0.01);
      expect(focus.y + focus.height).toBeLessThanOrEqual(w.bottom + 0.01);
      // …and the view never scrolls past the drawing's edges.
      if (flow === "down") {
        expect(w.top).toBeGreaterThanOrEqual(l.bounds.y - 0.01);
        expect(w.bottom).toBeLessThanOrEqual(l.bounds.y + l.bounds.height + 0.01);
      } else {
        expect(w.left).toBeGreaterThanOrEqual(l.bounds.x - 0.01);
        expect(w.right).toBeLessThanOrEqual(l.bounds.x + l.bounds.width + 0.01);
      }
    }
  });

  it("boxes the current chapter's modules, or nothing when it has none on the map", () => {
    const l = layout("down");
    const box = nodesBox(l, new Set(["m-payments", "m-renewal"]))!;
    expect(box.y).toBe(node(l, "m-renewal").y - NODE_HEIGHT / 2 - NODE_TAB);
    expect(box.y + box.height).toBe(node(l, "m-payments").y + NODE_HEIGHT / 2);
    expect(nodesBox(l, new Set(["m-ghost"]))).toBeNull();
  });
});

describe("chapterLighting", () => {
  it("chapter 1: its modules glow, the rest are unlit", () => {
    const lit = chapterLighting(chapters, 0);
    expect(moduleLit(lit, "m-db")).toBe("current");
    for (const id of ["m-pricing", "m-renewal", "m-payments", "m-webhooks", "m-receipts", "m-ui"]) {
      expect(moduleLit(lit, id)).toBe("unlit");
    }
    expect(lit.alert).toBe(false);
  });

  it("later chapters: current glows, earlier chapters stay dimly lit, later ones unlit", () => {
    const lit = chapterLighting(chapters, 3); // c4: payments + renewal
    expect(moduleLit(lit, "m-payments")).toBe("current");
    expect(moduleLit(lit, "m-renewal")).toBe("current"); // also in c3, but current wins
    expect(moduleLit(lit, "m-db")).toBe("seen");
    expect(moduleLit(lit, "m-pricing")).toBe("seen");
    expect(moduleLit(lit, "m-webhooks")).toBe("unlit");
    expect(moduleLit(lit, "m-ui")).toBe("unlit");
  });

  it("raises the alarm only for a high-risk chapter with a plot twist", () => {
    expect(chapterLighting(chapters, 3).alert).toBe(true);
    expect(chapterLighting(chapters, 2).alert).toBe(false); // medium risk
    const noTwist = chapters.map((c) => (c.order === 4 ? { ...c, risk: { level: "high" as const } } : c));
    expect(chapterLighting(noTwist, 3).alert).toBe(false);
  });

  it("edges from the current chapter to built modules are current; edges between lit modules are seen", () => {
    const lit = chapterLighting(chapters, 3);
    expect(edgeLit(lit, { from: "m-renewal", to: "m-db" })).toBe("current");
    expect(edgeLit(lit, { from: "m-renewal", to: "m-payments" })).toBe("current");
    expect(edgeLit(lit, { from: "m-pricing", to: "m-db" })).toBe("seen");
    expect(edgeLit(lit, { from: "m-ui", to: "m-pricing" })).toBe("unlit");
  });

  it("never lights an edge toward a module that isn't built yet, even from the current chapter", () => {
    // Chapter 4 (payments, renewal): webhooks only arrive in chapter 5.
    expect(edgeLit(chapterLighting(chapters, 3), { from: "m-webhooks", to: "m-payments" })).toBe("unlit");
    // Chapter 1 builds the database alone: every edge into it comes from a later module.
    const first = chapterLighting(chapters, 0);
    for (const edge of replay.edges.filter((e) => e.to === "m-db" || e.from === "m-db")) {
      expect(edgeLit(first, edge)).toBe("unlit");
    }
  });
});
