/** Environment variables; `process.env` by default. */
type Env = Readonly<Record<string, string | undefined>>;

export const SITE_NAME = "Funny Review";
export const TAGLINE = "Don't read the PR. Replay it.";

/** `value` as a base URL (a bare host means https), or null when it's empty or not a URL. */
function baseUrl(value: string | undefined): URL | null {
  const trimmed = value?.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * Base URL for absolute metadata links (og:image and friends), read at build time:
 * 1. `SITE_URL`, the public address on any host (`https://review.example.com`, or a bare host);
 * 2. on Vercel, the project's production domain (`VERCEL_PROJECT_PRODUCTION_URL`, a bare host such
 *    as `funny-review.vercel.app`), always over https;
 * 3. else http://localhost:3000, which only suits a local run: a deploy outside Vercel sets SITE_URL.
 */
export function siteUrl(env: Env = process.env): URL {
  const vercelHost = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/^https?:\/\//i, "");
  return baseUrl(env.SITE_URL) ?? baseUrl(vercelHost) ?? new URL("http://localhost:3000");
}
