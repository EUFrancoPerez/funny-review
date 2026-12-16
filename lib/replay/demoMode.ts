import "server-only";

import { upstashConfigFromEnv } from "./store";

/*
 * Demo mode: the server plays the preloaded examples and plans nothing new.
 *
 * Claude spend on a public site must always be capped. The daily cap needs a counter every server
 * instance shares, which is Upstash Redis; without it the counter lives in memory per instance, and
 * on Vercel (many short-lived instances) that caps nothing. So a deployed site without Upstash
 * turns new replays off instead of planning uncapped. Locally the in-memory counter is fine.
 *
 * Nothing turns it off on a deployed site without Upstash: the override can only force it on.
 */

/** Environment variables; `process.env` by default. */
type Env = Readonly<Record<string, string | undefined>>;

/** True on a Vercel production or preview deployment (`VERCEL_ENV` is "development" under `vercel dev`). */
export function isDeployed(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview";
}

/** `FUNNY_REVIEW_DEMO_MODE` values that leave the decision to the deployment. */
const UNSET = new Set(["", "0", "false"]);
const ON = new Set(["1", "true"]);

const warned = new Set<string>();

/**
 * Whether POST /api/replays refuses new (non-preloaded) replays.
 *
 * On for a deployed site without Upstash (`UPSTASH_REDIS_REST_URL`/`_TOKEN` or
 * `KV_REST_API_URL`/`_TOKEN`), off locally and wherever Upstash is configured.
 * `FUNNY_REVIEW_DEMO_MODE=1` (or `true`) forces it on anywhere, e.g. on a host other than Vercel.
 * `0`, `false` and empty change nothing. Any other value also forces it on (the safe reading of a
 * typo), with a one-time warning in the server log.
 */
export function isDemoMode(env: Env = process.env): boolean {
  const override = env.FUNNY_REVIEW_DEMO_MODE?.trim().toLowerCase() ?? "";
  if (ON.has(override)) return true;
  if (!UNSET.has(override)) {
    if (!warned.has(override)) {
      warned.add(override);
      console.warn(`[replays] FUNNY_REVIEW_DEMO_MODE=${JSON.stringify(override)} isn't 1/true or 0/false; demo mode is on.`);
    }
    return true;
  }
  return isDeployed(env) && upstashConfigFromEnv(env) === null;
}
