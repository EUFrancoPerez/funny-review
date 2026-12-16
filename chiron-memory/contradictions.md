# contradiction

A memory that clashes with newer reality — flagged to be resolved.

## "See an example" no longer points at the fixture

**What:** The decision "The player gets the demo fixture from the server and validates API answers on the client" says the example link is the fixture's own PR, `/r/brewly/brewly-web/482?fixture=demo`, pinned to `playerPath(demo.pr)`. Since WO7, `EXAMPLE_REPLAY_PATH` is `/r/EUFrancoPerez/funny-review-demo/1`, the demo PR's preloaded replay, pinned to `playerPath(DEMO_EXAMPLE)` in `components/home/PrUrlForm.test.tsx`.
**Why:** The preloaded replay is the real demo PR (2,000+ lines, planned by Claude), while the fixture is a hand-written excerpt; both play without the API. `?fixture=demo` still works for UI work.
**Where:** `lib/player/paths.ts`, `components/home/PrUrlForm.test.tsx`, `chiron-memory/decisions.md` (the fixture decision's Learned line).
**Learned:** Resolve by updating that Learned line the next time the decisions file is edited outside a parallel Work Order; the fixture still titles the tab after its own PR.
