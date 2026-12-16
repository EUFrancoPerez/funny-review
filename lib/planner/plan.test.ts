import { APIConnectionTimeoutError, APIUserAbortError, InternalServerError, RateLimitError } from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { demoIngestion, fakeAnthropic, parsedMessage, planFor } from "@/test/fakes";
import { PLANNER_DEADLINE_MS, PLANNER_MAX_TOKENS, PLANNER_MODEL, PlannerError, planWithClaude } from "./plan";
import type { Plan } from "./planSchema";

const ingestion = demoIngestion();

async function failure(promise: Promise<unknown>): Promise<PlannerError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(PlannerError);
  return err as PlannerError;
}

type ParseParams = {
  model: string;
  max_tokens: number;
  system: string;
  messages: { role: string; content: string }[];
  output_config: {
    effort: string;
    format: { type: string; schema: Record<string, unknown>; parse(s: string): Plan | null };
  };
  [key: string]: unknown;
};

describe("planWithClaude", () => {
  it("makes one structured-output call to claude-opus-5-5 at medium effort, with the refusal fallback on", async () => {
    const { client, parse } = fakeAnthropic();
    const result = await planWithClaude(ingestion, { client });

    expect(parse).toHaveBeenCalledTimes(1);
    const [params, options] = parse.mock.calls[0] as unknown as [ParseParams, { timeout: number; signal: AbortSignal }];
    expect(params.model).toBe("claude-opus-5-5");
    expect(PLANNER_MODEL).toBe("claude-opus-5-5");
    expect(params.max_tokens).toBe(PLANNER_MAX_TOKENS);
    expect(params.output_config.effort).toBe("medium");
    expect(params.output_config.format.type).toBe("json_schema");
    // Server-side refusal fallback: typed on client.beta.messages in the installed SDK.
    expect(params.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(params.fallbacks).toBe("default");
    expect(params.messages).toHaveLength(1);
    expect(params.messages[0]!.role).toBe("user");
    expect(params.system).toContain("build order");
    // Thinking is always on for this model; these all return 400.
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("thinking");
    expect(params).not.toHaveProperty("top_p");
    expect(JSON.stringify(params)).not.toContain("budget_tokens");
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.timeout).toBe(PLANNER_DEADLINE_MS);

    expect(result.model).toBe("claude-opus-5-5");
    expect(result.plan.chapters.length).toBeGreaterThan(0);
  });

  it("uses the time it is given, capped at PLANNER_DEADLINE_MS", async () => {
    const timeout = async (timeoutMs: number) => {
      const { client, parse } = fakeAnthropic();
      await planWithClaude(ingestion, { client, timeoutMs });
      return (parse.mock.calls[0] as unknown as [unknown, { timeout: number }])[1].timeout;
    };
    expect(await timeout(120_000)).toBe(120_000);
    expect(await timeout(10 * PLANNER_DEADLINE_MS)).toBe(PLANNER_DEADLINE_MS);
  });

  it("returns the model that answered, which is the fallback model after a refusal fallback", async () => {
    const { client } = fakeAnthropic(() => parsedMessage(planFor(ingestion), { model: "claude-opus-4-8" }));
    expect((await planWithClaude(ingestion, { client })).model).toBe("claude-opus-4-8");
  });

  it("sends a simple JSON schema: no regex, bounds or hunk text field", async () => {
    const { client, parse } = fakeAnthropic();
    await planWithClaude(ingestion, { client });
    const [params] = parse.mock.calls[0] as unknown as [ParseParams];
    const schema = JSON.stringify(params.output_config.format.schema);
    for (const keyword of [
      "pattern",
      "minLength",
      "maxLength",
      "minItems",
      "maxItems",
      "minimum",
      "maximum",
      "format",
    ]) {
      expect(schema).not.toContain(`"${keyword}"`);
    }
    expect(schema).toContain('"hunkIds"');
    expect(schema).not.toMatch(/"(patch|diff|hunks)"/);
  });

  it("parses leniently: output that doesn't fit the schema is null, not an exception", async () => {
    const { client, parse } = fakeAnthropic();
    await planWithClaude(ingestion, { client });
    const [params] = parse.mock.calls[0] as unknown as [ParseParams];
    const { format } = params.output_config;
    const plan = planFor(ingestion);
    expect(format.parse(JSON.stringify(plan))).toEqual(plan);
    expect(format.parse('{"chapters": [')).toBeNull();
    expect(format.parse('{"chapters": "nope"}')).toBeNull();
  });

  it("throws refused on stop_reason refusal", async () => {
    const { client } = fakeAnthropic(() =>
      parsedMessage(null, {
        stop_reason: "refusal",
        stop_details: { type: "refusal", category: "cyber", explanation: null },
      }),
    );
    const err = await failure(planWithClaude(ingestion, { client }));
    expect(err.code).toBe("refused");
    expect(err.spent).toBe(true);
    expect(err.detail).toContain("cyber");
    expect(err.message).toMatch(/declined/);
  });

  it("throws refused even when the refusal carries a parsed output", async () => {
    const { client } = fakeAnthropic(() => parsedMessage(planFor(ingestion), { stop_reason: "refusal" }));
    expect((await failure(planWithClaude(ingestion, { client }))).code).toBe("refused");
  });

  it("throws planner_failed on a null parsed_output", async () => {
    const { client } = fakeAnthropic(() => parsedMessage(null, { stop_reason: "max_tokens" }));
    const err = await failure(planWithClaude(ingestion, { client }));
    expect(err.code).toBe("planner_failed");
    expect(err.spent).toBe(true);
    expect(err.detail).toContain("max_tokens");
  });

  it("throws planner_failed on API errors; only error statuses count as unspent", async () => {
    const headers = new Headers();
    const cases: [Error, boolean][] = [
      [
        new InternalServerError(529, { type: "error", error: { type: "overloaded_error" } }, "Overloaded", headers),
        false,
      ],
      [new RateLimitError(429, undefined, "rate limited", headers), false],
      [new APIConnectionTimeoutError(), true],
      [new APIUserAbortError(), true],
      [new TypeError("boom"), true],
    ];
    for (const [error, spent] of cases) {
      const { client } = fakeAnthropic(() => error);
      const err = await failure(planWithClaude(ingestion, { client }));
      expect(err.code, error.name).toBe("planner_failed");
      expect(err.spent, error.name).toBe(spent);
      expect(err.cause).toBe(error);
    }
  });
});
