// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { replayClockKey } from "@/lib/credits/clock";
import { postedReviewKey } from "@/lib/credits/postedReview";
import { VerdictsProvider, verdictsStorageKey, type Verdicts } from "@/lib/player/verdicts";
import { REVIEW_COPY, type ReviewStatus } from "@/lib/review/api";
import { reviewMarkdown } from "@/lib/review/markdown";
import { allWorkOrdersText, chironWorkOrders } from "@/lib/review/workOrders";
import { sortedChapters } from "@/lib/review/verdicts";
import brewlyDemo from "@/data/preloaded/eufrancoperez-funny-review-demo-1.json";
import { ReplaySchema } from "@/lib/replay/schema";
import { Credits } from "./Credits";

const replay = ReplaySchema.parse(demo);
const chapters = sortedChapters(replay);
const DEMO_VERDICTS: Verdicts = {
  c1: { status: "approved" },
  c2: { status: "approved" },
  c4: { status: "rejected", reason: "retries charge the card twice" },
};
const REVIEW_URL = `${replay.pr.url}#pullrequestreview-80`;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const OFF: ReviewStatus = { canPost: false, mode: "off", reason: REVIEW_COPY.off };
const READY: ReviewStatus = { canPost: true, mode: "review", reason: "Posts as @funny-review-bot." };

let writeText: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;

/** Stubs fetch: GET answers `status`, POST answers `post` (or a 200 review by default). */
function stubApi(status: ReviewStatus, post?: () => Response | Promise<Response>) {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") return post ? post() : json({ url: REVIEW_URL, event: "REQUEST_CHANGES" });
    return json(status);
  });
  vi.stubGlobal("fetch", fetchMock);
}

async function renderCredits(verdicts: Verdicts = DEMO_VERDICTS, onBack = vi.fn()) {
  sessionStorage.setItem(verdictsStorageKey(replay.id), JSON.stringify(verdicts));
  render(
    <VerdictsProvider replayId={replay.id}>
      <Credits replay={replay} chapters={chapters} onBack={onBack} />
    </VerdictsProvider>,
  );
  // The status check settles after the first render.
  await waitFor(() => expect(screen.getByTestId("post-review-hint").textContent).not.toMatch(/Checking/));
  return { onBack };
}

const postButton = () => screen.getByRole("button", { name: /Post review to GitHub|Try again|Posted|Posting/ });

