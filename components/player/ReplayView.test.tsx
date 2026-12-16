// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import brewlyDemo from "@/data/preloaded/eufrancoperez-funny-review-demo-1.json";
import { ReplaySchema, type Chapter } from "@/lib/replay/schema";
import { chapterIcon, chapterNumber, RISK_LABEL } from "@/lib/player/format";
import { ReplayView } from "./ReplayView";

const replay = ReplaySchema.parse(demo);
const hunkText = (id: string) => replay.hunks.find((h) => h.id === id)!.text;
const chapter = (order: number) => replay.chapters.find((c) => c.order === order)!;

const card = () => screen.getByTestId("chapter-card");
const currentChapterId = () => card().getAttribute("data-chapter-id");
const prevButton = () => screen.getByRole("button", { name: "Prev" });
const nextButton = () => screen.getByRole("button", { name: "Next" });
const pressKey = (key: string, target: Element | Window = window) => fireEvent.keyDown(target, { key });
const isAriaDisabled = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true";

/** jsdom does no layout, so pin the sizes a test needs. */
function setSize(el: Element, sizes: Partial<Record<"scrollWidth" | "clientWidth", number>>) {
  for (const [key, value] of Object.entries(sizes)) Object.defineProperty(el, key, { configurable: true, value });
}

/** The diff text the viewer shows for one hunk: its @@ line, then every patch line. */
function shownText(hunkEl: HTMLElement): string {
  return Array.from(hunkEl.querySelectorAll("[data-diff-line]"))
    .map((cell) => cell.textContent)
    .join("\n");
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ReplayView: header", () => {
  it("shows the PR title linked to GitHub, +adds −dels, file count, and code lines → chapters with the review time", () => {
    render(<ReplayView replay={replay} />);

    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toBe("feat: coffee subscriptions with auto-renew, payment retries and receipts");
    expect(within(title).getByRole("link").getAttribute("href")).toBe(replay.pr.url);
    expect(screen.getByText("brewly/brewly-web#482")).toBeTruthy();
    expect(screen.getByText("+343")).toBeTruthy();
    expect(screen.getByText("−13")).toBeTruthy();
    expect(screen.getByText("17 files")).toBeTruthy();
    expect(screen.getByTestId("lines-to-chapters").textContent).toBe("344 code lines → 6 chapters");
    expect(screen.getByTestId("review-time").textContent).toBe("~4 min review · 12 filler lines skipped");
  });
});

describe("ReplayView: chapter rail", () => {
  it("lists every chapter with number, title, intent icon and risk badge", () => {
    render(<ReplayView replay={replay} />);
    const items = within(screen.getByRole("navigation", { name: "Chapters" })).getAllByTestId("rail-chapter");

    expect(items).toHaveLength(6);
    items.forEach((item, i) => {
      const c: Chapter = replay.chapters[i]!;
      expect(item.textContent).toContain(chapterNumber(c.order));
      expect(within(item).getByTestId("rail-title").textContent).toBe(c.title);
      expect(item.textContent).toContain(c.funnyTitle);
      expect(within(item).getByRole("img", { name: chapterIcon(c).label })).toBeTruthy();
      const badge = within(item).getByTestId("risk-badge");
      expect(badge.getAttribute("data-risk")).toBe(c.risk.level);
      expect(badge.textContent).toContain(RISK_LABEL[c.risk.level]);
    });
  });

  it("shows the coverage meter", () => {
    render(<ReplayView replay={replay} />);
    expect(screen.getByTestId("coverage").textContent).toBe("100% of 344 lines covered");
  });

  it("formats big coverage numbers with thousands separators", () => {
    render(<ReplayView replay={{ ...replay, stats: { totalLines: 2431, coveredLines: 2431, estMinutes: 6 } }} />);
    expect(screen.getByTestId("coverage").textContent).toBe("100% of 2,431 lines covered");
  });

  it("jumps to a chapter when its rail item is clicked", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getAllByTestId("rail-chapter")[4]!.querySelector("button")!);
    expect(currentChapterId()).toBe("c5");
  });

  it("styles the Unsorted chapter as such", () => {
    const unsorted = { ...chapter(6), id: "c7", order: 7, title: "Unsorted", unsorted: true, hunkIds: [], files: [] };
    render(<ReplayView replay={{ ...replay, chapters: [...replay.chapters, unsorted] }} />);
    const item = screen.getAllByTestId("rail-chapter")[6]!;
    expect(within(item).getByRole("img", { name: "Unsorted" })).toBeTruthy();
  });
});

