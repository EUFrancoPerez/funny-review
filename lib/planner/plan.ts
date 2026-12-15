import "server-only";

import Anthropic, { AnthropicError, APIError } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { AutoParseableOutputFormat } from "@anthropic-ai/sdk/lib/parser";
import type { Ingestion } from "@/lib/replay/schema";
import { PlanSchema, type Plan } from "./planSchema";
import { buildPlannerPrompt } from "./prompt";

/*
 * Server-only. The Anthropic client reads ANTHROPIC_API_KEY from process.env; the key never leaves
 * this module, and nothing from this file reaches a client bundle (`server-only` fails the build).
 */

export const PLANNER_MODEL = "claude-opus-5-5";
/**
 * Room for 4–8 chapters of copy plus the module graph. 16k is under the SDK's non-streaming
 * ceiling (it refuses a non-streaming request it expects to run over 10 minutes: ~21k tokens).
 */
export const PLANNER_MAX_TOKENS = 16_000;
/** Whole-call deadline, retries included. The route's maxDuration is 300 s; ingestion needs a few. */
export const PLANNER_DEADLINE_MS = 270_000;

export type PlannerErrorCode = "refused" | "planner_failed";

export const PLANNER_ERROR_MESSAGES: Record<PlannerErrorCode, string> = {
  refused: "Claude declined to plan this PR, so there's no replay for it.",
  planner_failed: "Planning this PR failed. Try again in a minute.",
};

/** A planning failure with a friendly `message`. Never carries the API key or the prompt. */
export class PlannerError extends Error {
  readonly code: PlannerErrorCode;
  /**
   * False only when Claude certainly produced nothing billable: the API answered with an error
   * status, or the request never went out. Decides whether the daily slot is given back.
   */
  readonly spent: boolean;
  /** Short reason for server logs, e.g. "stop_reason=max_tokens" or "APIError 529". */
  readonly detail: string;

  constructor(code: PlannerErrorCode, options: { spent: boolean; detail: string; cause?: unknown }) {
    super(PLANNER_ERROR_MESSAGES[code], { cause: options.cause });
    this.name = "PlannerError";
    this.code = code;
    this.spent = options.spent;
    this.detail = options.detail;
  }
}

/** The part of the Anthropic client the planner uses. Tests pass a fake with a counted `parse`. */
export type PlannerClient = Pick<Anthropic, "messages">;

export interface PlanResult {
  plan: Plan;
  /** Model that answered (the response's `model`). */
  model: string;
}

let shared: Anthropic | undefined;

function getClient(): Anthropic {
  // Credentials come from the environment (ANTHROPIC_API_KEY); resolved lazily so builds don't need them.
  shared ??= new Anthropic();
  return shared;
}

/**
 * `zodOutputFormat(PlanSchema)`, except that output which doesn't parse becomes a null
 * `parsed_output` instead of an exception. `messages.parse` throws when a text block isn't valid
 * JSON for the schema, and a refusal can stop mid-text, so without this a refusal would surface as
 * a parse error and `stop_reason` could never be checked.
 */
function lenientPlanFormat(): AutoParseableOutputFormat<Plan | null> {
  const strict = zodOutputFormat(PlanSchema);
  return {
    ...strict,
    parse: (content: string) => {
      try {
        return strict.parse(content);
      } catch {
        return null;
      }
    },
  };
}

function describeError(err: unknown): string {
  if (err instanceof APIError) {
    return [err.name, err.status, err.errorCode, err.requestID && `request_id=${err.requestID}`]
      .filter(Boolean)
      .join(" ");
  }
  return err instanceof Error ? err.name : typeof err;
}

/**
 * True when Claude certainly generated nothing billable: the API answered with an error status
 * (400, 429, 529...), or the SDK failed before sending (missing credentials, request checks).
 * Timeouts, aborts and dropped connections may have generated output, so they count as spent.
 */
function isUnspent(err: unknown): boolean {
  if (err instanceof APIError) return typeof err.status === "number";
  return err instanceof AnthropicError;
}

/**
 * Asks Claude to plan the PR into chapters, one structured-output call.
 *
 * Throws PlannerError: `refused` on stop_reason "refusal"; `planner_failed` on a null or unusable
 * parsed output, an API error or the deadline. Never returns a partial plan.
 */
export async function planWithClaude(
  ingestion: Ingestion,
  deps: { client?: PlannerClient; signal?: AbortSignal } = {},
): Promise<PlanResult> {
  const { system, user } = buildPlannerPrompt(ingestion);
  const deadline = AbortSignal.timeout(PLANNER_DEADLINE_MS);
  const signal = deps.signal ? AbortSignal.any([deps.signal, deadline]) : deadline;

  let message;
  try {
    const client = deps.client ?? getClient();
    message = await client.messages.parse(
      {
        model: PLANNER_MODEL,
        max_tokens: PLANNER_MAX_TOKENS,
        system,
        messages: [{ role: "user", content: user }],
        // Thinking is always on for this model; effort is the only depth control.
        output_config: { format: lenientPlanFormat(), effort: "medium" },
      },
      { timeout: PLANNER_DEADLINE_MS, signal },
    );
  } catch (err) {
    throw new PlannerError("planner_failed", { spent: !isUnspent(err), detail: describeError(err), cause: err });
  }

  if (message.stop_reason === "refusal") {
    const category = message.stop_details?.category;
    throw new PlannerError("refused", { spent: true, detail: `stop_reason=refusal category=${category ?? "none"}` });
  }
  if (!message.parsed_output) {
    throw new PlannerError("planner_failed", {
      spent: true,
      detail: `parsed_output=null stop_reason=${message.stop_reason}`,
    });
  }
  return { plan: message.parsed_output, model: message.model || PLANNER_MODEL };
}
