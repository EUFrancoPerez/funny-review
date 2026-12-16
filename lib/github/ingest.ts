import type { Octokit } from "@octokit/rest";
import { classifyFiller } from "@/lib/diff/filler";
import { numberHunks, splitPatch } from "@/lib/diff/hunks";
import type { FileChange, Ingestion, NoDiffReason, PrMeta } from "@/lib/replay/schema";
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

type PullParams = { owner: string; repo: string; pull_number: number };
type Pull = Awaited<ReturnType<Octokit["rest"]["pulls"]["get"]>>["data"];
type ListedFile = Awaited<ReturnType<Octokit["rest"]["pulls"]["listFiles"]>>["data"][number];

/** How many times to read the PR before giving up on getting one consistent version. */
const MAX_READ_ATTEMPTS = 2;

/**
 * Only public repos can be replayed. The server's token can usually read private repos too, so
 * this is checked here rather than left to GitHub, and a private PR looks exactly like a missing one.
 */
function isPublicRepo(pull: Pull): boolean {
  const { private: isPrivate, visibility } = pull.base.repo;
  return isPrivate === false && (visibility === undefined || visibility === "public");
}

async function getPull(octokit: Octokit, params: PullParams): Promise<Pull> {
  const { data: pull } = await octokit.rest.pulls.get(params);
  if (!isPublicRepo(pull)) throw new IngestError("not_found");
  if (pull.changed_files > GITHUB_MAX_LISTED_FILES) throw new IngestError("too_large");
  return pull;
}

/** Every file GitHub reported is in the list, once. */
function isCompleteList(listed: readonly ListedFile[], pull: Pull): boolean {
  return listed.length === pull.changed_files && new Set(listed.map((f) => f.filename)).size === listed.length;
}

/**
 * The PR and its whole file list at one head SHA. A push while the file list is being paged would
 * mix two versions under one SHA (and the replay cache, keyed by that SHA, would keep the mix), so
 * the PR is read again afterwards and the whole read is retried if the head moved.
 */
async function readPr(octokit: Octokit, params: PullParams): Promise<{ pull: Pull; listed: ListedFile[] }> {
  for (let attempt = 1; attempt <= MAX_READ_ATTEMPTS; attempt++) {
    const before = await getPull(octokit, params);
    const listed = await octokit.paginate(octokit.rest.pulls.listFiles, { ...params, per_page: 100 });
    const after = await getPull(octokit, params);
    if (after.head.sha === before.head.sha && isCompleteList(listed, after)) return { pull: after, listed };
  }
  throw new IngestError("github_unavailable");
}

/** PR metadata as the replay stores it, with GitHub's canonical owner/repo casing. */
function toPrMeta(pull: Pull): PrMeta {
  return {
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
}

/**
 * Just the PR's metadata, from one `pulls.get`: enough to look up a cached replay (canonical
 * owner/repo and head SHA) and to check the file count before paging through the file list.
 * Same public-repo rule and errors as ingestPr.
 */
export async function readPrHead(ref: PrRef, deps: { octokit?: Octokit } = {}): Promise<PrMeta> {
  const octokit = deps.octokit ?? getOctokit();
  try {
    return toPrMeta(await getPull(octokit, { owner: ref.owner, repo: ref.repo, pull_number: ref.number }));
  } catch (err) {
    throw toIngestError(err);
  }
}

/**
 * Reads a PR completely: metadata, every changed file (all pages), hunks numbered H1..Hn in
 * GitHub file order then patch order, and the filler bucket. Files without a patch are kept with
 * `noDiff: true`, a `noDiffReason` and no hunks. Only public repos are read.
 *
 * Throws IngestError (friendly message) on any GitHub failure.
 */
export async function ingestPr(ref: PrRef, deps: { octokit?: Octokit } = {}): Promise<Ingestion> {
  const octokit = deps.octokit ?? getOctokit();
  const params = { owner: ref.owner, repo: ref.repo, pull_number: ref.number };

  try {
    const { pull, listed } = await readPr(octokit, params);
    const pr = toPrMeta(pull);

    const split = listed.map((f) => ({ file: f, drafts: splitPatch(f.filename, f.patch) }));
    const hunks = numberHunks(split.map((s) => s.drafts));

    const files: FileChange[] = split.map(({ file: f, drafts }) => {
      const fillerReason = classifyFiller(f.filename, f.patch);
      const noDiff = drafts.length === 0;
      // GitHub counts lines it then leaves out of a too-large patch; binary files count none.
      const noDiffReason: NoDiffReason = f.additions + f.deletions > 0 ? "too_large" : "no_line_changes";
      return {
        path: f.filename,
        ...(f.previous_filename ? { previousPath: f.previous_filename } : {}),
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
        isFiller: fillerReason !== null,
        ...(fillerReason ? { fillerReason } : {}),
        noDiff,
        ...(noDiff ? { noDiffReason } : {}),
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