describe("ReplayView: chapter card and diff viewer", () => {
  it("shows the why and only this chapter's hunks, with GitHub's exact text", () => {
    render(<ReplayView replay={replay} />);
    const c1 = chapter(1);

    expect(screen.getByTestId("chapter-why").textContent).toContain(c1.why);
    expect(screen.queryByTestId("plot-twist")).toBeNull();

    const hunks = screen.getAllByTestId("hunk");
    expect(hunks.map((h) => h.getAttribute("data-hunk-id")).sort()).toEqual([...c1.hunkIds].sort());
    for (const el of hunks) expect(shownText(el)).toBe(hunkText(el.getAttribute("data-hunk-id")!));

    // Chapter 4's retry hunk is nowhere on chapter 1.
    expect(document.body.textContent).not.toContain("chargeWithRetry");
  });

  it("groups hunks under a file header with path and status", () => {
    render(<ReplayView replay={replay} />);
    const files = screen.getAllByTestId("diff-file");
    expect(files).toHaveLength(3);
    expect(files[0]!.textContent).toContain("prisma/schema.prisma");
    expect(files[0]!.textContent).toContain("modified");
  });

  it("shows the plot twist callout and highlights the hunk it points at", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getAllByTestId("rail-chapter")[3]!.querySelector("button")!);
    const c4 = chapter(4);

    const twist = screen.getByTestId("plot-twist");
    expect(twist.textContent).toContain("Plot twist");
    expect(twist.textContent).toContain(c4.risk.plotTwist!.text);

    const hunks = screen.getAllByTestId("hunk");
    expect(hunks.map((h) => h.getAttribute("data-hunk-id"))).toEqual(["H5", "H6", "H7"]);
    const target = hunks.find((h) => h.getAttribute("data-plot-twist"))!;
    expect(target.getAttribute("data-hunk-id")).toBe("H7");
    expect(shownText(target)).toBe(hunkText("H7"));

    fireEvent.click(within(twist).getByRole("button", { name: /show me the hunk/i }));
    expect(document.getElementById("hunk-H7")).toBe(target);
  });

  it("numbers the plot twists, marks them in the rail, and jumps to the exact line a twist names", () => {
    // The demo PR: plot twists in chapters 4, 5 and 6; chapter 4's points at line 82 of H44.
    const brewly = ReplaySchema.parse(brewlyDemo);
    const scrolled: Element[] = [];
    const scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
    try {
      render(<ReplayView replay={brewly} />);
      const rail = screen.getAllByTestId("rail-chapter");
      expect(rail.map((item) => within(item).queryByTestId("rail-plot-twist")?.getAttribute("aria-label") ?? null)).toEqual([
        null,
        null,
        null,
        "Plot twist 1 of 3",
        "Plot twist 2 of 3",
        "Plot twist 3 of 3",
        null,
      ]);

      fireEvent.click(rail[3]!.querySelector("button")!);
      const twist = screen.getByTestId("plot-twist");
      expect(within(twist).getByTestId("plot-twist-label").textContent).toBe("Plot twist 1 of 3");

      const line = screen.getByTestId("plot-twist-line");
      expect(line.closest("[data-hunk-id]")!.getAttribute("data-hunk-id")).toBe("H44");
      expect(line.textContent).toContain("provider.charge(request, { timeoutMs: policy.timeoutMs });");
      expect(line.textContent).toContain("82");
      expect(screen.getAllByTestId("plot-twist-line")).toHaveLength(1);

      fireEvent.click(within(twist).getByRole("button", { name: /show me the hunk/i }));
      expect(scrolled.at(-1)).toBe(line);
      expect(scrollIntoView).toHaveBeenLastCalledWith(expect.objectContaining({ block: "center" }));
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("scrolls to the hunk when the twist names no line, or a line the hunk doesn't show", () => {
    const c4 = chapter(4);
    const offLine = {
      ...replay,
      chapters: replay.chapters.map((c) =>
        c.id === c4.id ? { ...c, risk: { ...c.risk, plotTwist: { ...c.risk.plotTwist!, line: 99_999 } } } : c,
      ),
    };
    const scrolled: Element[] = [];
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: function (this: Element) {
        scrolled.push(this);
      },
    });
    try {
      render(<ReplayView replay={offLine} />);
      fireEvent.click(screen.getAllByTestId("rail-chapter")[3]!.querySelector("button")!);
      expect(screen.queryByTestId("plot-twist-line")).toBeNull();
      fireEvent.click(within(screen.getByTestId("plot-twist")).getByRole("button", { name: /show me the hunk/i }));
      expect(scrolled.at(-1)).toBe(document.getElementById("hunk-H7"));
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("lists diffless files as 'No diff available' with the reason", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getAllByTestId("rail-chapter")[5]!.querySelector("button")!);
    const noDiff = screen.getByTestId("no-diff-file");
    expect(noDiff.textContent).toContain("public/images/plan-picker-hero.png");
    expect(noDiff.textContent).toContain("No diff available.");
    expect(noDiff.textContent).toMatch(/binary or empty/i);
  });
});

