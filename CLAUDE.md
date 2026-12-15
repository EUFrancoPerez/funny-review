# Funny Review — notes for agents

Read `docs/SPEC.md` first. It is the source of truth for scope, and each Work Order maps to a row in its table.

## Environment

- Local Node is **22.9**. Keep these pins: `tailwindcss@4.1` / `@tailwindcss/postcss@4.1`, `vitest@3`. Newer majors need Node ≥ 22.12.
- Claude: `@anthropic-ai/sdk`, model `claude-opus-5-5`. Use structured outputs via `client.messages.parse` + `zodOutputFormat` (`@anthropic-ai/sdk/helpers/zod`) and guard `parsed_output === null` and `stop_reason === "refusal"`. Thinking is always on for this model. Tune with `output_config.effort`, never `budget_tokens` or `temperature` (both return 400).
- Credentials come from the environment: `ANTHROPIC_API_KEY` and `GITHUB_TOKEN` (fallback `gh auth token` locally). Never commit secrets. `.env.local` is git-ignored.

## Commands

- `npm run dev`, `npm run build`, `npm test` (vitest), `npm run typecheck`, `npm run lint`.
- Before you hand off a Work Order, all four of `typecheck`, `lint`, `test` and `build` must pass.

## Rules

- The diff text shown to users always comes from GitHub data, never from model output.
- Every non-filler hunk must end up in exactly one chapter (validator in code).
- Don't send filler file bodies (lockfiles, snapshots, generated, minified, vendored) to the model.
- Keep the UI dark, bold, and playful ("Plot twist", "Credits"), but keep the copy short.
