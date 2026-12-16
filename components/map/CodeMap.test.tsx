// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema } from "@/lib/replay/schema";
import { ReplayView } from "@/components/player/ReplayView";
import { CodeMap } from "./CodeMap";

const replay = ReplaySchema.parse(demo);
const chapters = [...replay.chapters].sort((a, b) => a.order - b.order);

/**
 * xyflow needs a ResizeObserver to size its pane. jsdom has none; this one never fires, so nodes
 * keep the width, height and handles CodeMap gives them (no DOM measuring, no DOMMatrix needed).
 */
class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const nodes = () => screen.getAllByTestId("map-node");
const nodeEl = (id: string) => document.querySelector<HTMLElement>(`[data-testid="map-node"][data-module-id="${id}"]`)!;
const litOf = (id: string) => nodeEl(id).getAttribute("data-lit");
const edgeEls = () => Array.from(document.querySelectorAll<SVGGElement>(".react-flow__edge"));
const edgeEl = (from: string, to: string) => document.querySelector<SVGGElement>(`.react-flow__edge[data-id="${from}->${to}"]`)!;

beforeEach(() => vi.stubGlobal("ResizeObserver", QuietResizeObserver));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CodeMap", () => {
  it("renders one node per module and every edge", () => {
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    expect(nodes().map((n) => n.getAttribute("data-module-id")).sort()).toEqual(replay.modules.map((m) => m.id).sort());
    expect(nodes().map((n) => n.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Subscription model")]));
    expect(edgeEls().map((e) => e.getAttribute("data-id")).sort()).toEqual(
      replay.edges.map((e) => `${e.from}->${e.to}`).sort(),
    );
    // Every edge draws a path.
    for (const e of edgeEls()) expect(e.querySelector("path")?.getAttribute("d")).toMatch(/^M/);
  });

  it("glows the current chapter's modules, dims earlier ones and leaves later ones unlit", () => {
    const { rerender } = render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    expect(litOf("m-db")).toBe("current");
    expect(litOf("m-pricing")).toBe("unlit");

    rerender(<CodeMap replay={replay} chapters={chapters} currentIndex={2} />); // c3: renewal, db, pricing
    expect(litOf("m-renewal")).toBe("current");
    expect(litOf("m-db")).toBe("current");
    expect(litOf("m-payments")).toBe("unlit");

    rerender(<CodeMap replay={replay} chapters={chapters} currentIndex={4} />); // c5: webhooks, receipts, db
    expect(litOf("m-webhooks")).toBe("current");
    expect(litOf("m-pricing")).toBe("seen");
    expect(litOf("m-payments")).toBe("seen");
    expect(litOf("m-ui")).toBe("unlit");
    expect(nodeEl("m-webhooks").className).toContain("fr-node--current");
    expect(nodeEl("m-pricing").className).toContain("fr-node--seen");
    expect(nodeEl("m-ui").className).toContain("fr-node--unlit");
  });

  it("animates exactly the edges that touch the current chapter's modules", () => {
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={1} />); // c2: pricing
    const current = new Set(chapters[1]!.modules);
    for (const e of replay.edges) {
      const touches = current.has(e.from) || current.has(e.to);
      const el = edgeEl(e.from, e.to);
      expect(el.classList.contains("animated"), `${e.from}->${e.to}`).toBe(touches);
      expect(el.classList.contains("fr-edge--current")).toBe(touches);
    }
  });

  it("flashes a high-risk plot-twist chapter's modules red, with a Plot twist badge", () => {
    const { rerender } = render(<CodeMap replay={replay} chapters={chapters} currentIndex={2} />);
    expect(screen.queryByTestId("map-plot-twist")).toBeNull();
    expect(document.querySelector("[data-alert]")).toBeNull();

    rerender(<CodeMap replay={replay} chapters={chapters} currentIndex={3} />); // c4: high risk + plot twist
    const alerted = Array.from(document.querySelectorAll("[data-alert='true']")).map((n) => n.getAttribute("data-module-id"));
    expect(alerted.sort()).toEqual(["m-payments", "m-renewal"]);
    expect(nodeEl("m-payments").className).toContain("fr-node--alert");
    expect(edgeEl("m-renewal", "m-payments").classList.contains("fr-edge--alert")).toBe(true);
    expect(screen.getByTestId("map-plot-twist").textContent).toContain("Plot twist");
    expect(screen.getByTestId("map-summary").textContent).toBe("Chapter 4 lights up Renewal job, Payments. Plot twist.");
  });

  it("follows the player's chapter (smoke test inside ReplayView)", () => {
    render(<ReplayView replay={replay} />);
    expect(nodes()).toHaveLength(replay.modules.length);
    expect(litOf("m-db")).toBe("current");
    for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(litOf("m-payments")).toBe("current");
    expect(screen.getByTestId("map-plot-twist")).toBeTruthy();
  });

  it("skips the drawing where ResizeObserver doesn't exist, but still says what is lit", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    expect(screen.queryAllByTestId("map-node")).toHaveLength(0);
    expect(screen.getByTestId("map-summary").textContent).toBe("Chapter 1 lights up Subscription model.");
  });
});
