# contradiction

A memory that clashes with newer reality — flagged to be resolved.

## CLAUDE.md and the spec name client.messages.parse; the planner uses client.beta.messages.parse

**What:** `CLAUDE.md` (Environment) and `docs/SPEC.md` (Tech → Claude) say to call `client.messages.parse` with `zodOutputFormat`. The planner calls `client.beta.messages.parse` with `betaZodOutputFormat`, same model, `output_config` and guards.
**Why:** The same spec section asks to opt into server-side refusal fallbacks when the installed SDK types them, and `@anthropic-ai/sdk` 1.21.0 types `fallbacks` and the `server-side-fallback-2026-07-01` beta only on `client.beta.messages`. The two instructions can't both be followed literally.
**Where:** `lib/planner/plan.ts`; `CLAUDE.md`, `docs/SPEC.md` line "Call `client.messages.parse(...)`".
**Learned:** To resolve: reword CLAUDE.md and the spec to "`messages.parse` (beta namespace while fallbacks are beta)", or move back to `client.messages.parse` once the SDK types `fallbacks` there.
