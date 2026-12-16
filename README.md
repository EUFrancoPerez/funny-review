# Funny Review

**Don't read the PR. Replay it.**

Funny Review replays any GitHub pull request as a short, visual, guided story: chapters in build order on a live map of the code, with narration, "plot twist" risk flags, and corrections at the chapter level instead of the line level. Verdicts post as a GitHub review or become a Chiron Work Order for a builder agent.

Built for the Taller Chiron Challenge (Dec 2026). Spec: [docs/SPEC.md](docs/SPEC.md).

## Run locally

Needs Node 22.9 or newer and npm.

```bash
npm install
cp .env.example .env.local   # optional, see below
npm run dev                  # http://localhost:3000
```

- `GITHUB_TOKEN`: a token that can read public repos. If it's empty and you aren't in production, the server uses `gh auth token` from the GitHub CLI. Without either, GitHub allows 60 unauthenticated requests an hour. The token stays on the server.
- `ANTHROPIC_API_KEY`: needed from WO2 on (the chapter planner). Server-side only.
- `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or Vercel's `KV_REST_API_URL` + `KV_REST_API_TOKEN`): optional. The replay cache, the daily counter and the planning lock (one Claude call per head SHA across server instances) use Upstash Redis when set, memory per instance otherwise.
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
