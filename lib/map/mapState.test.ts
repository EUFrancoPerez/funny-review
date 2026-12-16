import { describe, expect, it } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema, type Chapter, type Module } from "@/lib/replay/schema";
import {
  NODE_HEIGHT,
  NODE_TAB,
  NODE_WIDTH,
  chapterLighting,
  edgeLit,
  layoutMap,
  moduleLit,
  moduleRanks,
  type MapFlow,
  type MapLayout,
} from "./mapState";

const replay = ReplaySchema.parse(demo);
const chapters = [...replay.chapters].sort((a, b) => a.order - b.order);
const layout = (flow: MapFlow = "down") => layoutMap({ modules: replay.modules, edges: replay.edges, chapters, flow });
const node = (l: MapLayout, id: string) => l.nodes.find((n) => n.id === id)!;

/** Points along an edge's drawn path (the same cubic MapEdge draws for arcs). */
function arcPoints(l: MapLayout, id: string): { x: number; y: number }[] {
  const e = l.edges.find((x) => x.id === id)!;
  const anchor = (nodeId: string) => {
    const n = node(l, nodeId);
    const right = e.cross! > (l.flow === "down" ? n.x : n.y);
    return l.flow === "down"
      ? { x: n.x + (right ? NODE_WIDTH / 2 : -NODE_WIDTH / 2), y: n.y }
      : { x: n.x, y: n.y + (right ? NODE_HEIGHT / 2 : -NODE_HEIGHT / 2) };
  };
  const s = anchor(e.from);
  const t = anchor(e.to);
  const c1 = l.flow === "down" ? { x: e.cross!, y: s.y } : { x: s.x, y: e.cross! };
  const c2 = l.flow === "down" ? { x: e.cross!, y: t.y } : { x: t.x, y: e.cross! };
  return Array.from({ length: 41 }, (_, i) => {
    const u = i / 40;
    const a = (1 - u) ** 3;
    const b = 3 * u * (1 - u) ** 2;
    const c = 3 * u ** 2 * (1 - u);
    const d = u ** 3;
    return { x: a * s.x + b * c1.x + c * c2.x + d * t.x, y: a * s.y + b * c1.y + c * c2.y + d * t.y };
  });
}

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

  it.each(["down", "right"] as const)("draws arcs clear of every module they pass (%s)", (flow) => {
    const l = layout(flow);
    for (const e of l.edges.filter((x) => x.route === "arc")) {
      const lo = Math.min(node(l, e.from).rank, node(l, e.to).rank);
      const hi = Math.max(node(l, e.from).rank, node(l, e.to).rank);
      const passed = l.nodes.filter((n) => n.rank > lo && n.rank < hi);
      for (const p of arcPoints(l, e.id)) {
        for (const n of passed) {
          const inside = Math.abs(p.x - n.x) < NODE_WIDTH / 2 && Math.abs(p.y - n.y) < NODE_HEIGHT / 2;
          expect(inside, `${e.id} crosses ${n.id}`).toBe(false);
        }
      }
    }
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
      for (const p of arcPoints(l, e.id)) {
        expect(p.x).toBeGreaterThanOrEqual(x - 0.5);
        expect(p.x).toBeLessThanOrEqual(x + width + 0.5);
      }
    }
  });

  it("handles a replay without modules", () => {
    const l = layoutMap({ modules: [], edges: [], chapters, flow: "down" });
    expect(l).toMatchObject({ nodes: [], edges: [], ranks: 0, bounds: { width: 0, height: 0 } });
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

  it("edges touching the current chapter are current; edges between lit modules are seen", () => {
    const lit = chapterLighting(chapters, 3);
    expect(edgeLit(lit, { from: "m-renewal", to: "m-db" })).toBe("current");
    expect(edgeLit(lit, { from: "m-webhooks", to: "m-payments" })).toBe("current");
    expect(edgeLit(lit, { from: "m-pricing", to: "m-db" })).toBe("seen");
    expect(edgeLit(lit, { from: "m-ui", to: "m-pricing" })).toBe("unlit");
  });
});
