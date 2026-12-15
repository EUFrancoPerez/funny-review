# decision

A choice made and the reasoning behind it — the path taken over the alternatives.

## One shared replay contract in lib/replay/schema.ts

**What:** Every Work Order exchanges data through the zod 4 schemas and inferred types in `lib/replay/schema.ts`. WO1 ingestion returns an `Ingestion` (`pr`, `files`, `hunks`, `filler`). WO2 turns it into a `Replay` (`version: 1`, `id`, plus `modules`, `edges`, `chapters`, `stats`, `generatedAt`, `model`), and WO3, WO4 and WO5 only read a `Replay`. Hunk IDs are `H1`…`Hn` in one sequence over all files (GitHub file order, then patch order), filler files included. Chapters reference hunks by ID only. `replayId(pr)` = `owner/repo#number@headSha` is both the replay id and the cache key.
**Why:** The planner, plot twists, diff viewer, map and credits all point at the same hunks. One typed, validated contract lets those Work Orders run in parallel against `fixtures/replay-demo.json` without Claude, and keeps diff text coming from GitHub because chapters can't carry code. We kept a single H sequence, including filler, rather than numbering only real code, so IDs never shift when the filler rules change.
**Where:** `lib/replay/schema.ts` (schemas, types, `replayId`), `lib/github/ingest.ts` (produces `Ingestion`), `lib/diff/hunks.ts` (numbering), `fixtures/replay-demo.json` and its test (reference `Replay`).
**Learned:** The schema can't express the cross-field rules: every non-filler hunk is in exactly one chapter, no filler hunk is in any, every non-filler `noDiff` file is in exactly one chapter's `files`, a plot twist points at a hunk of its own chapter, and module ids resolve. WO2's validator has to enforce them. `fixtures/replay-demo.test.ts` shows the checks. `Hunk.text` excludes the `\n` before the next `@@`, so `hunks.map(h => h.text).join("\n")` rebuilds the patch exactly (see the CRLF gotcha). The demo fixture is a condensed excerpt, but its `pr` totals (+343 −13, 17 files) match its `files`, so a "nothing dropped" check (`files.length === pr.changedFiles`) holds on it. The 2,431-line story belongs to the real demo PR, not the fixture.

## Diffless files are placed in chapters by path

**What:** A file GitHub sends without a patch keeps `noDiff: true` and zero hunks, plus a `noDiffReason`: `too_large` when GitHub counted changed lines but dropped the patch, `no_line_changes` otherwise (binary, empty, mode change, or a rename/copy without edits). Non-filler `noDiff` files go into a chapter's optional `files` list, each in exactly one chapter.
**Why:** A chapter can only claim hunks, so an image or a plain rename had no owner and the player could leave it out silently. Only `too_large` means the diff is truncated, so the UI can say "too large to show" without mislabelling a rename. `changes > 0` can't replace the reason: GitHub reports 0 changes for binary files.
**Where:** `lib/replay/schema.ts` (`NoDiffReasonSchema`, `FileChange.noDiffReason`, `Chapter.files`), `lib/github/ingest.ts`, `fixtures/replay-demo.json` (chapter c6 owns `public/images/plan-picker-hero.png`).
**Learned:** GitHub's file list can't tell a binary file from an empty one, or a pure rename from a renamed binary, so the reason stays coarse. Use `status` and `previousPath` to word the UI.

## Ingestion reads only public repos, at one head SHA

**What:** `ingestPr` rejects private and internal repos as `not_found` right after `pulls.get`, before listing files. After paging the file list it calls `pulls.get` again. If the head SHA moved, the list doesn't match `changed_files`, or a path repeats, it retries the whole read once (`MAX_READ_ATTEMPTS = 2`) and then throws `github_unavailable`.
**Why:** The server token (and `gh auth token` locally) can usually read private repos, and the spec keeps them out of scope, so GitHub's own 404 isn't enough. A push between `pulls.get` and the last page would store one version's files under the other's SHA, and the cache keyed by `headSha` would serve that mix for good.
**Where:** `lib/github/ingest.ts` (`isPublicRepo`, `readPr`), tested in `lib/github/ingest.test.ts` with a fake GitHub that can push mid-read.
**Learned:** A private PR gets the same "not found or not public" error as a missing one, so the site never confirms that a private repo exists.

## The player gets the demo fixture from the server and validates API answers on the client

