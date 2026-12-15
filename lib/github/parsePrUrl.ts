/** A pull request address on github.com. */
export interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

export type PrUrlErrorCode =
  | "empty"
  | "invalid_url"
  | "not_https"
  | "not_github"
  | "not_a_pull_request"
  | "missing_number"
  | "invalid_number";

export interface PrUrlError {
  code: PrUrlErrorCode;
  /** Short, user-facing explanation. Safe to show as-is. */
  message: string;
}

export type ParsePrUrlResult = { ok: true; ref: PrRef } | { ok: false; error: PrUrlError };

const EXAMPLE = "https://github.com/owner/repo/pull/123";

const MESSAGES: Record<PrUrlErrorCode, string> = {
  empty: `Paste a GitHub pull request link, like ${EXAMPLE}.`,
  invalid_url: `That doesn't look like a link. Try something like ${EXAMPLE}.`,
  not_https: `Use the https:// link to the pull request, like ${EXAMPLE}.`,
  not_github: `Only github.com pull requests can be replayed, like ${EXAMPLE}.`,
  not_a_pull_request: `That's a GitHub link, but not a pull request. It should look like ${EXAMPLE}.`,
  missing_number: `The link is missing the pull request number, like the 123 in ${EXAMPLE}.`,
  invalid_number: `The pull request number should be a whole number, like the 123 in ${EXAMPLE}.`,
};

const HOSTS = new Set(["github.com", "www.github.com"]);
/** Tabs GitHub shows under a PR (`/pull/123/files`, `/pull/123/commits/<sha>`, ...). */
const PR_TABS = new Set(["files", "commits", "checks", "changes"]);
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

function fail(code: PrUrlErrorCode): ParsePrUrlResult {
  return { ok: false, error: { code, message: MESSAGES[code] } };
}

/**
 * Parses `https://github.com/{owner}/{repo}/pull/{n}`.
 *
 * Also accepts `www.`, a missing scheme, a trailing slash, the PR tabs (`/files`, `/commits`,
 * `/checks`, `/changes`), a query string and a hash. Rejects other hosts, issue links and
 * missing or non-numeric PR numbers with a friendly message.
 */
export function parsePrUrl(input: string): ParsePrUrlResult {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return fail("empty");

  // People often paste "github.com/owner/repo/pull/1" without a scheme.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return fail("invalid_url");
  }

  if (!HOSTS.has(url.hostname.toLowerCase())) return fail("not_github");
  if (url.protocol !== "https:") return fail("not_https");
  if (url.username || url.password || (url.port && url.port !== "443")) return fail("invalid_url");

  const segments = url.pathname.split("/").filter(Boolean);
  const [owner, repo, kind, num, tab] = segments;

  if (!owner || !repo || !OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") {
    return fail("not_a_pull_request");
  }
  if (kind !== "pull") return fail("not_a_pull_request");
  if (num === undefined) return fail("missing_number");
  if (!/^\d+$/.test(num)) return fail("invalid_number");

  const number = Number(num);
  if (!Number.isSafeInteger(number) || number < 1) return fail("invalid_number");

  // A known tab may carry deeper segments, e.g. /commits/<sha>.
  if (tab !== undefined && !PR_TABS.has(tab)) return fail("not_a_pull_request");

  return { ok: true, ref: { owner, repo, number } };
}

/** Canonical PR link for a ref. */
export function prUrl(ref: PrRef): string {
  return `https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`;
}
