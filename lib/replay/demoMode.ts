import "server-only";

import { upstashConfigFromEnv } from "./store";

/*
 * Demo mode: the server plays the preloaded examples and plans nothing new.
 *
 * Claude spend on a public site must always be capped. The daily cap needs a counter every server
 * instance shares, which is Upstash Redis; without it the counter lives in memory per instance, and
 * on Vercel (many short-lived instances) that caps nothing. So a deployed site without Upstash
 * turns new replays off instead of planning uncapped. Locally the in-memory counter is fine.
 */

/** Environment variables; `process.env` by default. */
type Env = Readonly<Record<string, string | undefined>>;

/** True on a Vercel production or preview deployment (`VERCEL_ENV` is "development" under `vercel dev`). */
export function isDeployed(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview";
}

/**
 * Whether POST /api/replays refuses new (non-preloaded) replays.
 *
 * `FUNNY_REVIEW_DEMO_MODE=1` forces it on, `=0` forces it off (you own the spend then). Otherwise it
 * is on for a deployed site without Upstash (`UPSTASH_REDIS_REST_URL`/`_TOKEN` or
 * `KV_REST_API_URL`/`_TOKEN`), and off locally and wherever Upstash is configured.
 */
export function isDemoMode(env: Env = process.env): boolean {
  const override = env.FUNNY_REVIEW_DEMO_MODE?.trim().toLowerCase();
  if (override === "1" || override === "true") return true;
  if (override === "0" || override === "false") return false;
  return isDeployed(env) && upstashConfigFromEnv(env) === null;
}
