/**
 * The preloaded example replays, as the browser needs to know them: which PRs they are and how to
 * pitch them. No replay data here: the replays themselves (data/preloaded/*.json, ~450 KB) stay on
 * the server, in lib/replay/preloaded.ts. Client components (the demo-mode error card) can import
 * this file without pulling them into a bundle.
 *
 * Keep it in step with lib/replay/preloaded.ts; lib/replay/preloaded.test.ts checks that every
 * example has its file and that titles match.
 */
export interface Example {
  owner: string;
  repo: string;
  number: number;
  /** The PR's title, exactly as in its replay. */
  title: string;
  /** One or two words above the card title. */
  kicker: string;
}

export const EXAMPLES: readonly Example[] = [
  {
    owner: "EUFrancoPerez",
    repo: "funny-review-demo",
    number: 1,
    title: "feat: coffee subscriptions with auto-renew, payment retries and receipts",
    kicker: "The demo",
  },
  {
    owner: "EUFrancoPerez",
    repo: "funny-review",
    number: 2,
    title: "WO2: plan a PR into validated chapters with Claude",
    kicker: "Dogfooding",
  },
  {
    owner: "vitejs",
    repo: "vite",
    number: 22883,
    title: "feat(bundled-dev): client-side HMR",
    kicker: "Open source",
  },
];

/** The spec's demo moment: the coffee subscriptions PR with the double-charge plot twist. */
export const DEMO_EXAMPLE = EXAMPLES[0]!;

/** Funny Review's own repo, for "run it locally" links. */
export const SOURCE_REPO_URL = "https://github.com/EUFrancoPerez/funny-review";

/** Lookup key: owner and repo ignore case (GitHub does), the number doesn't. */
export function preloadedKey(ref: { owner: string; repo: string; number: number }): string {
  return `${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()}#${ref.number}`;
}

/** `data/preloaded/<owner>-<repo>-<n>.json`, lowercase. What `npm run preload` writes. */
export function preloadedFileName(ref: { owner: string; repo: string; number: number }): string {
  return `${ref.owner}-${ref.repo}-${ref.number}.json`.toLowerCase();
}
