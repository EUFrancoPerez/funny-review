import { parsePrUrl, type PrRef } from "@/lib/github/parsePrUrl";

/**
 * Home's "See an example" link: the demo PR's preloaded replay (data/preloaded/), which plays with
 * no API call. A test pins it to `playerPath(DEMO_EXAMPLE)`. (Any /r/ URL with `?fixture=demo` still
 * plays the hand-written fixtures/replay-demo.json.)
 */
export const EXAMPLE_REPLAY_PATH = "/r/EUFrancoPerez/funny-review-demo/1";

/** `decodeURIComponent`, or the raw segment when it isn't valid percent-encoding. */
export function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * The PR an `/r/{owner}/{repo}/{number}` address names, under the same rules as the home input,
 * or null. The parsed ref must equal the decoded segments, so an encoded `/`, `\`, `?` or `#`
 * can't smuggle in a different PR (`/r/x%2Fy%2Fpull%2F5/files/1` would otherwise play x/y#5).
 */
export function refFromSegments(owner: string, repo: string, number: string): PrRef | null {
  const [o, r, n] = [decodeSegment(owner), decodeSegment(repo), decodeSegment(number)];
  const parsed = parsePrUrl(`https://github.com/${o}/${r}/pull/${n}`);
  if (!parsed.ok) return null;
  const { ref } = parsed;
  return ref.owner === o && ref.repo === r && ref.number === Number(n) ? ref : null;
}
