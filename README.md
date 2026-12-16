# Funny Review

**Don't read the PR. Replay it.**

Funny Review replays any GitHub pull request as a short, visual, guided story: chapters in build order on a live map of the code, with narration, "plot twist" risk flags, and corrections at the chapter level instead of the line level. Verdicts post as a GitHub review or become a Chiron Work Order for a builder agent.

Built for the Taller Chiron Challenge (Dec 2026). Spec: [docs/SPEC.md](docs/SPEC.md).

## Run locally

Needs Node 22.x (22.9 or newer) and npm.

```bash
npm install
cp .env.example .env.local    # then set ANTHROPIC_API_KEY (and GITHUB_TOKEN, or log in with `gh`)
npm run dev                   # http://localhost:3000
npm run preload -- https://github.com/owner/repo/pull/123   # optional: save a replay as an example
```

Without any keys the three example replays still play. For live replays:

- `GITHUB_TOKEN`: a token that can read public repos. If it's empty and you aren't in production, the server uses `gh auth token` from the GitHub CLI. Without either, GitHub allows 60 unauthenticated requests an hour. The token stays on the server.
- `ANTHROPIC_API_KEY`: needed from WO2 on (the chapter planner). Server-side only.
- `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or Vercel's `KV_REST_API_URL` + `KV_REST_API_TOKEN`): optional. The replay cache, the daily counter and the planning lock (one Claude call per head SHA across server instances) use Upstash Redis when set, memory per instance otherwise (fine locally; a deployed site without Upstash runs in demo mode instead, see [Environment](#environment)).
- `REPLAYS_PER_DAY`: new Claude-planned replays per UTC day (default 20). Cached replays don't count.

Checks (all four must pass before a Work Order is handed off):

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

### Where things live

- `lib/github/`: PR URL parsing, the server-only Octokit client, `readPrHead` (metadata only, one request) and `ingestPr` (metadata plus every changed file, paginated).
- `lib/diff/`: hunk splitting (`H1`…`Hn`) and filler classification.
- `lib/replay/schema.ts`: the shared replay contract (zod schemas and types) that every Work Order reads.
- `lib/planner/`: the Claude chapter planner: model-facing plan schema, prompt builder, `planWithClaude` and the validator (`buildReplay`) that turns any plan into a valid replay.
- `lib/replay/createReplay.ts`, `store.ts`, `api.ts`: `POST /api/replays` (`app/api/replays/route.ts`): URL → PR metadata → cache → full read → size cap (lines, files, hunks, prompt bytes) → planning lock → daily cap → Claude → validator → cache.
- `fixtures/replay-demo.json`: a hand-written replay for building the UI without calling Claude.

## See it

![Chapter 4 of the demo PR: the plot twist where a retried payment can charge the card twice](docs/screenshots/hero.png)

![The home page: paste a PR link, or press play on one of three example replays](docs/screenshots/home.png)

## How it works

1. **Read.** Paste a GitHub PR link. Funny Review reads every changed file from GitHub, splits the patches into hunks (`H1`…`Hn`) and sets lockfiles, snapshots and generated, minified or vendored files aside as filler.
2. **Plan.** One Claude call (structured output) groups the hunks into 4 to 8 chapters in build order. Each chapter says why the step exists, what it touches and how risky it is, with a "plot twist" when something looks wrong. Code then checks the plan: every non-filler hunk lands in exactly one chapter, and the diff on screen is always GitHub's own text, never the model's.
3. **Replay.** Step through the chapters (←/→), read only that chapter's hunks, and approve or reject whole chapters instead of lines. A rejection takes one sentence.
   The code map lights up the modules each chapter touches (red for a plot twist), and **▶ Play** narrates the chapters with captions, in a Serious or Funny tone (Space plays and pauses).
4. **Fix.** **Finish 🎬** rolls the Credits, where the verdicts become a GitHub review or Chiron Work Orders (see below).

## Try it

Three replays ship with the app as static JSON in `data/preloaded/`. They open instantly, with no GitHub or Claude call, even on a server without any keys. They are the three cards on the home page, and "See an example" opens the first one.

| Replay | Player path | Why it's there |
|---|---|---|
| [EUFrancoPerez/funny-review-demo#1](https://github.com/EUFrancoPerez/funny-review-demo/pull/1) | `/r/EUFrancoPerez/funny-review-demo/1` | The demo: a 2,000+ line, AI-written "coffee subscriptions" PR. Chapter 4's plot twist: retries drop the idempotency key, so a timed-out charge can go through twice. |
| [EUFrancoPerez/funny-review#2](https://github.com/EUFrancoPerez/funny-review/pull/2) | `/r/EUFrancoPerez/funny-review/2` | Dogfooding: the PR that built Funny Review's own chapter planner (WO2). |
| [vitejs/vite#22883](https://github.com/vitejs/vite/pull/22883) | `/r/vitejs/vite/22883` | A real open-source PR: "feat(bundled-dev): client-side HMR". |

They were generated through the same ingestion + planner path as any live replay (`POST /api/replays` on a local server, before `npm run preload` existed), and contain only public PR data. In the demo PR, the three plot twists were then shortened by hand to one sentence each, and given the exact `line` the diff marks. Running `npm run preload` on one of them regenerates its file and drops those edits.

### Preload a replay

`npm run preload -- <pr-url>` replays one PR on your machine with your keys (one Claude call), checks the result against the replay schema and writes `data/preloaded/<owner>-<repo>-<n>.json` (lowercase). A missing or invalid URL, a PR over the size cap or any GitHub or planner error exits non-zero with a message and writes no file. It overwrites an existing file only when that file holds a replay of the same PR.

To show a new file in the app:

1. import it in `PRELOADED_FILES` in `lib/replay/preloaded.ts`;
2. add the PR to `EXAMPLES` in `lib/replay/examples.ts` (its title must match the replay's).

The tests check every file in `data/preloaded/` against the schema and fail until both steps are done.

The script runs `scripts/preload.ts` with `tsx --conditions=react-server`, because the pipeline imports `server-only`.

## Credits, reviews and Chiron Work Orders (WO5)

After the last chapter (**Finish 🎬**, or the small Finish link under "Your verdicts") the player rolls the **Credits**: the PR's author and the time spent, verdict summary, "Starring" (the most-touched files), and the plot twists with what you did about each (caught, approved anyway, not reviewed). From there:

- **Copy review markdown**: every chapter with ✅ / ❌ / ⏭, the rejection reasons and the files.
- **Copy Chiron Work Order**: one ready-to-paste message per rejected chapter for Chiron's Plan chat, shown in full under the button (copy-paste only, nothing is sent to Chiron).
- **Post review to GitHub**: `REQUEST_CHANGES` if any chapter was rejected, otherwise `COMMENT` (never `APPROVE`), posted server-side as `GITHUB_TOKEN` through `/api/reviews`. The token never reaches the browser.

Posting is off unless you turn it on:

- `REVIEW_POST_REPOS`: comma-separated `owner/repo` list (case-insensitive) where posting is allowed. Empty (the default) turns posting off everywhere, so the public site can't post as your token.
- `REVIEW_POSTS_PER_DAY`: reviews this server may post per UTC day (default 10, `0` turns posting off). Counted in Upstash Redis when configured, in memory otherwise. A Vercel deployment without Upstash keeps posting off whatever the allowlist says, since a per-instance count would cap nothing.

On an allowlisted repo the server also checks that the token can push there, that the PR's head is still the replayed SHA, and whether the token's account wrote the PR (then a rejection posts as a comment, since GitHub doesn't let you request changes on your own PR). It builds the review body itself from the replay it has; the browser only sends verdict statuses and one-line reasons. Text in the posted review can't mention anyone, reference other issues or carry links, and GitHub reads are reused for a minute so status checks can't use up the token's rate limit.

- `lib/review/`: review markdown, Chiron Work Orders, verdict sanitizing, the posting gates (`post.ts`) and the `/api/reviews` contract (`api.ts`).
- `components/credits/`: the Credits screen and its copy / post actions.

## Environment

| Variable | | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | **Required** for live replays | The Claude key for the chapter planner. Server only. The examples don't need it. |
| `GITHUB_TOKEN` | **Required** for live replays | Reads public PRs. With `npm run dev` or `npm run preload` it can stay empty if you are logged in with `gh`; production builds (a deployed site included) have no such fallback. The examples don't need it. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional | Upstash Redis for the shared replay cache, the 20-a-day counter and the planning lock. Vercel's `KV_REST_API_URL` / `KV_REST_API_TOKEN` work too. **Without Upstash, a deployed site runs in demo mode.** |
| `REPLAYS_PER_DAY` | Optional | New Claude-planned replays per UTC day (default 20). Cached replays and the examples don't count. |
| `FUNNY_REVIEW_DEMO_MODE` | Optional | `1` forces demo mode on any host. Empty or `0`: decided from the deployment, as below; nothing turns it off on a deployed site without Upstash. Any other value counts as `1`. |
| `SITE_URL` | Optional | The public address for share links (`og:image`), read at build time. Empty: Vercel's production domain, else `http://localhost:3000`. Set it on any host other than Vercel. |
| `REVIEW_POST_REPOS` | Optional | Comma-separated `owner/repo` list where "Post review to GitHub" may post as `GITHUB_TOKEN`. Empty: posting is off. See [Credits, reviews and Chiron Work Orders](#credits-reviews-and-chiron-work-orders-wo5). |
| `REVIEW_POSTS_PER_DAY` | Optional | GitHub reviews the server may post per UTC day (default 10, `0` turns posting off). |

**Demo mode.** On a Vercel production or preview deployment (`VERCEL_ENV`) without Upstash, the in-memory counter would run per server instance and cap nothing, so the site plans no new replays: the three examples play, and any other PR gets a friendly "Demo mode: examples only" card with links to them, without a GitHub or Claude call. With Upstash set, new replays work under the shared daily cap. Locally (no `VERCEL_ENV`) the in-memory counter is used and new replays just work. Only Vercel is detected: on another host without Upstash, set `FUNNY_REVIEW_DEMO_MODE=1`.

## Deploy on Vercel

1. Import the repo in Vercel. It's a stock Next.js 15 app; `engines.node` is `22.x`.
2. Set `ANTHROPIC_API_KEY` and `GITHUB_TOKEN`, and add an Upstash Redis database for live replays. Leave Upstash out to run the public site in demo mode.
3. With Upstash (live replays on), add a rate-limit rule in Vercel's Firewall for `POST /api/replays` per IP (for example 10 a minute): every new PR costs a GitHub read on the shared token before the daily cap can answer.
4. Deploy. `POST /api/replays` asks for `maxDuration = 300` seconds, enough for one planner call on a PR near the size cap (Vercel Hobby allows 300 s with Fluid compute). The share image is `app/opengraph-image.tsx`, and `metadataBase` comes from `SITE_URL`, else `VERCEL_PROJECT_PRODUCTION_URL`.

## Built with Chiron

Funny Review was planned in Chiron as 7 Work Orders across 4 milestones (see [docs/SPEC.md](docs/SPEC.md)):

- **M1 Read:** WO1 scaffold + PR ingestion.
- **M2 Replay:** WO2 chapter planner, WO3 player UI, WO4 map + Play mode.
- **M3 Fix:** WO5 verdicts → GitHub review + Chiron Work Order, and WO6 redo chapter (the spec's nice-to-have).
- **M4 Ship:** WO7 preloaded replays + deploy.

Each Work Order was built by Claude Code agents from its spec and acceptance criteria, reviewed against them, and merged as its own PR: #1 WO1 scaffold + ingestion, #2 WO2 planner, #3 WO3 player, and later PRs for WO4, WO5 and WO7. The dogfooding example above is PR #2, replayed by the planner it added. Decisions and gotchas the agents learned along the way are kept in `chiron-memory/`.