describe("ReplayView: the rail follows the current chapter", () => {
  /** jsdom has no layout: pin a box for the rail's list and for its chapter buttons. */
  function layOut(list: HTMLElement, rowHeight: number, listHeight: number) {
    vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => ({ top: 0, bottom: listHeight }) as DOMRect);
    screen.getAllByTestId("rail-chapter").forEach((item, i) => {
      const button = item.querySelector("button")!;
      vi.spyOn(button, "getBoundingClientRect").mockImplementation(() => {
        const top = i * rowHeight - list.scrollTop;
        return { top, bottom: top + rowHeight } as DOMRect;
      });
    });
  }

  it("scrolls only the rail's own list to keep the current chapter in view", () => {
    render(<ReplayView replay={replay} />);
    const list = screen.getByTestId("rail-list");
    let scrollTop = 0;
    Object.defineProperty(list, "scrollTop", { configurable: true, get: () => scrollTop });
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => {
      scrollTop = top ?? 0;
    });
    Object.defineProperty(list, "scrollTo", { configurable: true, value: scrollTo });
    layOut(list, 100, 350);

    fireEvent.click(nextButton()); // chapter 2: in view, nothing to do
    expect(scrollTo).not.toHaveBeenCalled();

    for (let i = 0; i < 4; i++) fireEvent.click(nextButton()); // chapter 6: below the fold
    expect(scrollTo).toHaveBeenCalled();
    expect(scrollTo.mock.calls.at(-1)![0]).toMatchObject({ top: 600 - 350 + 8 });

    fireEvent.click(screen.getAllByTestId("rail-chapter")[0]!.querySelector("button")!); // back to the top
    expect(scrollTo.mock.calls.at(-1)![0]).toMatchObject({ top: -8 });
    // The page itself never scrolls for this (below lg the rail sits above the card).
    expect(scrollTo.mock.contexts.every((ctx) => ctx === list)).toBe(true);
  });

  it("scrolls the strip sideways below lg, where the chapters sit in a row", () => {
    render(<ReplayView replay={replay} />);
    const list = screen.getByTestId("rail-list");
    let scrollLeft = 0;
    Object.defineProperty(list, "scrollLeft", { configurable: true, get: () => scrollLeft });
    const scrollTo = vi.fn(({ left }: ScrollToOptions) => {
      scrollLeft = left ?? scrollLeft;
    });
    Object.defineProperty(list, "scrollTo", { configurable: true, value: scrollTo });
    // A 390 px strip of 256 px chips (8 px apart), every chip inside the strip's height.
    const chip = 256 + 8;
    vi.spyOn(list, "getBoundingClientRect").mockImplementation(
      () => ({ top: 0, bottom: 110, left: 0, right: 390 }) as DOMRect,
    );
    screen.getAllByTestId("rail-chapter").forEach((item, i) => {
      vi.spyOn(item.querySelector("button")!, "getBoundingClientRect").mockImplementation(() => {
        const left = 12 + i * chip - list.scrollLeft;
        return { top: 10, bottom: 100, left, right: left + 256 } as DOMRect;
      });
    });

    fireEvent.click(nextButton()); // chapter 2 runs past the right edge (12 + 264 + 256 = 532)
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo.mock.calls[0]![0]).toEqual({ left: 532 - 390 + 8, behavior: "smooth" });

    fireEvent.click(prevButton()); // back to chapter 1, off the left edge: it scrolls to 8 px in
    expect(scrollTo.mock.calls.at(-1)![0]).toEqual({ left: 12 - 8, behavior: "smooth" });
    expect(scrollTo.mock.contexts.every((ctx) => ctx === list)).toBe(true);
  });
});

