# config

Setup and configuration — env vars, flags, how to run the project.

## Review posting env: REVIEW_POST_REPOS and REVIEW_POSTS_PER_DAY

**What:** `REVIEW_POST_REPOS` is a comma- (or space-) separated list of `owner/repo`, matched case-insensitively; entries that aren't `owner/repo` are skipped. Empty (the default) turns "Post review to GitHub" off everywhere. `REVIEW_POSTS_PER_DAY` is a whole number of reviews per UTC day across all repos (default 10, `0` turns posting off).
**Why:** The public site must not let anonymous visitors post as the server's token; posting is opt-in per repo, and the daily cap bounds what one allowlisted repo can receive.
**Where:** `lib/review/gate.ts` (`reviewPostRepos`, `isRepoAllowed`, `reviewPostsPerDay`), `.env.example`, README.
**Learned:** Both are read per request. Locally `GITHUB_TOKEN` can be empty and the server uses `gh auth token`, so an allowlisted repo posts as your own GitHub account.
