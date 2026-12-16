# config

Setup and configuration — env vars, flags, how to run the project.

## Review posting env: REVIEW_POST_REPOS and REVIEW_POSTS_PER_DAY

**What:** `REVIEW_POST_REPOS` is a comma- (or space-) separated list of `owner/repo`, matched case-insensitively; entries that aren't `owner/repo` are skipped. Empty (the default) turns "Post review to GitHub" off everywhere. `REVIEW_POSTS_PER_DAY` is a whole number of reviews per UTC day across all repos (default 10, `0` turns posting off).
**Why:** The public site must not let anonymous visitors post as the server's token; posting is opt-in per repo, and the daily cap bounds what one allowlisted repo can receive.
**Where:** `lib/review/gate.ts` (`reviewPostRepos`, `isRepoAllowed`, `reviewPostsPerDay`), `.env.example`, README.
**Learned:** Both are read per request. Locally `GITHUB_TOKEN` can be empty and the server uses `gh auth token`, so an allowlisted repo posts as your own GitHub account.

## Deploy configuration (Vercel)

**What:** `package.json` `engines.node` is `22.x`; there is no `vercel.json` (Next is auto-detected and the route sets its own config). `app/api/replays/route.ts` keeps `maxDuration = 300`. `app/layout.tsx` sets `metadataBase` from `siteUrl()` (`lib/site.ts`): `SITE_URL` (any host; a bare host means https), else `https://` + `VERCEL_PROJECT_PRODUCTION_URL`, else `http://localhost:3000`. It's read at build time (the layout is static). Live replays need `ANTHROPIC_API_KEY` and `GITHUB_TOKEN`; Upstash (`UPSTASH_REDIS_REST_URL`/`_TOKEN` or `KV_REST_API_URL`/`_TOKEN`) is optional, and without it a deployed site is in demo mode. `FUNNY_REVIEW_DEMO_MODE=1` forces demo mode on; nothing forces it off.
**Why:** 300 s covers one planner call for a PR near the size cap (Vercel Hobby allows it with Fluid compute). Social previews need an absolute og:image URL, and the production domain is the stable one, for preview deployments too.
**Where:** `package.json`, `app/api/replays/route.ts`, `app/layout.tsx`, `lib/site.ts` (+ test), `app/opengraph-image.tsx`, `.env.example`, README "Environment" and "Deploy on Vercel".
**Learned:** To look at demo mode locally: `npm run build`, then `VERCEL_ENV=preview npx next start -p <port>` with no Upstash variables, and paste any non-example PR. The examples, the home page and the OG image work the same in demo mode, so one server covers every screenshot.
