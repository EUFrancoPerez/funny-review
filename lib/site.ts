/** Environment variables; `process.env` by default. */
type Env = Readonly<Record<string, string | undefined>>;

export const SITE_NAME = "Funny Review";
export const TAGLINE = "Don't read the PR. Replay it.";

/**
 * Base URL for absolute metadata links (og:image and friends): the Vercel project's production
 * domain (`VERCEL_PROJECT_PRODUCTION_URL`, a bare host such as `funny-review.vercel.app`), else
 * http://localhost:3000.
 */
export function siteUrl(env: Env = process.env): URL {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return new URL(host ? `https://${host}` : "http://localhost:3000");
}
