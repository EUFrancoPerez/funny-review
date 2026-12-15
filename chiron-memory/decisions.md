# decision

A choice made and the reasoning behind it — the path taken over the alternatives.

## One shared replay contract in lib/replay/schema.ts

**What:** Every Work Order exchanges data through the zod 4 schemas and inferred types in `lib/replay/schema.ts`. WO1 ingestion returns an `Ingestion` (`pr`, `files`, `hunks`, `filler`). WO2 turns it into a `Replay` (`version: 1`, `id`, plus `modules`, `edges`, `chapters`, `stats`, `generatedAt`, `model`), and WO3, WO4 and WO5 only read a `Replay`. Hunk IDs are `H1`…`Hn` in one sequence over all files (GitHub file order, then patch order), filler files included. Chapters reference hunks by ID only. `replayId(pr)` = `owner/repo#number@headSha` is both the replay id and the cache key.
**Why:** The planner, plot twists, diff viewer, map and credits all point at the same hunks. One typed, validated contract lets those Work Orders run in parallel against `fixtures/replay-demo.json` without Claude, and keeps diff text coming from GitHub because chapters can't carry code. We kept a single H sequence, including filler, rather than numbering only real code, so IDs never shift when the filler rules change.
**Where:** `lib/replay/schema.ts` (schemas, types, `replayId`), `lib/github/ingest.ts` (produces `Ingestion`), `lib/diff/hunks.ts` (numbering), `fixtures/replay-demo.json` and its test (reference `Replay`).
**Learned:** The schema can't express the cross-field rules: every non-filler hunk is in exactly one chapter, no filler hunk is in any, a plot twist points at a hunk of its own chapter, and module ids resolve. WO2's validator has to enforce them. `fixtures/replay-demo.test.ts` shows the checks. `Hunk.text` excludes the line break before the next `@@`, so `hunks.map(h => h.text).join("\n")` rebuilds an LF patch. The demo fixture is a condensed excerpt: `pr` carries GitHub's headline totals (+2431 −318, 47 files), while `files`, `hunks` and `stats` describe only the 18 hunks it includes.
