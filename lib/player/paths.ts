import { parsePrUrl, type PrRef } from "@/lib/github/parsePrUrl";

/**
 * The demo replay: any /r/ URL with `?fixture=demo` plays fixtures/replay-demo.json without the API.
 * The example link uses the fixture's own PR, so the address, tab title and header all agree
 * (a test pins it to `playerPath(demo.pr)`).
 */
export const EXAMPLE_REPLAY_PATH = "/r/brewly/brewly-web/482?fixture=demo";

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
