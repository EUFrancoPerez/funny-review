/**
 * Server settings that gate review posting. Pure (env in, answer out), so tests pass plain objects.
 */

/** Environment variables; `process.env` by default. */
export type Env = Readonly<Record<string, string | undefined>>;

/** Review posts per UTC day when REVIEW_POSTS_PER_DAY is empty or invalid. */
export const DEFAULT_REVIEW_POSTS_PER_DAY = 10;

/**
 * REVIEW_POST_REPOS as a set of lowercase `owner/repo`. Comma- (or whitespace-) separated, case-
 * insensitive; anything that isn't `owner/repo` is skipped. Empty (the default) turns posting off.
 */
export function reviewPostRepos(env: Env = process.env): Set<string> {
  const entries = (env.REVIEW_POST_REPOS ?? "").split(/[\s,]+/);
  return new Set(entries.map((e) => e.trim().toLowerCase()).filter((e) => /^[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+$/.test(e)));
}

/** True when the server may post reviews on this repo at all. */
export function isRepoAllowed(ref: { owner: string; repo: string }, env: Env = process.env): boolean {
  return reviewPostRepos(env).has(`${ref.owner}/${ref.repo}`.toLowerCase());
}

/** REVIEW_POSTS_PER_DAY as a whole number ≥ 0 (0 turns posting off), else the default (10). */
export function reviewPostsPerDay(env: Env = process.env): number {
  const raw = env.REVIEW_POSTS_PER_DAY?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_REVIEW_POSTS_PER_DAY;
  return Number(raw);
}
