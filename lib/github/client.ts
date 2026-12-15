import "server-only";

import { execFileSync } from "node:child_process";
import { Octokit } from "@octokit/rest";

/*
 * Server-only. The GitHub token lives in process.env and in this module's memory; it is never
 * serialized into props, responses or client bundles. Importing this file from a Client Component
 * fails the build (that's what `server-only` is for).
 */

let ghCliToken: string | null | undefined;

/** `gh auth token`, run once per process. Any failure (no gh, not logged in) means "no token". */
function readGhCliToken(): string | null {
  if (ghCliToken !== undefined) return ghCliToken;
  try {
    const out = execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
      windowsHide: true,
    });
    ghCliToken = out.trim() || null;
  } catch {
    ghCliToken = null;
  }
  return ghCliToken;
}

/**
 * The GitHub token: GITHUB_TOKEN, else (outside production) the GitHub CLI's token.
 * Undefined means unauthenticated requests (60/hour, public repos only).
 */
export function resolveGithubToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const fromEnv = env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  if (env.NODE_ENV === "production") return undefined;
  return readGhCliToken() ?? undefined;
}

export function createOctokit(options: { token?: string } = {}): Octokit {
  return new Octokit({
    auth: options.token ?? resolveGithubToken(),
    userAgent: "funny-review",
  });
}

let shared: Octokit | undefined;

/** A process-wide Octokit using the resolved token. */
export function getOctokit(): Octokit {
  shared ??= createOctokit();
  return shared;
}
