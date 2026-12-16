"use client";

import { useEffect, useState } from "react";
import { readPostedReview, savePostedReview } from "@/lib/credits/postedReview";
import type { Verdicts } from "@/lib/player/verdicts";
import { REVIEW_COPY, type PostReviewResponse, type ReviewStatus } from "@/lib/review/api";
import { fetchReviewStatus, submitReview } from "@/lib/review/client";
import type { VerdictSummary } from "@/lib/review/verdicts";
import type { Replay } from "@/lib/replay/schema";
import { pluralize } from "@/lib/player/format";

type PostState =
  | { kind: "idle" }
  | { kind: "posting" }
  | { kind: "posted"; review: PostReviewResponse }
  | { kind: "failed"; message: string };

function GitHubMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={className} fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * "Post review to GitHub". Asks the server first whether it may post on this replay, and shows why
 * not when it can't. The server builds the review; this only sends the verdicts. A review posted
 * earlier in this tab comes back as "Posted ✓" (Credits mounts only after a click, never on the server).
 */
export function PostReview({ replay, verdicts, summary }: { replay: Replay; verdicts: Verdicts; summary: VerdictSummary }) {
  const { pr } = replay;
  const [status, setStatus] = useState<ReviewStatus | null>(null);
  const [post, setPost] = useState<PostState>(() => {
    const review = readPostedReview(replay.id);
    return review ? { kind: "posted", review } : { kind: "idle" };
  });

  useEffect(() => {
    let active = true;
    fetchReviewStatus({ owner: pr.owner, repo: pr.repo, number: pr.number, headSha: pr.headSha }).then((s) => {
      if (active) setStatus(s);
    });
    return () => {
      active = false;
    };
  }, [pr.owner, pr.repo, pr.number, pr.headSha]);

  const rejected = summary.rejected.length;
  const reviewed = summary.approved.length + rejected;
  const selfReview = status?.mode === "self";
  const requestsChanges = rejected > 0 && !selfReview;

  const blocked = status === null || !status.canPost || reviewed === 0;
  const busy = post.kind === "posting" || post.kind === "posted";
  const disabled = blocked || busy;

  // One line on what a click does (or why it can't), plus who posts it when posting works.
  let hint: string;
  let byline: string | null = null;
  if (status === null) hint = "Checking whether this server can post…";
  else if (!status.canPost) hint = status.reason;
  else if (reviewed === 0) hint = REVIEW_COPY.noVerdicts;
  else if (rejected > 0 && selfReview) hint = "Posts a comment: GitHub doesn't let you request changes on your own PR.";
  else {
    hint = rejected > 0 ? `Requests changes: ${pluralize(rejected, "chapter")} rejected.` : "Posts a comment: nothing rejected.";
    byline = status.reason;
  }

  const onPost = async () => {
    if (disabled) return;
    setPost({ kind: "posting" });
    const result = await submitReview(pr, verdicts);
    if (result.ok) savePostedReview(replay.id, result.review);
    setPost(result.ok ? { kind: "posted", review: result.review } : { kind: "failed", message: result.message });
  };

  return (
    <section aria-labelledby="post-review-title" data-testid="post-review" className="rounded-2xl border border-line bg-panel/80 p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-chalk text-ink">
          <GitHubMark className="size-5" />
        </span>
        <h3 id="post-review-title" className="text-base font-black">
          GitHub review
        </h3>
        <span
          data-testid="review-event"
          className={`ml-auto rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${
            requestsChanges ? "border-replay/50 bg-replay/10 text-replay" : "border-info/40 bg-info/10 text-info"
          }`}
        >
          {requestsChanges ? "Request changes" : "Comment"}
        </span>
      </div>

      <button
        type="button"
        onClick={onPost}
        aria-disabled={disabled}
        aria-describedby="post-review-hint"
        className={`mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-black transition focus-visible:ring-2 focus-visible:ring-replay focus-visible:outline-none ${
          post.kind === "posted"
            ? "cursor-default border border-ok/50 bg-ok/15 text-ok"
            : "bg-chalk text-ink not-aria-disabled:hover:bg-white not-aria-disabled:hover:shadow-[0_0_24px_rgb(232_236_244/0.25)] aria-disabled:cursor-not-allowed aria-disabled:bg-raised aria-disabled:text-dim"
        }`}
      >
        {post.kind === "posting" ? (
          <>
            <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-ink/30 border-t-ink" />
            Posting…
          </>
        ) : post.kind === "posted" ? (
          "Posted ✓"
        ) : post.kind === "failed" ? (
          "Try again"
        ) : (
          <>
            <GitHubMark className="size-4" />
            Post review to GitHub
          </>
        )}
      </button>

      <p
        id="post-review-hint"
        data-testid="post-review-hint"
        className={`mt-2.5 text-[13px] leading-snug text-pretty text-dim ${post.kind === "posted" ? "sr-only" : ""}`}
      >
        {/* No padlock when posting is simply off here (the public demo): that's by design, not broken. */}
        {blocked && status !== null && status.mode !== "off" ? <span aria-hidden>🔒 </span> : null}
        {hint}
        {byline ? <span className="block text-dim/80">{byline}</span> : null}
      </p>

      {post.kind === "posted" ? (
        <div role="status" className="mt-3 rounded-xl border border-ok/40 bg-ok/10 px-4 py-3 text-sm">
          <p className="font-bold text-ok">
            {post.review.event === "REQUEST_CHANGES" ? "Changes requested on GitHub." : "Comment posted on GitHub."}
          </p>
          {post.review.note ? <p className="mt-1 text-chalk/85">{post.review.note}</p> : null}
          <a
            href={post.review.url}
            target="_blank"
            rel="noreferrer"
            className="mt-1.5 inline-block font-semibold text-chalk underline decoration-ok decoration-2 underline-offset-4 hover:text-ok"
          >
            View the review ↗
          </a>
        </div>
      ) : null}

      {post.kind === "failed" ? (
        <p role="alert" className="mt-3 rounded-xl border border-replay/40 bg-replay/10 px-4 py-3 text-sm text-chalk">
          <span aria-hidden>😬 </span>
          {post.message}
        </p>
      ) : null}
    </section>
  );
}
