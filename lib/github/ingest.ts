import type { Octokit } from "@octokit/rest";
import { classifyFiller } from "@/lib/diff/filler";
import { numberHunks, splitPatch } from "@/lib/diff/hunks";
import type { FileChange, Ingestion, PrMeta } from "@/lib/replay/schema";
import { getOctokit } from "./client";
import type { PrRef } from "./parsePrUrl";

/** GitHub's "list pull request files" endpoint stops at 3,000 files. */
export const GITHUB_MAX_LISTED_FILES = 3000;

export type IngestErrorCode = "not_found" | "rate_limited" | "unauthorized" | "too_large" | "github_unavailable";

const MESSAGES: Record<IngestErrorCode, string> = {
  not_found: "PR not found or not public. Check the link: only public GitHub repos can be replayed.",
  rate_limited: "GitHub's rate limit is used up for now. Try again in a few minutes.",
  unauthorized: "GitHub rejected this server's token, so it can't read PRs right now.",
  too_large: `This PR changes more than ${GITHUB_MAX_LISTED_FILES.toLocaleString("en-US")} files, more than GitHub will list. Try a smaller PR.`,
  github_unavailable: "GitHub didn't answer properly. Try again in a minute.",
};

/** A failure with a friendly, user-facing `message`. Never carries the token. */
export class IngestError extends Error {
  readonly code: IngestErrorCode;
  /** HTTP status from GitHub, when there was one. */
  readonly status?: number;

  constructor(code: IngestErrorCode, options: { status?: number; cause?: unknown } = {}) {
    super(MESSAGES[code], { cause: options.cause });
    this.name = "IngestError";
    this.code = code;
    this.status = options.status;
  }
}

interface HttpErrorLike {
  status: number;
  message?: string;
  response?: { headers?: Record<string, string | number | undefined> };
}

function isHttpError(err: unknown): err is HttpErrorLike {
  return typeof err === "object" && err !== null && typeof (err as { status?: unknown }).status === "number";
}

/** Maps an Octokit failure to an IngestError. */
export function toIngestError(err: unknown): IngestError {
  if (err instanceof IngestError) return err;
  if (!isHttpError(err)) return new IngestError("github_unavailable", { cause: err });

  const { status } = err;
  const remaining = err.response?.headers?.["x-ratelimit-remaining"];
  const rateLimited =
    status === 429 || (status === 403 && (String(remaining) === "0" || /rate limit/i.test(err.message ?? "")));

  if (rateLimited) return new IngestError("rate_limited", { status, cause: err });
  if (status === 404 || status === 403) return new IngestError("not_found", { status, cause: err });
  if (status === 401) return new IngestError("unauthorized", { status, cause: err });
  return new IngestError("github_unavailable", { status, cause: err });
}

/**
 * Reads a PR completely: metadata, every changed file (all pages), hunks numbered H1..Hn in
 * GitHub file order then patch order, and the filler bucket. Files without a patch (binary or too
 * large) are kept with `noDiff: true` and no hunks.
 *
 * Throws IngestError (friendly message) on any GitHub failure.
 */
export async function ingestPr(ref: PrRef, deps: { octokit?: Octokit } = {}): Promise<Ingestion> {
  const octokit = deps.octokit ?? getOctokit();
  const params = { owner: ref.owner, repo: ref.repo, pull_number: ref.number };

  try {
    const { data: pull } = await octokit.rest.pulls.get(params);

    if (pull.changed_files > GITHUB_MAX_LISTED_FILES) {
      throw new IngestError("too_large");
    }

    const listed = await octokit.paginate(octokit.rest.pulls.listFiles, { ...params, per_page: 100 });

    const pr: PrMeta = {
      // Canonical casing from GitHub, so the replay id doesn't depend on how the URL was typed.
      owner: pull.base.repo.owner.login,
      repo: pull.base.repo.name,
      number: pull.number,
      title: pull.title,
      url: pull.html_url,
      author: pull.user?.login ?? "ghost",
      headSha: pull.head.sha,
      baseRef: pull.base.ref,
      headRef: pull.head.ref,
      additions: pull.additions,
      deletions: pull.deletions,
      changedFiles: pull.changed_files,
    };

    const split = listed.map((f) => ({ file: f, drafts: splitPatch(f.filename, f.patch) }));
    const hunks = numberHunks(split.map((s) => s.drafts));

    const files: FileChange[] = split.map(({ file: f, drafts }) => {
      const fillerReason = classifyFiller(f.filename, f.patch);
      return {
        path: f.filename,
        ...(f.previous_filename ? { previousPath: f.previous_filename } : {}),
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
        isFiller: fillerReason !== null,
        ...(fillerReason ? { fillerReason } : {}),
        noDiff: drafts.length === 0,
      };
    });

    const fillerFiles = files.filter((f) => f.isFiller);
    const filler = {
      files: fillerFiles.map((f) => f.path),
      lines: fillerFiles.reduce((sum, f) => sum + f.additions + f.deletions, 0),
    };

    return { pr, files, hunks, filler };
  } catch (err) {
    throw toIngestError(err);
  }
}
