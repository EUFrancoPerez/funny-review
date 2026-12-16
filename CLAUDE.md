# Funny Review — notes for agents

Read `docs/SPEC.md` first. It is the source of truth for scope, and each Work Order maps to a row in its table.

## Environment

- Local Node is **22.9**. Keep these pins: `tailwindcss@4.1` / `@tailwindcss/postcss@4.1`, `vitest@3`. Newer majors need Node ≥ 22.12.
- Claude: `@anthropic-ai/sdk`, model `claude-opus-5-5`. Use structured outputs via `client.beta.messages.parse` + `betaZodOutputFormat` (`@anthropic-ai/sdk/helpers/beta/zod`) with `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"` (the beta namespace is where SDK 1.21 types fallbacks; see `lib/planner/plan.ts`) and guard `parsed_output === null` and `stop_reason === "refusal"`. Thinking is always on for this model. Tune with `output_config.effort`, never `budget_tokens` or `temperature` (both return 400).
- Credentials come from the environment: `ANTHROPIC_API_KEY` and `GITHUB_TOKEN` (fallback `gh auth token` locally). Never commit secrets. `.env.local` is git-ignored.

## Commands

- `npm run dev`, `npm run build`, `npm test` (vitest), `npm run typecheck`, `npm run lint`.
- Before you hand off a Work Order, all four of `typecheck`, `lint`, `test` and `build` must pass.

## Rules

- The diff text shown to users always comes from GitHub data, never from model output.
- Every non-filler hunk must end up in exactly one chapter (validator in code).
- Don't send filler file bodies (lockfiles, snapshots, generated, minified, vendored) to the model.
- Keep the UI dark, bold, and playful ("Plot twist", "Credits"), but keep the copy short.

<!-- chiron-memory:start -->
# Project memory (chiron-memory)

This project uses chiron-memory: `chiron-memory/` holds atomic knowledge items
(decisions, conventions, gotchas) that future sessions retrieve. The
`chiron-memory` skill defines the format.

- **Before working**: search the project memory — it may already have the
  answer. Use the memory MCP tools when available (`memory_search`,
  `memory_canonical`), else `chiron-memory search "<topic>"`. Always do
  this, even when the task seems obvious.
- **When you learn something** (a decision with its why, a gotcha, a
  convention): record it in its type's file under `chiron-memory/` right then,
  in the What · Why · Where · Learned format. Don't leave it for the end.
- **Before finishing**: if you touched behavior/architecture and recorded
  nothing, record what you learned. Validate with `chiron-memory check`
  when that CLI is installed.
- Never use `chiron-memory/` as a journal or changelog — durable, reusable
  knowledge only.
<!-- chiron-memory:end -->