describe("ReplayView: small screens", () => {
  /** matchMedia that answers the lg query (min-width: 64rem) with `wide`. */
  function screenWidth(wide: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width") ? wide : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }

  it("puts the map in the chapter card, before the diff, below lg", () => {
    screenWidth(false);
    render(<ReplayView replay={replay} />);
    const map = screen.getByTestId("map-slot");
    expect(card().contains(map)).toBe(true);
    expect(map.getAttribute("data-inline")).toBe("true");
    expect(map.compareDocumentPosition(screen.getByTestId("diff-viewer")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // It stays there, one map, from chapter to chapter: the same element, so the map's lights
    // and pan glide to the next chapter instead of remounting blank and fading in again.
    const intro = screen.getByTestId("chapter-why");
    fireEvent.click(nextButton());
    expect(currentChapterId()).toBe("c2");
    expect(screen.getAllByTestId("map-slot")).toHaveLength(1);
    expect(screen.getByTestId("map-slot")).toBe(map);
    expect(card().contains(map)).toBe(true);
    // The chapter's own parts are new (they rise in fresh).
    expect(screen.getByTestId("chapter-why")).not.toBe(intro);
  });

  it("runs the inline map top → bottom, even in a wide band above sm", () => {
    screenWidth(false);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 704, height: 440, top: 0, left: 0, right: 704, bottom: 440, x: 0, y: 0 } as DOMRect);
    try {
      render(<ReplayView replay={replay} />);
      expect(screen.getByTestId("code-map-canvas").getAttribute("data-flow")).toBe("down");
    } finally {
      rect.mockRestore();
    }
  });

  it("keeps the map in the right-hand column from lg up, and without matchMedia", () => {
    screenWidth(true);
    render(<ReplayView replay={replay} />);
    expect(card().contains(screen.getByTestId("map-slot"))).toBe(false);
    expect(screen.getByTestId("map-slot").hasAttribute("data-inline")).toBe(false);
    cleanup();
    vi.unstubAllGlobals();

    render(<ReplayView replay={replay} />);
    expect(screen.getAllByTestId("map-slot")).toHaveLength(1);
    expect(card().contains(screen.getByTestId("map-slot"))).toBe(false);
  });

  it("follows the screen across the lg breakpoint", () => {
    let wide = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return query.includes("min-width") ? wide : false;
      },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }));
    render(<ReplayView replay={replay} />);
    expect(card().contains(screen.getByTestId("map-slot"))).toBe(false);

    act(() => {
      wide = false;
      listeners.forEach((fn) => fn());
    });
    expect(card().contains(screen.getByTestId("map-slot"))).toBe(true);
  });
});

