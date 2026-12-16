# Funny Review: product spec

> **Don't read the PR. Replay it.**

AI writes pull requests faster than people can read them. Funny Review replays any GitHub PR as a short, visual, guided story: about 6 chapters in build order, on a live map of the code. Each chapter says why the step exists, what it touches and where the risk is. The reviewer approves or rejects whole chapters, not lines, and the verdicts become a real GitHub review or a Chiron Work Order for a builder agent.

## Why

- PR review time is up 441% and 31% more PRs merge with no review at all (Faros AI, 2026).
- 7 in 10 engineers don't fully understand the AI code they approve (LeadDev, Nov 2026).
- Each extra file in a PR lowers the odds of getting any review comment by about 8.7% (arXiv 2609.22610). File order matters, and GitHub sorts files alphabetically.

Tools like CodeRabbit, Devin Review and Linear Diffs already *explain* PRs in text. Funny Review *replays* them: a visual build replay with a map, a play button with narration, and corrections made one step at a time.

## Users and the demo moment

A Taller engineer pastes the URL of a 2,000+ line PR written by an AI agent. In under 30 seconds they see "2,431 lines → 6 chapters". They press ▶. The map lights up chapter by chapter while a narrator explains each step. Chapter 4 flashes red: **"Plot twist: the retry charges the card twice."** They reject chapter 4 with one sentence. Funny Review posts a GitHub review and produces a Chiron Work Order that a builder agent can pick up.

## Scope

### Must have

1. **Read the PR**
   - Accept a `https://github.com/{owner}/{repo}/pull/{n}` URL.
   - Fetch the PR metadata and every changed file, with pagination. Split each patch into hunks with stable IDs (`H1`…`Hn`).
   - Classify filler: lockfiles, snapshots, generated, minified and vendored files. Filler goes into its own bucket and never goes to the model as full text.
2. **Plan the chapters (Claude)**
   - One structured-output call groups every non-filler hunk into 4–8 chapters in build order (data → API → logic → UI → tests is typical, but follow the PR).
   - Each chapter has: title, a funny title, `why` (1–2 sentences), narration (2–3 spoken sentences, serious and funny variants), intent kind, hunk IDs, touched modules, and risk (`none | low | medium | high`, with an optional "plot twist" that points at a hunk).
   - The response also includes a module graph (nodes and edges) for the map.
3. **Validate in code, never trust the model**
   - Every non-filler hunk lands in exactly one chapter. Drop unknown IDs and dedupe. Put any leftover hunks in an "Unsorted" chapter.
   - Diff text shown in the UI always comes from GitHub, never from model output.
4. **Cache and cap**
   - The cache key is `owner/repo#n@headSha`, so the same head SHA never calls Claude twice.
   - Size cap: about 6,000 changed lines or 300 files. Above it, show a friendly error.
   - Public-site cap: 20 new replays a day. Use a global counter (Upstash Redis when its env vars are set, otherwise an in-memory counter per instance).
5. **Player** (`/r/{owner}/{repo}/{n}`)
   - Header: PR title, `+adds −dels`, number of files, "N chapters · ~M min".
   - Chapter rail: number, title, intent icon, risk badge, and a coverage meter ("100% of 2,431 lines covered").
   - Map: React Flow module nodes. The current chapter's modules glow, earlier chapters stay dimly lit, and edges animate.
   - Chapter card: why, plot-twist callout, and only that chapter's hunks in a diff viewer.
   - Controls: Prev/Next, keyboard ←/→/space, and **▶ Play**. Play advances through the chapters on its own and reads the narration with the browser's Web Speech API (`speechSynthesis`). It shows captions and has a mute toggle and a 1× / 1.5× speed control.
   - **Serious / Funny** tone toggle for titles and narration.
6. **Verdicts and credits**
   - Approve ✅ or reject ❌ each chapter. A rejection needs a one-line reason.
   - The end screen is "Credits": verdict summary, "Starring" (the most-touched files) and time spent.
   - Actions:
     - **Post review to GitHub.** Only when the server's token can write to that repo. Uses `REQUEST_CHANGES` if any chapter was rejected, otherwise `COMMENT`.
     - **Copy review markdown.**
     - **Create Chiron Work Order.** A ready-to-paste title, description and acceptance criteria per rejected chapter.
7. **Home** (`/`)
   - Hero "Don't read the PR. Replay it.", the PR URL input, and 3 preloaded example replays served from static JSON (no API spend).

### Nice to have (only after the must-haves work end to end)

- **Redo chapter.** Claude rewrites the rejected chapter's files from the rejection reason and pushes to a new branch, only on an allow-listed demo repo. The UI shows v1 next to v2 of that chapter.
- Export the replay as a shareable link with the chapter in the URL hash.

### Out of scope

OAuth login, private repos, GitLab, server-side video rendering, pushing to other people's PRs, and writing back into Chiron through an API.

## Tech

- **Framework:** Next.js 15 (App Router) and TypeScript, deployed on Vercel.
- **Local pins (Node 22.9):** Tailwind CSS **4.1** and Vitest **3**. Don't bump them.
- **Map and validation:** `@xyflow/react` for the map, `zod` for schemas.
- **GitHub:** `@octokit/rest`. Token from `GITHUB_TOKEN` (local fallback: `gh auth token`).
- **Claude:**
  - Use `@anthropic-ai/sdk` with model `claude-opus-5-5`.
  - Call `client.beta.messages.parse({ output_config: { format: betaZodOutputFormat(Schema), effort: "medium" }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })`. SDK 1.21 types `fallbacks` only in the beta namespace; move back to `client.messages.parse` once it is typed there.
  - Guard `parsed_output` (it can be null) and `stop_reason === "refusal"`.
  - Opt into server-side refusal fallbacks (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`) if the installed SDK version types it. Otherwise handle refusal with a friendly error.
  - Never send filler file bodies. Never truncate silently: if the remaining diff is too large, say so in the UI.
- **Speech:** Web Speech API in the browser only. No server TTS.

## Milestones and Work Orders

| Milestone | Work Order | Acceptance criteria |
|---|---|---|
| **M1 Read** | **WO1: Scaffold + PR ingestion** | Next.js app runs. `lib/github` parses PR URLs, fetches the PR and all files (paginated), splits hunks with stable IDs and classifies filler. Unit tests cover URL parsing, hunk splitting and filler rules. |
| **M2 Replay** | **WO2: Chapter planner** | `POST /api/replays` returns a validated replay JSON. Every non-filler hunk is covered exactly once. Results are cached by head SHA, and the size and daily caps work. Validator unit tests use a fixture model output with missing, duplicate and unknown IDs. |
| | **WO3: Player UI** | `/r/{owner}/{repo}/{n}` renders the header, chapter rail, chapter card with diff viewer, verdict buttons and keyboard nav. The home page has the URL input and loading states (planning progress copy). |
| | **WO4: Map + Play mode** | React Flow map lights up per chapter. ▶ Play auto-advances with Web Speech narration and captions. Mute, speed and Serious/Funny toggles work. |
| **M3 Fix** | **WO5: Verdicts → GitHub review + Chiron Work Order** | Credits screen. Post review (REQUEST_CHANGES / COMMENT) when allowed, copy review markdown, copy Chiron Work Order text. |
| | **WO6 (nice): Redo chapter** | Rejected chapter → Claude patch → branch on the allow-listed demo repo → v1/v2 compare view. |
| **M4 Ship** | **WO7: Preloaded replays + deploy** | 3 replays preloaded as static JSON, Vercel config, README with screenshots, OG image. |
