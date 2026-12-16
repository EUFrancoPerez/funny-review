import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demo from "@/fixtures/replay-demo.json";
import { ReplaySchema, replayId, type Replay } from "@/lib/replay/schema";
import { PRELOADED } from "@/lib/replay/preloaded";
import { createMemoryStore } from "@/lib/replay/store";
import {
  PostReviewResponseSchema,
  REVIEW_COPY,
  ReviewErrorBodySchema,
  ReviewStatusSchema,
} from "@/lib/review/api";
import { MAX_BODY_BYTES, handlePostReview, handleReviewStatus } from "@/lib/review/handler";
import { reviewMarkdown } from "@/lib/review/markdown";
import { GITHUB_READ_TTL_MS, type ReviewDeps, type ReviewOctokit } from "@/lib/review/post";
import * as route from "./route";

const replay = ReplaySchema.parse(demo);
const { owner, repo, number, headSha } = replay.pr;
const PR_URL = replay.pr.url;
const NOW = new Date("2026-12-15T12:00:00.000Z");
const ALLOW = { REVIEW_POST_REPOS: "someone/else, Brewly/Brewly-Web" };
const BOT = "funny-review-bot";

/** An HTTP failure shaped like Octokit's RequestError. */
const httpError = (status: number, message = `HTTP ${status}`) => Object.assign(new Error(message), { status });

interface FakeGitHub {
  push?: boolean;
  login?: string;
  author?: string;
  liveHeadSha?: string;
  repoError?: unknown;
  createError?: Error | ((event: string) => Error | null);
  loginError?: unknown;
}

/** A fake Octokit with only the four calls the review route makes. */
function fakeOctokit(opts: FakeGitHub = {}) {
  const repos = {
    get: vi.fn(async () => {
      if (opts.repoError) throw opts.repoError;
      return { data: { permissions: { admin: false, maintain: false, push: opts.push ?? true, triage: true, pull: true } } };
    }),
  };
  const users = {
    getAuthenticated: vi.fn(async () => {
      if (opts.loginError) throw opts.loginError;
      return { data: { login: opts.login ?? BOT } };
    }),
  };
  const pulls = {
    get: vi.fn(async () => ({ data: { head: { sha: opts.liveHeadSha ?? headSha }, user: { login: opts.author ?? replay.pr.author } } })),
    createReview: vi.fn(async (params: { event: string }) => {
      const failure = typeof opts.createError === "function" ? opts.createError(params.event) : opts.createError;
      if (failure) throw failure;
      return { data: { id: 80, html_url: `${PR_URL}#pullrequestreview-80` } };
    }),
  };
  const all = [repos.get, users.getAuthenticated, pulls.get, pulls.createReview];
  return { octokit: { rest: { repos, users, pulls } } as unknown as ReviewOctokit, repos, users, pulls, all };
}

function setup(github: FakeGitHub = {}, env: Record<string, string> = ALLOW) {
  const gh = fakeOctokit(github);
  const store = createMemoryStore();
  // The fixture ships with the site; treat it like any replay here (the snapshot rules have their own tests).
  const deps: Partial<ReviewDeps> = { octokit: gh.octokit, hasToken: true, store, env, now: () => NOW, isShipped: () => false };
  return { gh, store, deps };
}

const statusRequest = (query: Record<string, string> = { owner, repo, number: String(number), headSha }) =>
  new Request(`http://localhost/api/reviews?${new URLSearchParams(query)}`);

function postRequest(body: unknown, raw = false): Request {
  return new Request("http://localhost/api/reviews", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ? String(body) : JSON.stringify(body),
  });
}

const REJECT_C4 = { c4: { status: "rejected", reason: "retries charge the card twice" }, c1: { status: "approved" } };
const APPROVE_ONLY = { c1: { status: "approved" }, c2: { status: "approved" } };
const payload = (verdicts: unknown = REJECT_C4, extra: Record<string, unknown> = {}) => ({ owner, repo, number, headSha, verdicts, ...extra });