describe("ReplayView: navigation", () => {
  it("moves with Prev/Next and the arrow keys, without wrapping", () => {
    render(<ReplayView replay={replay} />);

    expect(currentChapterId()).toBe("c1");
    expect(isAriaDisabled(prevButton())).toBe(true);
    pressKey("ArrowLeft");
    expect(currentChapterId()).toBe("c1");

    pressKey("ArrowRight");
    expect(currentChapterId()).toBe("c2");
    fireEvent.click(nextButton());
    expect(currentChapterId()).toBe("c3");
    fireEvent.click(prevButton());
    expect(currentChapterId()).toBe("c2");

    for (let i = 0; i < 4; i++) fireEvent.click(nextButton());
    expect(currentChapterId()).toBe("c6");
    // At the last chapter Next becomes Finish (the same, never-disabled button, so focus stays).
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.getByRole("button", { name: "Finish" }).hasAttribute("disabled")).toBe(false);
    pressKey("ArrowRight");
    expect(currentChapterId()).toBe("c6");

    pressKey("ArrowLeft");
    expect(currentChapterId()).toBe("c5");
  });

  it("ignores arrow keys while typing a reason", () => {
    render(<ReplayView replay={replay} />);
    pressKey("ArrowRight");
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    const input = screen.getByLabelText(/why reject this chapter/i);

    pressKey("ArrowRight", input);
    pressKey("ArrowLeft", input);
    expect(currentChapterId()).toBe("c2");
  });

  it("ignores arrow keys on the reject form's buttons, so a half-typed reason survives", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    fireEvent.change(screen.getByLabelText(/why reject this chapter/i), { target: { value: "half a thought" } });

    pressKey("ArrowRight", screen.getByRole("button", { name: "Reject chapter" }));
    pressKey("ArrowRight", screen.getByRole("button", { name: "Cancel" }));

    expect(currentChapterId()).toBe("c1");
    expect((screen.getByLabelText(/why reject this chapter/i) as HTMLInputElement).value).toBe("half a thought");
  });

  it("lets a focused diff that overflows sideways keep the arrow keys", () => {
    render(<ReplayView replay={replay} />);
    const scroller = screen.getAllByTestId("hunk")[0]!.querySelector<HTMLElement>("[data-diff-scroll]")!;

    setSize(scroller, { scrollWidth: 1400, clientWidth: 600 });
    expect(pressKey("ArrowRight", scroller)).toBe(true); // not prevented: the browser scrolls it
    expect(currentChapterId()).toBe("c1");

    // A diff that fits has nothing to scroll, so the arrows go back to changing chapters.
    setSize(scroller, { scrollWidth: 600, clientWidth: 600 });
    pressKey("ArrowRight", scroller);
    expect(currentChapterId()).toBe("c2");
  });

  it("announces the chapter in a live region at every width", () => {
    render(<ReplayView replay={replay} />);
    const announcer = screen.getByTestId("chapter-announcer");
    expect(announcer.getAttribute("role")).toBe("status");
    expect(announcer.className).toContain("sr-only");
    expect(announcer.textContent).toBe(`Chapter 1 of 6: ${chapter(1).title}`);

    pressKey("ArrowRight");
    expect(announcer.textContent).toBe(`Chapter 2 of 6: ${chapter(2).title}`);
  });
});

describe("ReplayView: scrolling", () => {
  it("scrolls the card column back to the top on a new chapter", () => {
    render(<ReplayView replay={replay} />);
    const scroller = card().parentElement!;
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo;

    pressKey("ArrowRight");
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  it("brings the card back into view when the page scrolls instead (below lg)", () => {
    render(<ReplayView replay={replay} />);
    const main = screen.getByRole("main");
    const scrollIntoView = vi.fn();
    main.scrollIntoView = scrollIntoView;

    // The reader is still above the card (on the rail, say): leave the page alone.
    main.getBoundingClientRect = () => ({ top: 400 }) as DOMRect;
    pressKey("ArrowRight");
    expect(scrollIntoView).not.toHaveBeenCalled();

    // The reader scrolled down into the card: the next chapter starts at its top.
    main.getBoundingClientRect = () => ({ top: -900 }) as DOMRect;
    pressKey("ArrowRight");
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });

  it.each([
    [false, "smooth"],
    [true, "auto"],
  ])("jumps to the plot twist hunk (reduced motion: %s, scroll: %s)", (reduce, behavior) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduce && query.includes("reduce"), media: query }));
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getAllByTestId("rail-chapter")[3]!.querySelector("button")!);
    const target = document.getElementById("hunk-H7")!;
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;

    fireEvent.click(screen.getByRole("button", { name: /show me the hunk/i }));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior, block: "center" });
  });
});