beforeEach(() => {
  sessionStorage.clear();
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  stubApi(OFF);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("Credits: the roll", () => {
  it("shows the title, the PR title and the verdict summary", async () => {
    await renderCredits();
    expect(screen.getByRole("heading", { level: 1, name: "Credits" })).toBeTruthy();
    expect(screen.getByTestId("credits-pr-title").textContent).toBe(replay.pr.title);

    expect(screen.getByTestId("count-approved").textContent).toBe("2");
    expect(screen.getByTestId("count-rejected").textContent).toBe("1");
    expect(screen.getByTestId("count-notReviewed").textContent).toBe("3");
    expect(within(screen.getByTestId("tile-notReviewed")).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "03",
      "05",
      "06",
    ]);

    const rejected = screen.getAllByTestId("rejected-chapter");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.textContent).toContain("Retry charges when Stripe times out");
    expect(within(rejected[0]!).getByTestId("rejected-reason").textContent).toBe("“retries charge the card twice”");
    // Below lg a long URL in the note wraps instead of running off the card at 320.
    expect(within(rejected[0]!).getByTestId("rejected-reason").className).toContain("max-lg:[overflow-wrap:anywhere]");
  });

  it("counts chapters without a verdict as not reviewed", async () => {
    await renderCredits({});
    expect(screen.getByTestId("count-approved").textContent).toBe("0");
    expect(screen.getByTestId("count-rejected").textContent).toBe("0");
    expect(screen.getByTestId("count-notReviewed").textContent).toBe("6");
    expect(screen.queryByTestId("rejected-list")).toBeNull();
  });

  it("stars the 5 most-touched files, most changed lines first", async () => {
    await renderCredits();
    expect(screen.getAllByTestId("starring-file").map((li) => li.getAttribute("title"))).toEqual([
      "lib/payments/client.ts",
      "components/PlanPicker.tsx",
      "app/api/webhooks/stripe/route.ts",
      "lib/subscriptions/repository.ts",
      "jobs/renewSubscriptions.ts",
    ]);
    expect(screen.getAllByTestId("starring-file")[0]!.textContent).toContain("+28 −12");
  });

  it("lists the plot twists, and puts the director and the time in the replay under the PR title", async () => {
    sessionStorage.setItem(replayClockKey(replay.id), String(Date.now() - 252_000));
    await renderCredits();
    const twists = screen.getAllByTestId("credits-twist");
    expect(twists).toHaveLength(1);
    expect(twists[0]!.textContent).toContain("CH 04");
    expect(twists[0]!.textContent).toContain("the card gets charged twice");
    expect(screen.getByTestId("credits-director").textContent).toBe("@brew-agent[bot]");
    expect(screen.getByTestId("credits-time").textContent).toBe("4 min 12 s");
    // One line right under the title, so it's on screen without scrolling.
    expect(screen.getByTestId("credits-byline").textContent).toBe("Directed by @brew-agent[bot] · 4 min 12 s in the replay");
    expect(screen.getByTestId("credits-pr-title").nextElementSibling).toBe(screen.getByTestId("credits-byline"));
  });

  it("below lg glues each number to its unit, so a wrapping byline can't strand the 's'", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    sessionStorage.setItem(replayClockKey(replay.id), String(Date.now() - 252_000));
    await renderCredits();
    expect(screen.getByTestId("credits-time").textContent).toBe("4 min 12 s");
  });

  it("below lg lets a long path give way folder first, then truncate its file name, never the counts", async () => {
    await renderCredits();
    const row = screen.getAllByTestId("starring-file")[0]!;
    const dir = within(row).getByTestId("starring-dir");
    const name = within(row).getByTestId("starring-name");
    expect(dir.textContent).toBe("lib/payments/");
    // Only the folder shrinks, and never below its first letter and "…" (no clipped lone letter).
    expect(dir.className).toContain("max-lg:min-w-[2.5ch]");
    // The name keeps its width (no stray ellipsis on a name that fits) until it alone overflows
    // what the folder leaves: then it truncates instead of running into the counts.
    expect(name.className.split(" ")).toEqual(expect.arrayContaining(["shrink-0", "max-lg:truncate", "max-lg:max-w-[calc(100%-2.5ch)]"]));
    // Below sm the dotted leader gives way first, so a name within 12 px of fitting shows whole.
    const leader = name.parentElement!.nextElementSibling!;
    expect(leader.className.split(" ")).toEqual(expect.arrayContaining(["max-lg:min-w-3", "max-sm:min-w-0"]));
  });

  it("says what happened to each plot twist, and warns when one slipped through", async () => {
    // The demo PR: three plot twists (chapters 4, 5 and 6).
    const brewly = ReplaySchema.parse(brewlyDemo);
    const outcomes = async (verdicts: Verdicts) => {
      cleanup();
      sessionStorage.clear();
      sessionStorage.setItem(verdictsStorageKey(brewly.id), JSON.stringify(verdicts));
      render(
        <VerdictsProvider replayId={brewly.id}>
          <Credits replay={brewly} chapters={sortedChapters(brewly)} onBack={vi.fn()} />
        </VerdictsProvider>,
      );
      await waitFor(() => expect(screen.getByTestId("post-review-hint").textContent).not.toMatch(/Checking/));
      return screen.getAllByTestId("twist-outcome").map((chip) => chip.textContent);
    };

    expect(await outcomes({ c4: { status: "rejected", reason: "Retries must reuse the idempotency key" } })).toEqual([
      "❌Caught",
      "⏭Not reviewed",
      "⏭Not reviewed",
    ]);
    expect(screen.getByTestId("twist-warning").textContent).toBe("⚠ 2 plot twists not reviewed");

    expect(
      await outcomes({ c4: { status: "rejected", reason: "keys" }, c5: { status: "approved" }, c6: { status: "rejected", reason: "auth" } }),
    ).toEqual(["❌Caught", "✅Approved anyway", "❌Caught"]);
    expect(screen.getByTestId("twist-warning").textContent).toBe("⚠ 1 plot twist approved anyway");

    await outcomes({ c4: { status: "rejected", reason: "a" }, c5: { status: "rejected", reason: "b" }, c6: { status: "rejected", reason: "c" } });
    expect(screen.queryByTestId("twist-warning")).toBeNull();
  });

  it("goes back with the Back button and with Escape", async () => {
    const { onBack } = await renderCredits();
    fireEvent.click(screen.getByRole("button", { name: "Back to the replay" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

describe("Credits: copy actions", () => {
  it("copies the review markdown and says so", async () => {
    await renderCredits();
    fireEvent.click(screen.getByRole("button", { name: "Copy review markdown" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied ✓" })).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith(reviewMarkdown(replay, DEMO_VERDICTS));
  });

  it("falls back to a hidden textarea when the Clipboard API isn't there", async () => {
    Reflect.deleteProperty(navigator, "clipboard");
    let copied = "";
    const execCommand = vi.fn(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    const setSelectionRange = vi.spyOn(HTMLTextAreaElement.prototype, "setSelectionRange");
    try {
      await renderCredits();
      fireEvent.click(screen.getByRole("button", { name: "Copy review markdown" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Copied ✓" })).toBeTruthy());
      expect(execCommand).toHaveBeenCalledWith("copy");
      expect(copied).toBe(reviewMarkdown(replay, DEMO_VERDICTS));
      // iOS Safari needs an explicit range on a readonly textarea.
      expect(setSelectionRange).toHaveBeenCalledWith(0, copied.length);
      expect(document.querySelector("textarea")).toBeNull();
    } finally {
      Reflect.deleteProperty(document, "execCommand");
      setSelectionRange.mockRestore();
    }
  });

  it("shows the Chiron Work Order for the one rejected chapter, and copies it", async () => {
    await renderCredits();
    expect(screen.getAllByTestId("work-order")).toHaveLength(1);
    const [wo] = chironWorkOrders(replay, DEMO_VERDICTS);
    // What gets pasted is on screen, not only in the clipboard.
    expect(screen.getByTestId("work-order-preview").textContent).toBe(wo!.text);
    fireEvent.click(screen.getByRole("button", { name: /Copy Chiron Work Order/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText).toHaveBeenCalledWith(wo!.text);
  });

  it("offers one copy button per rejected chapter plus Copy all", async () => {
    const verdicts: Verdicts = { ...DEMO_VERDICTS, c6: { status: "rejected", reason: "cards break on mobile" } };
    await renderCredits(verdicts);
    const wos = chironWorkOrders(replay, verdicts);

    fireEvent.click(screen.getByRole("button", { name: "Copy Work Order for chapter 6" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(wos[1]!.text));
    fireEvent.click(screen.getByRole("button", { name: /Copy all 2 Work Orders/ }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(allWorkOrdersText(wos)));
    expect(screen.queryByRole("button", { name: /Copy Chiron Work Order/ })).toBeNull();
    expect(screen.getByTestId("work-order-preview").textContent).toBe(wos[0]!.text);
  });

  it("hides the Work Order action when nothing was rejected", async () => {
    await renderCredits({ c1: { status: "approved" } });
    expect(screen.queryByRole("button", { name: /Work Order/ })).toBeNull();
    expect(screen.getByTestId("no-work-orders").textContent).toMatch(/Nothing rejected/);
    expect(screen.queryByTestId("work-order-preview")).toBeNull();
  });
});

describe("Credits: posting to GitHub", () => {
  it("is disabled with the server's one-line reason when posting is off, and copy still works", async () => {
    await renderCredits();
    expect(fetchMock.mock.calls[0]![0]).toBe(`/api/reviews?owner=brewly&repo=brewly-web&number=482&headSha=${replay.pr.headSha}`);
    expect(postButton().getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("post-review-hint").textContent).toContain(REVIEW_COPY.off);

    fireEvent.click(postButton());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Copy review markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
  });

  it("is disabled until a chapter has a verdict", async () => {
    stubApi(READY);
    await renderCredits({});
    expect(postButton().getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("post-review-hint").textContent).toContain(REVIEW_COPY.noVerdicts);
  });

  it("posts the verdicts and shows the review link", async () => {
    stubApi(READY);
    await renderCredits();
    expect(screen.getByTestId("review-event").textContent).toBe("Request changes");
    expect(screen.getByTestId("post-review-hint").textContent).toMatch(/Requests changes: 1 chapter rejected/);

    await act(async () => fireEvent.click(postButton()));
    const link = await screen.findByRole("link", { name: /View the review/ });
    expect(link.getAttribute("href")).toBe(REVIEW_URL);
    expect(screen.getByText("Changes requested on GitHub.")).toBeTruthy();
    expect(postButton().getAttribute("aria-disabled")).toBe("true");

    const [, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")! as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      owner: "brewly",
      repo: "brewly-web",
      number: 482,
      headSha: replay.pr.headSha,
      verdicts: DEMO_VERDICTS,
    });
  });

  it("remembers the posted review: Back and Finish again shows it instead of posting twice", async () => {
    stubApi(READY);
    await renderCredits();
    await act(async () => fireEvent.click(postButton()));
    await screen.findByRole("link", { name: /View the review/ });
    expect(JSON.parse(sessionStorage.getItem(postedReviewKey(replay.id))!)).toEqual({ url: REVIEW_URL, event: "REQUEST_CHANGES" });

    // Back unmounts the Credits; Finish mounts them again.
    cleanup();
    await renderCredits();
    expect(postButton().textContent).toBe("Posted ✓");
    expect(postButton().getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("link", { name: /View the review/ }).getAttribute("href")).toBe(REVIEW_URL);

    fireEvent.click(postButton());
    await act(async () => {});
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("says why a self-review went up as a comment", async () => {
    stubApi({ canPost: true, mode: "self", reason: REVIEW_COPY.selfPreview }, () =>
      json({ url: REVIEW_URL, event: "COMMENT", note: REVIEW_COPY.selfNote }),
    );
    await renderCredits();
    expect(screen.getByTestId("review-event").textContent).toBe("Comment");
    await act(async () => fireEvent.click(postButton()));
    expect(await screen.findByText(REVIEW_COPY.selfNote)).toBeTruthy();
    expect(screen.getByText("Comment posted on GitHub.")).toBeTruthy();
  });

  it("shows a friendly error on failure, keeps the verdicts and lets you retry", async () => {
    let attempts = 0;
    stubApi(READY, () => {
      attempts++;
      return attempts === 1
        ? json({ error: { code: "github_failed", message: REVIEW_COPY.githubFailed } }, 502)
        : json({ url: REVIEW_URL, event: "REQUEST_CHANGES" });
    });
    await renderCredits();
    await act(async () => fireEvent.click(postButton()));
    expect((await screen.findByRole("alert")).textContent).toContain(REVIEW_COPY.githubFailed);
    expect(screen.getByTestId("count-rejected").textContent).toBe("1");
    expect(JSON.parse(sessionStorage.getItem(verdictsStorageKey(replay.id))!)).toEqual(DEMO_VERDICTS);

    expect(postButton().textContent).toBe("Try again");
    await act(async () => fireEvent.click(postButton()));
    expect(await screen.findByRole("link", { name: /View the review/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
