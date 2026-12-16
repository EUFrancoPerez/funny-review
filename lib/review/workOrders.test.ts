import { describe, expect, it } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema } from "@/lib/replay/schema";
import { TITLE_REASON_LIMIT, WORK_ORDER_SEPARATOR, allWorkOrdersText, chironWorkOrders, workOrderTitle } from "./workOrders";

const replay = ReplaySchema.parse(demo);

/** The lines of a section ("Acceptance criteria:") up to the next blank line. */
function section(text: string, name: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf(`${name}:`);
  expect(start).toBeGreaterThan(-1);
  const end = lines.indexOf("", start);
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

describe("chironWorkOrders", () => {
  it("matches the snapshot for one rejected chapter", () => {
    const [wo] = chironWorkOrders(replay, {
      c1: { status: "approved" },
      c4: { status: "rejected", reason: "retries charge the card twice" },
    });
    expect(wo!.text).toMatchSnapshot();
  });

  it("makes one Work Order per rejected chapter, in chapter order, and none for the rest", () => {
    const wos = chironWorkOrders(replay, {
      c6: { status: "rejected", reason: "the plan cards don't work on mobile" },
      c1: { status: "approved" },
      c4: { status: "rejected", reason: "retries charge the card twice" },
    });
    expect(wos.map((wo) => wo.chapterId)).toEqual(["c4", "c6"]);
    expect(wos.map((wo) => wo.title)).toEqual([
      "Fix: retries charge the card twice (ch 4: Retry charges when Stripe times out)",
      "Fix: the plan cards don't work on mobile (ch 6: Let customers pick a plan)",
    ]);
    expect(chironWorkOrders(replay, { c1: { status: "approved" } })).toEqual([]);
    expect(chironWorkOrders(replay, {})).toEqual([]);
  });

  it("writes a message for Chiron's Plan chat: title, problem, requirements, criteria, context", () => {
    const [wo] = chironWorkOrders(replay, { c4: { status: "rejected", reason: "retries charge the card twice" } });
    const text = wo!.text;
    const c4 = replay.chapters.find((c) => c.id === "c4")!;

    expect(text.startsWith("Create a Work Order:\n")).toBe(true);
    expect(text).toContain("Title: Fix: retries charge the card twice (ch 4: Retry charges when Stripe times out)");

    const problem = section(text, "Problem");
    expect(problem[0]).toBe(c4.why);
    expect(problem[1]).toContain('"retries charge the card twice"');

    expect(section(text, "Requirements").length).toBeGreaterThan(0);
    expect(section(text, "Acceptance criteria")).toEqual([
      "- The issue is fixed: retries charge the card twice",
      "- A test covers it",
      "- Other chapters' behavior is unchanged",
    ]);

    const context = section(text, "Context");
    expect(context).toContain(`- PR: ${replay.pr.url} (agent/coffee-subscriptions → main, head 9f3c2a7)`);
    expect(context).toContain("- Chapter 4/6: Retry charges when Stripe times out");
    expect(context).toContain("  - lib/payments/client.ts @@ -1,12 +1,23 @@, @@ -21,15 +32,20 @@");
    expect(context).toContain("  - lib/payments/retry.ts @@ -0,0 +1,23 @@");
    expect(context).toContain(`- Plot twist: ${c4.risk.plotTwist!.text}`);
  });

  it("lists diffless files and leaves the plot twist out when the chapter has none", () => {
    const [wo] = chironWorkOrders(replay, { c6: { status: "rejected", reason: "hero image is 4 MB" } });
    expect(wo!.text).toContain("  - public/images/plan-picker-hero.png (no diff)");
    expect(wo!.text).not.toContain("Plot twist");
  });

  it("uses the cleaned, one-line reason everywhere", () => {
    const [wo] = chironWorkOrders(replay, { c4: { status: "rejected", reason: "  double\ncharge  " } });
    expect(wo!.reason).toBe("double charge");
    expect(wo!.text).toContain('"double charge"');
    expect(wo!.text).toContain("- The issue is fixed: double charge");
    expect(wo!.title).toBe("Fix: double charge (ch 4: Retry charges when Stripe times out)");
  });

  it("titles a Work Order by what to fix, then the chapter, and cuts a long reason", () => {
    const chapter = { order: 4, title: "Retry transient\npayment failures" };
    expect(workOrderTitle("Retries must reuse the idempotency key", chapter)).toBe(
      "Fix: Retries must reuse the idempotency key (ch 4: Retry transient payment failures)",
    );
    const long = workOrderTitle("x".repeat(200), chapter);
    const what = long.slice("Fix: ".length, long.indexOf(" (ch 4:"));
    expect(Array.from(what)).toHaveLength(TITLE_REASON_LIMIT);
    expect(what.endsWith("…")).toBe(true);
  });

  it("joins every Work Order for Copy all", () => {
    const wos = chironWorkOrders(replay, {
      c4: { status: "rejected", reason: "a" },
      c6: { status: "rejected", reason: "b" },
    });
    const all = allWorkOrdersText(wos);
    expect(all.split(WORK_ORDER_SEPARATOR)).toEqual(wos.map((wo) => wo.text));
    expect(all.match(/^Create a Work Order:$/gm)).toHaveLength(2);
  });
});