describe("ReplayView: verdicts", () => {
  it("Approve marks the chapter ✅ on the card and in the rail", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "✅ Approve" }));

    expect(screen.getByTestId("chapter-verdict").textContent).toContain("✅");
    expect(within(screen.getAllByTestId("rail-chapter")[0]!).getByRole("img", { name: "Approved" }).textContent).toBe("✅");
    expect(screen.getByRole("button", { name: "✓ Approved" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("Reject needs a non-empty one-line reason, then marks ❌ with the reason visible", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getAllByTestId("rail-chapter")[3]!.querySelector("button")!);
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));

    const input = screen.getByLabelText(/why reject this chapter/i);
    const confirm = screen.getByRole("button", { name: "Reject chapter" });
    expect(confirm.hasAttribute("disabled")).toBe(true);

    fireEvent.change(input, { target: { value: "    " } });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.submit(input.closest("form")!);
    expect(screen.queryByTestId("chapter-verdict")).toBeNull();

    fireEvent.change(input, { target: { value: "  Retries charge the card twice " } });
    expect(confirm.hasAttribute("disabled")).toBe(false);
    fireEvent.click(confirm);

    expect(screen.getByTestId("chapter-verdict").textContent).toContain("❌");
    expect(screen.getByTestId("reject-reason").textContent).toBe("Retries charge the card twice");
    // Below lg a long URL in the note wraps inside the banner.
    expect(screen.getByTestId("reject-reason").className).toContain("max-lg:[overflow-wrap:anywhere]");
    // Focus goes back to the Reject button, not <body>.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "✕ Rejected" }));
    const railItem = screen.getAllByTestId("rail-chapter")[3]!;
    expect(within(railItem).getByRole("img", { name: "Rejected" }).textContent).toBe("❌");
    expect(railItem.querySelector("button")!.getAttribute("title")).toContain("Rejected: Retries charge the card twice");
  });

  it("can change a rejection's reason, switch to approve, and undo", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    fireEvent.change(screen.getByLabelText(/why reject this chapter/i), { target: { value: "Missing index" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject chapter" }));

    fireEvent.click(screen.getByRole("button", { name: "✕ Rejected" }));
    const input = screen.getByLabelText(/why reject this chapter/i) as HTMLInputElement;
    expect(input.value).toBe("Missing index");
    fireEvent.change(input, { target: { value: "Missing index on customerId" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject chapter" }));
    expect(screen.getByTestId("reject-reason").textContent).toBe("Missing index on customerId");

    fireEvent.click(screen.getByRole("button", { name: "✅ Approve" }));
    expect(screen.getByTestId("chapter-verdict").textContent).toContain("✅");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByTestId("chapter-verdict")).toBeNull();
  });

  it("Undo hands focus to Approve, since the Undo button itself goes away", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    fireEvent.change(screen.getByLabelText(/why reject this chapter/i), { target: { value: "Missing index" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject chapter" }));

    const undo = screen.getByRole("button", { name: "Undo" });
    undo.focus();
    fireEvent.click(undo);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.queryByTestId("chapter-verdict")).toBeNull();
    // Not <body>: keyboard and screen reader users stay in the verdict controls.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "✅ Approve" }));
  });

  it("Cancel closes the reason field without a verdict", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    fireEvent.change(screen.getByLabelText(/why reject this chapter/i), { target: { value: "half a thought" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText(/why reject this chapter/i)).toBeNull();
    expect(screen.queryByTestId("chapter-verdict")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "❌ Reject" }));
  });

  it("Escape closes the reason field and returns focus to Reject", () => {
    render(<ReplayView replay={replay} />);
    fireEvent.click(screen.getByRole("button", { name: "❌ Reject" }));
    fireEvent.keyDown(screen.getByLabelText(/why reject this chapter/i), { key: "Escape" });

    expect(screen.queryByLabelText(/why reject this chapter/i)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "❌ Reject" }));
  });
});
