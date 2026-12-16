import { beforeEach, describe, expect, it, vi } from "vitest";
import { planWithClaude } from "@/lib/planner/plan";
import { CreateReplayResponseSchema, ReplayErrorBodySchema } from "@/lib/replay/api";
import type { CreateReplayDeps } from "@/lib/replay/createReplay";
import { handleCreateReplay } from "@/lib/replay/handler";
import { SingleFlight, createMemoryStore } from "@/lib/replay/store";
import { demoIngestion, fakeAnthropic, makeIngestion, parsedMessage } from "@/test/fakes";
import * as route from "./route";

const DEMO_URL = "https://github.com/brewly/brewly-web/pull/482";

function post(body: unknown, raw = false): Request {
  return new Request("http://localhost/api/replays", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ? String(body) : JSON.stringify(body),
  });
}

function deps(reply?: Parameters<typeof fakeAnthropic>[0], ingestion = demoIngestion()) {
  const claude = fakeAnthropic(reply);
  const injected: Partial<CreateReplayDeps> = {
    head: async () => structuredClone(ingestion.pr),
    ingest: async () => structuredClone(ingestion),
    planner: (i) => planWithClaude(i, { client: claude.client }),
    store: createMemoryStore(),
    now: () => new Date("2026-12-15T09:00:00.000Z"),
    dailyLimit: 20,
    flights: new SingleFlight(),
    sleep: async () => {},
  };
  return { claude, injected };
}

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ReplayErrorBodySchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).not.toMatch(/\bat \S+ \(|Error:|stack|sk-ant|Bearer/);
  return body;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("app/api/replays/route.ts", () => {
  it("is a POST-only, dynamic Node route with room for a long plan", () => {
    expect(route.runtime).toBe("nodejs");
    expect(route.maxDuration).toBe(300);
    expect(route.dynamic).toBe("force-dynamic");
    expect(typeof route.POST).toBe("function");
    expect(Object.keys(route).sort()).toEqual(["POST", "dynamic", "maxDuration", "runtime"]);
  });

  it("answers a bad body with invalid_url (400) before touching GitHub or Claude", async () => {
    await expectError(await route.POST(post("{not json", true)), 400, "invalid_url");
    await expectError(await route.POST(post({ link: DEMO_URL })), 400, "invalid_url");
    await expectError(await route.POST(post({ url: "" })), 400, "invalid_url");
    await expectError(await route.POST(post({ url: "https://gitlab.com/a/b/-/merge_requests/1" })), 400, "invalid_url");
  });
});

describe("handleCreateReplay", () => {
  it("returns 200 with a CreateReplayResponse", async () => {
    const { claude, injected } = deps();
    const res = await handleCreateReplay(post({ url: DEMO_URL }), injected);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = CreateReplayResponseSchema.parse(await res.json());
    expect(body.cached).toBe(false);
    expect(body.replay.hunks).toEqual(demoIngestion().hunks);
    const planned = body.replay.chapters.filter((c) => !c.unsorted);
    expect(planned.length).toBeGreaterThanOrEqual(4);
    expect(planned.length).toBeLessThanOrEqual(8);
    expect(claude.parse).toHaveBeenCalledTimes(1);

    const again = CreateReplayResponseSchema.parse(
      await (await handleCreateReplay(post({ url: DEMO_URL }), injected)).json(),
    );
    expect(again.cached).toBe(true);
    expect(claude.parse).toHaveBeenCalledTimes(1);
  });

  it("answers a refusal with 422 refused", async () => {
    const { injected } = deps(() => parsedMessage(null, { stop_reason: "refusal" }));
    const body = await expectError(await handleCreateReplay(post({ url: DEMO_URL }), injected), 422, "refused");
    expect(body.error.message).toBe("Claude declined to plan this PR, so there's no replay for it.");
  });

  it("answers a null parsed_output with 502 planner_failed", async () => {
    const { injected } = deps(() => parsedMessage(null));
    const body = await expectError(await handleCreateReplay(post({ url: DEMO_URL }), injected), 502, "planner_failed");
    expect(body.error.message).toBe("Planning this PR failed. Try again in a minute.");
  });

  it("answers an oversized PR with 413 too_large and no Claude call", async () => {
    const { claude, injected } = deps(undefined, makeIngestion([{ path: "src/a.ts", hunks: [6001] }]));
    await expectError(
      await handleCreateReplay(post({ url: "https://github.com/acme/shop/pull/7" }), injected),
      413,
      "too_large",
    );
    expect(claude.parse).not.toHaveBeenCalled();
  });

  it("answers the daily cap with 429 daily_limit", async () => {
    const { injected } = deps();
    await expectError(
      await handleCreateReplay(post({ url: DEMO_URL }), { ...injected, dailyLimit: 0 }),
      429,
      "daily_limit",
    );
  });

  it("never leaks error details: planner errors", async () => {
    const { injected } = deps(() => new Error("secret sk-ant-xyz at line 3"));
    const body = await expectError(await handleCreateReplay(post({ url: DEMO_URL }), injected), 502, "planner_failed");
    expect(JSON.stringify(body)).not.toContain("sk-ant");
  });

  it("never leaks error details: unexpected errors", async () => {
    const broken = demoIngestion();
    broken.pr.url = "not a url"; // the validator's ReplaySchema.parse throws a ZodError
    const { injected } = deps(undefined, broken);
    const body = await expectError(await handleCreateReplay(post({ url: DEMO_URL }), injected), 502, "planner_failed");
    expect(JSON.stringify(body)).not.toMatch(/invalid|zod|url/i);
  });
});