async function status(res: Response) {
  expect(res.status).toBe(200);
  return ReviewStatusSchema.parse(await res.json());
}

async function posted(res: Response) {
  expect(res.status).toBe(200);
  return PostReviewResponseSchema.parse(await res.json());
}

async function expectError(res: Response, httpStatus: number, code: string) {
  expect(res.status).toBe(httpStatus);
  const body = ReviewErrorBodySchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).not.toMatch(/\bat \S+ \(|Error:|stack|Bearer|ghp_/);
  return body.error.message;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("route module", () => {
  it("exports only Next's route fields, on the Node runtime", () => {
    expect(Object.keys(route).sort()).toEqual(["GET", "POST", "dynamic", "maxDuration", "runtime"]);
    expect(route.runtime).toBe("nodejs");
    expect(route.dynamic).toBe("force-dynamic");
  });

  it("is off by default: REVIEW_POST_REPOS is empty, so nothing reaches GitHub", async () => {
    vi.stubEnv("REVIEW_POST_REPOS", "");
    expect(await status(await route.GET(statusRequest()))).toEqual({ canPost: false, mode: "off", reason: REVIEW_COPY.off });
    await expectError(await route.POST(postRequest(payload())), 403, "posting_off");
  });
});

describe("GET /api/reviews", () => {
  it("is off for a repo outside the allowlist, without any GitHub call", async () => {
    const { gh, deps } = setup({}, { REVIEW_POST_REPOS: "someone/else" });
    const res = await status(await handleReviewStatus(statusRequest(), deps));
    expect(res).toEqual({ canPost: false, mode: "off", reason: REVIEW_COPY.off });
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("matches the allowlist case-insensitively and allows posting when the token can push", async () => {
    const { gh, deps } = setup();
    expect(await status(await handleReviewStatus(statusRequest(), deps))).toEqual({
      canPost: true,
      mode: "review",
      reason: `Posts as @${BOT}.`,
    });
    expect(gh.repos.get).toHaveBeenCalledWith({ owner, repo });
    expect(gh.pulls.createReview).not.toHaveBeenCalled();
  });

  it("is disabled with a one-line reason when the token can't push", async () => {
    const { deps } = setup({ push: false });
    expect(await status(await handleReviewStatus(statusRequest(), deps))).toEqual({
      canPost: false,
      mode: "read_only",
      reason: "This server can't write to brewly/brewly-web.",
    });
  });

  it("treats a repo the token can't see as read-only", async () => {
    const { deps } = setup({ repoError: httpError(404, "Not Found") });
    expect((await status(await handleReviewStatus(statusRequest(), deps))).mode).toBe("read_only");
  });

  it("warns when the token's account wrote the PR, going by the replay's author", async () => {
    const { gh, deps } = setup({ login: "Brew-Agent[bot]" });
    expect(await status(await handleReviewStatus(statusRequest(), deps))).toEqual({
      canPost: true,
      mode: "self",
      reason: REVIEW_COPY.selfPreview,
    });
    expect(gh.pulls.get).not.toHaveBeenCalled();
  });

  it("is off when REVIEW_POSTS_PER_DAY is 0, without touching GitHub or the store", async () => {
    const { gh, store, deps } = setup({}, { ...ALLOW, REVIEW_POSTS_PER_DAY: "0" });
    const used = vi.spyOn(store, "reviewPostsUsed");
    expect(await status(await handleReviewStatus(statusRequest(), deps))).toEqual({ canPost: false, mode: "off", reason: REVIEW_COPY.off });
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
    expect(used).not.toHaveBeenCalled();
  });

  it("says when the server doesn't have the replay, without any GitHub call", async () => {
    const { gh, deps } = setup();
    expect(await status(await handleReviewStatus(statusRequest({ owner, repo, number: String(number), headSha: "c".repeat(40) }), deps))).toEqual({
      canPost: false,
      mode: "replay_missing",
      reason: REVIEW_COPY.replayMissing,
    });
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("reads GitHub at most once a minute per repo, however often it's asked", async () => {
    const { gh, deps } = setup();
    for (let i = 0; i < 5; i++) expect((await status(await handleReviewStatus(statusRequest(), deps))).canPost).toBe(true);
    expect(gh.repos.get).toHaveBeenCalledTimes(1);
    expect(gh.users.getAuthenticated).toHaveBeenCalledTimes(1);
    expect(gh.pulls.get).not.toHaveBeenCalled();

    const later = { ...deps, now: () => new Date(NOW.getTime() + GITHUB_READ_TTL_MS + 1) };
    await status(await handleReviewStatus(statusRequest(), later));
    expect(gh.repos.get).toHaveBeenCalledTimes(2);
  });

  it("doesn't keep a failed GitHub read", async () => {
    const { gh, deps } = setup();
    gh.repos.get.mockRejectedValueOnce(httpError(502));
    expect((await status(await handleReviewStatus(statusRequest(), deps))).mode).toBe("unavailable");
    expect((await status(await handleReviewStatus(statusRequest(), deps))).mode).toBe("review");
    expect(gh.repos.get).toHaveBeenCalledTimes(2);
  });

  it("is off without a token, and says so", async () => {
    const { gh, deps } = setup();
    const res = await status(await handleReviewStatus(statusRequest(), { ...deps, hasToken: false }));
    expect(res).toEqual({ canPost: false, mode: "off", reason: REVIEW_COPY.noToken });
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("is disabled once today's posts are used up, without any GitHub call", async () => {
    const { gh, deps, store } = setup({}, { ...ALLOW, REVIEW_POSTS_PER_DAY: "1" });
    await store.reserveReviewPost(NOW, 1);
    expect(await status(await handleReviewStatus(statusRequest(), deps))).toEqual({
      canPost: false,
      mode: "daily_limit",
      reason: REVIEW_COPY.dailyLimit,
    });
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("is unavailable when GitHub fails", async () => {
    const { deps } = setup({ repoError: httpError(500) });
    expect((await status(await handleReviewStatus(statusRequest(), deps))).mode).toBe("unavailable");
  });

  it("rejects a malformed PR reference", async () => {
    const { gh, deps } = setup();
    await expectError(await handleReviewStatus(statusRequest({ owner: "x/y", repo, number: "1" }), deps), 400, "invalid_request");
    await expectError(await handleReviewStatus(statusRequest({ owner, repo, number: "0" }), deps), 400, "invalid_request");
    await expectError(await handleReviewStatus(statusRequest({ owner, repo }), deps), 400, "invalid_request");
    await expectError(await handleReviewStatus(statusRequest({ owner, repo, number: String(number) }), deps), 400, "invalid_request");
    await expectError(
      await handleReviewStatus(statusRequest({ owner, repo, number: String(number), headSha: "main" }), deps),
      400,
      "invalid_request",
    );
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });
});

describe("POST /api/reviews", () => {
  it("is refused for a repo outside the allowlist, with no GitHub call at all", async () => {
    const { gh, deps } = setup({}, { REVIEW_POST_REPOS: "" });
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 403, "posting_off");
    expect(message).toBe(REVIEW_COPY.off);
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("is refused without push permission, and nothing is written", async () => {
    const { gh, deps } = setup({ push: false });
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 403, "no_access");
    expect(message).toBe("This server can't write to brewly/brewly-web.");
    expect(gh.pulls.createReview).not.toHaveBeenCalled();
  });

  it("requests changes when a chapter was rejected, with the server-built body at the replay's head", async () => {
    const { gh, deps } = setup();
    const res = await posted(await handlePostReview(postRequest(payload()), deps));
    expect(res).toEqual({ url: `${PR_URL}#pullrequestreview-80`, event: "REQUEST_CHANGES" });
    expect(gh.pulls.createReview).toHaveBeenCalledTimes(1);
    expect(gh.pulls.createReview).toHaveBeenCalledWith({
      owner,
      repo,
      pull_number: number,
      commit_id: headSha,
      event: "REQUEST_CHANGES",
      body: reviewMarkdown(replay, {
        c1: { status: "approved" },
        c4: { status: "rejected", reason: "retries charge the card twice" },
      }),
    });
  });

  it("comments when nothing was rejected (never approves)", async () => {
    const { gh, deps } = setup();
    const res = await posted(await handlePostReview(postRequest(payload(APPROVE_ONLY)), deps));
    expect(res.event).toBe("COMMENT");
    expect(res.note).toBeUndefined();
    expect(gh.pulls.createReview.mock.calls[0]![0].event).toBe("COMMENT");
  });

  it("posts a rejection on the token owner's own PR as a comment, and says why", async () => {
    const { gh, deps } = setup({ login: replay.pr.author });
    const res = await posted(await handlePostReview(postRequest(payload()), deps));
    expect(res).toEqual({
      url: `${PR_URL}#pullrequestreview-80`,
      event: "COMMENT",
      note: "GitHub doesn't let you request changes on your own PR, so this was posted as a comment.",
    });
    expect(gh.pulls.createReview.mock.calls[0]![0].event).toBe("COMMENT");
  });

  it("doesn't add the self-review note when a comment was asked for anyway", async () => {
    const { deps } = setup({ login: replay.pr.author });
    expect(await posted(await handlePostReview(postRequest(payload(APPROVE_ONLY)), deps))).toEqual({
      url: `${PR_URL}#pullrequestreview-80`,
      event: "COMMENT",
    });
  });

  it("falls back to a comment when GitHub says it's the token owner's own PR", async () => {
    const own = httpError(422, 'Unprocessable Entity: "Review Can not request changes on your own pull request"');
    const { gh, deps } = setup({ loginError: httpError(403), createError: (event) => (event === "REQUEST_CHANGES" ? own : null) });
    const res = await posted(await handlePostReview(postRequest(payload()), deps));
    expect(res.event).toBe("COMMENT");
    expect(res.note).toBe(REVIEW_COPY.selfNote);
    expect(gh.pulls.createReview.mock.calls.map((c) => c[0].event)).toEqual(["REQUEST_CHANGES", "COMMENT"]);
  });

  it("refuses when the PR's head moved since the replay", async () => {
    const { gh, deps } = setup({ liveHeadSha: "1".repeat(40) });
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 409, "head_changed");
    expect(message).toBe("The PR changed since this replay. Replay it again to review the new version.");
    expect(gh.pulls.createReview).not.toHaveBeenCalled();
  });

  it("posts at most REVIEW_POSTS_PER_DAY reviews per UTC day", async () => {
    const { gh, deps } = setup({}, { ...ALLOW, REVIEW_POSTS_PER_DAY: "2" });
    await posted(await handlePostReview(postRequest(payload()), deps));
    await posted(await handlePostReview(postRequest(payload()), deps));
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 429, "daily_limit");
    expect(message).toBe(REVIEW_COPY.dailyLimit);
    expect(gh.pulls.createReview).toHaveBeenCalledTimes(2);

    const tomorrow = { ...deps, now: () => new Date("2026-12-16T00:00:01.000Z") };
    await posted(await handlePostReview(postRequest(payload()), tomorrow));
    expect(gh.pulls.createReview).toHaveBeenCalledTimes(3);
  });

  it("defaults to 10 posts a day", async () => {
    const { gh, deps } = setup();
    for (let i = 0; i < 10; i++) await posted(await handlePostReview(postRequest(payload()), deps));
    await expectError(await handlePostReview(postRequest(payload()), deps), 429, "daily_limit");
    expect(gh.pulls.createReview).toHaveBeenCalledTimes(10);
  });

  it("turns a GitHub refusal into a friendly error and gives the day's post back", async () => {
    const scope = httpError(403, "Resource not accessible by personal access token");
    const { gh, deps } = setup({ createError: scope }, { ...ALLOW, REVIEW_POSTS_PER_DAY: "1" });
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 502, "github_failed");
    expect(message).toBe("GitHub didn't take the review. Your verdicts are safe: try again, or copy it.");

    // The retry works: the refused attempt didn't use up the only post of the day.
    gh.pulls.createReview.mockResolvedValueOnce({ data: { id: 81, html_url: `${PR_URL}#pullrequestreview-81` } });
    expect((await posted(await handlePostReview(postRequest(payload()), deps))).url).toBe(`${PR_URL}#pullrequestreview-81`);
  });

  it("keeps the day's post when the request died without an answer (the review may be up)", async () => {
    const { store, deps } = setup({ createError: new TypeError("fetch failed") });
    await expectError(await handlePostReview(postRequest(payload()), deps), 502, "github_failed");
    expect(await store.reviewPostsUsed(NOW)).toBe(1);
  });

  it("keeps the day's post on a GitHub 5xx (it sometimes creates the review anyway)", async () => {
    for (const status of [500, 502, 504]) {
      const { store, deps } = setup({ createError: httpError(status, "Bad Gateway") });
      const message = await expectError(await handlePostReview(postRequest(payload()), deps), 502, "github_failed");
      expect(message).toBe(REVIEW_COPY.githubFailed);
      expect(await store.reviewPostsUsed(NOW)).toBe(1);
    }
  });

  it("says the PR changed when it was force-pushed between the head check and the post", async () => {
    const moved = httpError(422, 'Unprocessable Entity: "Commit SHA is not part of the pull request"');
    const { store, deps } = setup({ createError: moved });
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 409, "head_changed");
    expect(message).toBe(REVIEW_COPY.headChanged);
    expect(await store.reviewPostsUsed(NOW)).toBe(0);
  });

  it("refuses once today's posts are used up, before any GitHub call", async () => {
    const { gh, store, deps } = setup({}, { ...ALLOW, REVIEW_POSTS_PER_DAY: "1" });
    await store.reserveReviewPost(NOW, 1);
    for (let i = 0; i < 3; i++) await expectError(await handlePostReview(postRequest(payload()), deps), 429, "daily_limit");
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("is off when REVIEW_POSTS_PER_DAY is 0", async () => {
    const { gh, deps } = setup({}, { ...ALLOW, REVIEW_POSTS_PER_DAY: "0" });
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 403, "posting_off");
    expect(message).toBe(REVIEW_COPY.off);
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("reuses write access for a minute, and a head that didn't match, but re-reads a matching head before each post", async () => {
    const stale = setup({ liveHeadSha: "1".repeat(40) });
    for (let i = 0; i < 3; i++) await expectError(await handlePostReview(postRequest(payload()), stale.deps), 409, "head_changed");
    expect(stale.gh.repos.get).toHaveBeenCalledTimes(1);
    expect(stale.gh.pulls.get).toHaveBeenCalledTimes(1);

    const live = setup();
    for (let i = 0; i < 3; i++) await posted(await handlePostReview(postRequest(payload()), live.deps));
    expect(live.gh.repos.get).toHaveBeenCalledTimes(1);
    expect(live.gh.pulls.get).toHaveBeenCalledTimes(3);
  });

  it("only posts from a replay stored under its own PR's id (a stray cache entry can't redirect it)", async () => {
    const elsewhere: Replay = ReplaySchema.parse({
      ...demo,
      pr: { ...demo.pr, owner: "acme", repo: "shop", number: 7, url: "https://github.com/acme/shop/pull/7" },
    });
    // Another PR's replay handed back for this id, and one filed under this id with another PR in it.
    for (const stray of [{ ...elsewhere, id: replayId(elsewhere.pr) }, { ...elsewhere, id: replay.id }]) {
      const { gh, deps } = setup();
      const message = await expectError(
        await handlePostReview(postRequest(payload()), { ...deps, findReplay: async () => stray }),
        404,
        "replay_missing",
      );
      expect(message).toBe(REVIEW_COPY.replayMissing);
      for (const call of gh.all) expect(call).not.toHaveBeenCalled();
    }
  });

  it("says when GitHub's rate limit is the problem", async () => {
    const { deps } = setup({ createError: httpError(403, "API rate limit exceeded") });
    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 502, "github_failed");
    expect(message).toMatch(/rate limit/i);
  });

  it("ignores client-supplied review text: only statuses and one-line, capped reasons are used", async () => {
    const { gh, deps } = setup();
    const body = payload(
      {
        c4: { status: "rejected", reason: `retries\ncharge twice ${"z".repeat(600)}`, body: "INJECTED VERDICT TEXT" },
        c2: { status: "approved", reason: "INJECTED APPROVAL TEXT" },
        c77: { status: "rejected", reason: "INJECTED UNKNOWN CHAPTER" },
      },
      { body: "INJECTED BODY", markdown: "INJECTED MARKDOWN", event: "APPROVE", url: "https://evil.example" },
    );
    const res = await posted(await handlePostReview(postRequest(body), deps));
    expect(res.event).toBe("REQUEST_CHANGES");

    const sent = gh.pulls.createReview.mock.calls[0]![0] as unknown as { body: string; event: string };
    expect(sent.event).toBe("REQUEST_CHANGES");
    expect(sent.body).not.toMatch(/INJECTED|evil\.example/);
    const reason = `retries charge twice ${"z".repeat(600)}`.slice(0, 300);
    expect(sent.body).toBe(reviewMarkdown(replay, { c2: { status: "approved" }, c4: { status: "rejected", reason } }));
    expect(sent.body).toContain(`Reason: ${reason}\n`);
  });

  it("finds a replay from the replay cache, not only the shipped ones", async () => {
    const other: Replay = ReplaySchema.parse({
      ...demo,
      pr: { ...demo.pr, owner: "acme", repo: "shop", number: 7, url: "https://github.com/acme/shop/pull/7" },
    });
    const cached = { ...other, id: replayId(other.pr) };
    const { gh, store, deps } = setup({}, { REVIEW_POST_REPOS: "acme/shop" });
    await store.put(cached);
    const res = await posted(
      await handlePostReview(postRequest({ owner: "acme", repo: "shop", number: 7, headSha, verdicts: REJECT_C4 }), deps),
    );
    expect(res.event).toBe("REQUEST_CHANGES");
    expect(gh.pulls.createReview.mock.calls[0]![0]).toMatchObject({ owner: "acme", repo: "shop", pull_number: 7 });
  });

  it("refuses when the server doesn't have the replay, before calling GitHub", async () => {
    const { gh, deps } = setup();
    const message = await expectError(
      await handlePostReview(postRequest(payload(REJECT_C4, { headSha: "c".repeat(40) })), deps),
      404,
      "replay_missing",
    );
    expect(message).toBe(REVIEW_COPY.replayMissing);
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("refuses an empty review", async () => {
    const { gh, deps } = setup();
    await expectError(await handlePostReview(postRequest(payload({ c99: { status: "approved" } })), deps), 400, "no_verdicts");
    expect(gh.pulls.createReview).not.toHaveBeenCalled();
  });

  it("rejects malformed and oversized requests", async () => {
    const { gh, deps } = setup();
    await expectError(await handlePostReview(postRequest("{not json", true), deps), 400, "invalid_request");
    await expectError(await handlePostReview(postRequest({ ...payload(), headSha: "main" }), deps), 400, "invalid_request");
    await expectError(await handlePostReview(postRequest({ ...payload(), owner: "../x" }), deps), 400, "invalid_request");
    await expectError(await handlePostReview(postRequest({ ...payload(), verdicts: "all good" }), deps), 400, "invalid_request");
    await expectError(
      await handlePostReview(postRequest(payload({ c4: { status: "rejected", reason: "x".repeat(40_000) } })), deps),
      400,
      "invalid_request",
    );
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("fails closed when the post counter is unreachable", async () => {
    const { gh, store, deps } = setup();
    const broken = { ...store, reserveReviewPost: async () => Promise.reject(new Error("redis down")) };
    await expectError(await handlePostReview(postRequest(payload()), { ...deps, store: broken }), 503, "unavailable");
    expect(gh.pulls.createReview).not.toHaveBeenCalled();

    const unreadable = { ...store, reviewPostsUsed: async () => Promise.reject(new Error("redis down")) };
    const fresh = setup();
    await expectError(await handlePostReview(postRequest(payload()), { ...fresh.deps, store: unreadable }), 503, "unavailable");
    for (const call of fresh.gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("refuses a body declared over the size cap without reading it", async () => {
    const { gh, deps } = setup();
    let read = false;
    // highWaterMark 0: the stream only pulls when someone reads it.
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          read = true;
          controller.enqueue(new TextEncoder().encode(JSON.stringify(payload())));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request("http://localhost/api/reviews", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(MAX_BODY_BYTES + 1) },
      body,
      duplex: "half",
    } as RequestInit);
    await expectError(await handlePostReview(request, deps), 400, "invalid_request");
    expect(read).toBe(false);
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("stops reading an undeclared body at the size cap", async () => {
    const { gh, deps } = setup();
    let chunks = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks++;
        controller.enqueue(new Uint8Array(8_192).fill(0x20));
      },
    });
    const request = new Request("http://localhost/api/reviews", { method: "POST", body: endless, duplex: "half" } as RequestInit);
    await expectError(await handlePostReview(request, deps), 400, "invalid_request");
    expect(chunks).toBeLessThanOrEqual(Math.ceil(MAX_BODY_BYTES / 8_192) + 2);
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });

  it("counts the size cap in bytes, not characters", async () => {
    const { gh, deps } = setup();
    const reason = "é".repeat(Math.ceil(MAX_BODY_BYTES / 2) + 10);
    expect(JSON.stringify(payload({ c4: { status: "rejected", reason } })).length).toBeLessThan(MAX_BODY_BYTES);
    await expectError(await handlePostReview(postRequest(payload({ c4: { status: "rejected", reason } })), deps), 400, "invalid_request");
    for (const call of gh.all) expect(call).not.toHaveBeenCalled();
  });
});

describe("a deployed site without Upstash", () => {
  const DEPLOYED = { ...ALLOW, VERCEL_ENV: "production" };
  const UPSTASH = { UPSTASH_REDIS_REST_URL: "https://example.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t" };

  it("keeps posting off, allowlist or not: the day's cap would be per instance and cap nothing", async () => {
    for (const env of [DEPLOYED, { ...ALLOW, VERCEL_ENV: "preview" }]) {
      const { gh, store, deps } = setup({}, env);
      const used = vi.spyOn(store, "reviewPostsUsed");
      expect(await status(await handleReviewStatus(statusRequest(), deps))).toEqual({ canPost: false, mode: "off", reason: REVIEW_COPY.off });
      expect(await expectError(await handlePostReview(postRequest(payload()), deps), 403, "posting_off")).toBe(REVIEW_COPY.off);
      for (const call of gh.all) expect(call).not.toHaveBeenCalled();
      expect(used).not.toHaveBeenCalled();
    }
  });

  it("posts once Upstash holds the shared count, and locally without it", async () => {
    for (const env of [{ ...DEPLOYED, ...UPSTASH }, { ...ALLOW, VERCEL_ENV: "development" }, ALLOW]) {
      const { gh, deps } = setup({}, env);
      expect((await status(await handleReviewStatus(statusRequest(), deps))).canPost).toBe(true);
      await posted(await handlePostReview(postRequest(payload()), deps));
      expect(gh.pulls.createReview).toHaveBeenCalledTimes(1);
    }
  });

  it("says the public demo doesn't post, and how to share the review instead", () => {
    expect(REVIEW_COPY.off).toBe("The public demo doesn't post to GitHub. Copy the review markdown and paste it in the PR.");
  });
});

describe("shipped examples are snapshots", () => {
  /** The shipped fixture, with the real "is it shipped?" check. */
  function shipped(github: FakeGitHub = {}) {
    const s = setup(github);
    return { ...s, deps: { ...s.deps, isShipped: undefined } };
  }

  it("can post while the PR still has the snapshot's head", async () => {
    const { gh, deps } = shipped();
    expect((await status(await handleReviewStatus(statusRequest(), deps))).canPost).toBe(true);
    await posted(await handlePostReview(postRequest(payload()), deps));
    expect(gh.pulls.createReview).toHaveBeenCalledTimes(1);
  });

  it("says up front that an example whose PR moved on can't be posted (no 'replay it again')", async () => {
    const { gh, deps } = shipped({ liveHeadSha: "1".repeat(40) });
    for (let i = 0; i < 3; i++) {
      expect(await status(await handleReviewStatus(statusRequest(), deps))).toEqual({ canPost: false, mode: "off", reason: REVIEW_COPY.snapshot });
    }
    // The head read is reused for a minute, like write access.
    expect(gh.pulls.get).toHaveBeenCalledTimes(1);
    expect(gh.repos.get).toHaveBeenCalledTimes(1);

    const message = await expectError(await handlePostReview(postRequest(payload()), deps), 409, "head_changed");
    expect(message).toBe(REVIEW_COPY.snapshot);
    expect(message).not.toMatch(/replay it again/i);
    expect(gh.pulls.createReview).not.toHaveBeenCalled();
  });

  it("says the same when the example's PR is force-pushed between the head check and the post", async () => {
    const moved = httpError(422, 'Unprocessable Entity: "Commit SHA is not part of the pull request"');
    const { deps } = shipped({ createError: moved });
    expect(await expectError(await handlePostReview(postRequest(payload()), deps), 409, "head_changed")).toBe(REVIEW_COPY.snapshot);
  });

  it("is unavailable when GitHub can't tell the example's head", async () => {
    const { gh, deps } = shipped();
    gh.pulls.get.mockRejectedValueOnce(httpError(502));
    expect((await status(await handleReviewStatus(statusRequest(), deps))).mode).toBe("unavailable");
  });
});

describe("preloaded examples", () => {
  it("finds an example's shipped replay without the replay cache, so an allowlisted example can post", async () => {
    const example = PRELOADED[0]!.replay;
    const pr = example.pr;
    const { gh, store, deps } = setup({ liveHeadSha: pr.headSha }, { REVIEW_POST_REPOS: `${pr.owner}/${pr.repo}` });
    const cached = vi.spyOn(store, "get");
    const query = { owner: pr.owner, repo: pr.repo, number: String(pr.number), headSha: pr.headSha };
    expect((await status(await handleReviewStatus(statusRequest(query), deps))).mode).toBe("review");
    expect(cached).not.toHaveBeenCalled();

    const rejected = example.chapters[0]!.id;
    const body = { owner: pr.owner, repo: pr.repo, number: pr.number, headSha: pr.headSha, verdicts: { [rejected]: { status: "rejected", reason: "Retries must reuse the idempotency key" } } };
    expect((await posted(await handlePostReview(postRequest(body), deps))).event).toBe("REQUEST_CHANGES");
    expect(gh.pulls.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ owner: pr.owner, repo: pr.repo, pull_number: pr.number, commit_id: pr.headSha, event: "REQUEST_CHANGES" }),
    );
  });
});