**What:** `app/r/[owner]/[repo]/[number]/page.tsx` (a Server Component) handles `?fixture=demo`: it statically imports `fixtures/replay-demo.json`, parses it with `ReplaySchema` and passes it to `<Player initialReplay>`, so no request is made. Otherwise the client `Player` calls `loadReplay(prUrl(ref))` from `lib/player/loadReplay.ts`, which POSTs `{ url }` to `/api/replays`, `safeParse`s `CreateReplayResponse` on 2xx and `ReplayErrorBody` otherwise, and turns anything else (network failure, non-JSON, wrong shape) into a generic friendly `network` error. It never throws. `loadReplay` shares one in-flight request per PR URL. Route params go through `parsePrUrl` first, so a junk `/r/` address shows an error card and never reaches the API.
**Why:** Importing the fixture in the server page keeps its 30 KB out of the client bundle. React Strict Mode runs effects twice in dev, so without the shared request one page load planned the same PR twice (two Claude calls, two ticks of the daily cap). The API's `message` is shown as-is, so only a validated `ReplayErrorBody` may supply it.
**Where:** `app/r/[owner]/[repo]/[number]/page.tsx`, `components/player/Player.tsx`, `lib/player/loadReplay.ts` (+ test), `components/player/ErrorCard.tsx` (title per code, "Try again" only for `rate_limited`, `github_unavailable`, `planner_failed`, `network`).
**Learned:** Tests that leave a fetch pending keep its URL in the in-flight map, so each `Player` test uses its own PR number. The example link is `/r/EUFrancoPerez/funny-review-demo/1?fixture=demo` (`EXAMPLE_REPLAY_PATH` in `lib/player/paths.ts`); with the fixture, the header shows the fixture's PR (brewly/brewly-web#482), not the URL's.

## Chapter verdicts live in a React context saved to sessionStorage per replay

**What:** `lib/player/verdicts.tsx` exports `<VerdictsProvider replayId>` and `useVerdicts()` → `{ verdicts, approve(id), reject(id, reason), clear(id) }`, where `verdicts` is `Record<chapterId, { status: "approved" | "rejected", reason?: string }>`. `ReplayView` wraps the player in the provider. State is saved under `verdictsStorageKey(replay.id)` (`funny-review:verdicts:<id>`), and `readStoredVerdicts(replayId)` reads it outside React. `reject` collapses whitespace and trims the reason, and ignores an empty one.
**Why:** The Credits screen (WO5) needs every verdict and reason without a server or login. Saving per tab survives a reload mid-review, and a new session starts clean. Keying by `replay.id` (which includes the head SHA) drops old verdicts when the PR gets new commits.
**Where:** `lib/player/verdicts.tsx` (usage comment at the top), `components/player/VerdictBar.tsx`, `ChapterRail.tsx` (✅/❌ mark, reason in the `title` tooltip), `ChapterCard.tsx` (verdict banner), `VerdictTally.tsx`.
**Learned:** sessionStorage doesn't exist during SSR, so the provider starts empty, loads in an effect, and saves only once it has loaded that replay id. Otherwise the empty first render would wipe what the tab had saved. Malformed stored entries are dropped, and a rejection without a reason counts as malformed.

## The diff viewer orders files by the chapter, hunks inside a file by patch order

**What:** `chapterFileGroups(replay, chapter)` keeps only the chapter's `hunkIds`, groups them by file in the order the chapter first mentions each file, and sorts a file's hunks by replay (patch) order. It skips unknown and repeated IDs. Each row's old/new line numbers are counted from the `@@` header by `parseHunkText`. The rendered `@@` line plus the raw patch lines (in `[data-diff-line]` cells) join back to exactly `Hunk.text`. Chapter `files` (noDiff) are listed as "No diff available." with a reason worded from `status`, `previousPath` and `noDiffReason`.
**Why:** The planner lists hunks in build order (schema → migration → types, code before its test), and the product's point is not to show GitHub's alphabetical order. Within a file, patch order keeps line numbers going down the page.
**Where:** `lib/player/diff.ts` (+ test), `components/player/DiffViewer.tsx`, `lib/player/format.ts` (`noDiffReason`).
**Learned:** Component tests check "only this chapter's hunks" by comparing `[data-hunk-id]` with `hunkIds`, and check "GitHub's exact text" by joining the `[data-diff-line]` cells. Keep the +/−/space prefix inside that cell (in its own `select-none` span) so the check stays exact.
