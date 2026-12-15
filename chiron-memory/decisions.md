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

## The planner returns a grouping; the validator builds the replay

**What:** Claude answers one `client.messages.parse` call with the model-facing `PlanSchema` (`lib/planner/planSchema.ts`): chapters (copy, intent, `hunkIds`, `files`, module ids, risk with an optional plot twist), modules and edges. No ids, order, stats, PR data or diff text. `buildReplay(ingestion, plan, { model, now })` (`lib/planner/validate.ts`) is pure and total: unknown, filler and duplicate hunk ids and diffless paths are dropped (first occurrence wins), leftovers go to a last `unsorted: true` chapter, empty chapters are dropped and the rest renumbered `c1..cn`, a plot twist outside its chapter is dropped (level kept), module refs and edges must resolve, and `pr`/`files`/`hunks`/`filler` are copied from the ingestion. The result goes through `ReplaySchema.parse`.
**Why:** The model can drop, repeat or invent ids, and the spec forbids model-written diff text. A small model schema (objects, arrays, strings, enums, one optional; no regex, min/max or descriptions) keeps structured outputs simple, and every invariant lives in code where tests pin it.
**Where:** `lib/planner/` (`planSchema`, `prompt`, `scope`, `validate`, `plan`), tests next to each file, messy model output in `fixtures/plan-messy.json`.
**Learned:** Blank copy is filled (title becomes `Chapter n`, a missing tone copies the other) and bad enums are coerced (`other`, `none`), so the replay always validates. A plan that places nothing outside Unsorted is `planner_failed` and is not cached; otherwise a useless replay would stick to that head SHA for good. A PR whose changes are all filler skips Claude and the daily cap and gets zero chapters with `model: "none"`. `estMinutes` = the longer narration tone of each chapter at 150 wpm, plus 0.5 min per chapter, rounded to 0.1.

## Replay cache, size cap and the daily slot

**What:** `createReplay` runs parse URL → `ingestPr` → (single-flight per replay id) cache hit? → size cap → daily slot → Claude → `buildReplay` → cache. Size cap: more than 6,000 changed lines in NON-filler hunks, or more than 300 changed files (filler included), is `too_large`. The daily slot (20 per UTC day, `REPLAYS_PER_DAY`) is reserved atomically right before the Claude call, and given back only when `PlannerError.spent` is false: the API answered with an error status (400, 429, 529…) or the SDK failed before sending. A refusal, a null or unusable parsed output, a timeout or an abort keep the slot. The store is Upstash Redis through its REST API with `fetch` (no dependency) when `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` or `KV_REST_API_URL` + `KV_REST_API_TOKEN` are set, else memory per instance (LRU of 100 replays).
**Why:** Filler bodies never reach the model, so counting their lines would reject replayable PRs. A response that produced tokens was billed, so giving its slot back would let one failing PR burn unlimited spend through retries; an error status costs nothing, so keeping that slot would let a Claude outage eat the day's budget. The counter fails closed (Redis down means `planner_failed` and no Claude call), so spend is never uncounted.
**Where:** `lib/replay/createReplay.ts`, `lib/replay/store.ts` (`reserveDailySlot` = pipeline `INCR` + `EXPIRE` 48 h, then `DECR` if over the limit; keys `fr:replay:v1:{id}` with a 90-day TTL and `fr:replays-per-day:{YYYY-MM-DD}`), `lib/replay/handler.ts`, `app/api/replays/route.ts`.
**Learned:** Single-flight is per instance, so two instances can still plan the same id at once (both count). A failed cache write is logged and the replay is still returned, but the next request plans again. Values read from Redis are re-validated with `ReplaySchema`; one that no longer fits is a miss. Requests that join a flight get `cached: false`, like the one that planned.

## No server-side refusal fallback in the planner (yet)

**What:** The planner calls `client.messages.parse` without `fallbacks` or the `server-side-fallback-2026-07-01` beta. A refusal becomes `refused` (422) with a friendly message.
**Why:** In `@anthropic-ai/sdk` 1.21.0, `fallbacks` (`BetaFallbacksParam`) is typed only on `client.beta.messages`, not on the non-beta `messages.parse` the spec prescribes, and a fallback would change the replay's `model`. The spec makes the fallback optional.
**Where:** `lib/planner/plan.ts`.
**Learned:** To opt in later, switch to `client.beta.messages.parse` with `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"`, and keep recording `message.model` on the replay.
