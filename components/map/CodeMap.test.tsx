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
/**
 * The drawing is loaded on demand (React.lazy): wait for it once per render. The first import of
 * xyflow can take over a second when the whole suite runs in parallel.
 */
const drawn = () => screen.findAllByTestId("map-node", undefined, { timeout: 5000 });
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
  it("renders one node per module and every edge", async () => {
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    await drawn();
    expect(nodes().map((n) => n.getAttribute("data-module-id")).sort()).toEqual(replay.modules.map((m) => m.id).sort());
    expect(nodes().map((n) => n.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Subscription model")]));
    expect(edgeEls().map((e) => e.getAttribute("data-id")).sort()).toEqual(
      replay.edges.map((e) => `${e.from}->${e.to}`).sort(),
    );
    // Every edge draws a path.
    for (const e of edgeEls()) expect(e.querySelector("path")?.getAttribute("d")).toMatch(/^M/);
  });

  it("glows the current chapter's modules, dims earlier ones and leaves later ones unlit", async () => {
    const { rerender } = render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    await drawn();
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

  it("animates exactly the edges from the current chapter's modules to built ones, with a glow underlay", async () => {
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={1} />); // c2: pricing
    await drawn();
    const current = new Set(chapters[1]!.modules);
    const built = new Set(chapters.slice(0, 2).flatMap((c) => c.modules));
    let lit = 0;
    for (const e of replay.edges) {
      // Never toward a module no chapter has built yet (the UI, renewal job...).
      const touches = (current.has(e.from) && built.has(e.to)) || (current.has(e.to) && built.has(e.from));
      if (touches) lit++;
      const el = edgeEl(e.from, e.to);
      expect(el.classList.contains("animated"), `${e.from}->${e.to}`).toBe(touches);
      expect(el.classList.contains("fr-edge--current")).toBe(touches);
      expect(el.querySelector(".fr-edge__glow") !== null, `${e.from}->${e.to} glow`).toBe(touches);
    }
    expect(lit).toBe(1); // pricing → database
    expect(edgeEl("m-ui", "m-pricing").classList.contains("animated")).toBe(false);
  });

  it("numbers the plot twist in its badge when the replay has several", async () => {
    const twisted = chapters.map((c) =>
      c.order === 5 ? { ...c, risk: { level: "high" as const, plotTwist: { text: "Webhooks replay.", hunkId: c.hunkIds[0]! } } } : c,
    );
    const { rerender } = render(<CodeMap replay={replay} chapters={twisted} currentIndex={3} />);
    await drawn();
    expect(screen.getByTestId("map-plot-twist").textContent).toContain("Plot twist 1 of 2");
    expect(screen.getByTestId("map-summary").textContent).toBe("Chapter 4 lights up Renewal job, Payments. Plot twist 1 of 2.");
    rerender(<CodeMap replay={replay} chapters={twisted} currentIndex={4} />);
    expect(screen.getByTestId("map-plot-twist").textContent).toContain("Plot twist 2 of 2");
  });

  it("flashes a high-risk plot-twist chapter's modules red, with a Plot twist badge", async () => {
    const { rerender } = render(<CodeMap replay={replay} chapters={chapters} currentIndex={2} />);
    await drawn();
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

  it("follows the player's chapter (smoke test inside ReplayView)", async () => {
    render(<ReplayView replay={replay} />);
    expect(await drawn()).toHaveLength(replay.modules.length);
    expect(litOf("m-db")).toBe("current");
    for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(litOf("m-payments")).toBe("current");
    expect(screen.getByTestId("map-plot-twist")).toBeTruthy();
  });

  it("runs left → right in a wide panel unless the flow is pinned (the inline map below lg runs down)", () => {
    // A 704 x 440 panel: the inline map at 768 px.
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 704, height: 440, top: 0, left: 0, right: 704, bottom: 440, x: 0, y: 0 } as DOMRect);
    try {
      render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
      expect(screen.getByTestId("code-map-canvas").getAttribute("data-flow")).toBe("right");
      cleanup();

      render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} flow="down" />);
      expect(screen.getByTestId("code-map-canvas").getAttribute("data-flow")).toBe("down");
    } finally {
      rect.mockRestore();
    }
  });

  it("keeps the drawing out of the keyboard and screen readers: inert, aria-hidden, no attribution stop", async () => {
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    await drawn();
    const canvas = screen.getByTestId("code-map-canvas");
    expect(canvas.getAttribute("aria-hidden")).toBe("true");
    expect(canvas.hasAttribute("inert")).toBe(true);
    // xyflow's attribution is a link: inside the inert drawing it can't be tabbed to.
    const link = canvas.querySelector("a");
    expect(link).not.toBeNull();
    expect(link!.closest("[inert]")).toBe(canvas);
  });

  it("adds no global key bindings, so Space, Shift, Ctrl and Backspace keep their defaults", async () => {
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    await drawn();
    // A button-like control that isn't a <button>: xyflow's default Space (pan) binding cancels
    // Space there, so it would never activate.
    const control = document.createElement("div");
    control.setAttribute("role", "button");
    control.tabIndex = 0;
    document.body.append(control);
    try {
      for (const [key, code] of [[" ", "Space"], ["Shift", "ShiftLeft"], ["Control", "ControlLeft"], ["Meta", "MetaLeft"], ["Backspace", "Backspace"]]) {
        expect(fireEvent.keyDown(control, { key, code }), key).toBe(true);
        fireEvent.keyUp(control, { key, code });
      }
    } finally {
      control.remove();
    }
  });

  it("loads xyflow only when the map draws (not with the page)", async () => {
    const { readFileSync } = await import("node:fs");
    const shell = readFileSync(`${process.cwd()}/components/map/CodeMap.tsx`, "utf8");
    expect(shell).not.toMatch(/from "@xyflow\/react"|from "\.\/(ModuleNode|MapEdge)"|\.css"/);
    expect(shell).toMatch(/lazy\(\(\) => import\("\.\/CodeMapFlow"\)/);
  });

  it("skips the drawing where ResizeObserver doesn't exist, but still says what is lit", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<CodeMap replay={replay} chapters={chapters} currentIndex={0} />);
    expect(screen.queryAllByTestId("map-node")).toHaveLength(0);
    expect(screen.getByTestId("map-summary").textContent).toBe("Chapter 1 lights up Subscription model.");
  });
});
