import type { Metadata } from "next";
import demo from "@/fixtures/replay-demo.json";
import { ErrorCard } from "@/components/player/ErrorCard";
import { Player } from "@/components/player/Player";
import { decodeSegment as decode, refFromSegments } from "@/lib/player/paths";
import { findPreloaded } from "@/lib/replay/preloaded";
import { ReplaySchema } from "@/lib/replay/schema";

type Params = Promise<{ owner: string; repo: string; number: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}): Promise<Metadata> {
  const [{ owner, repo, number }, query] = await Promise.all([params, searchParams]);
  // The fixture plays its own PR whatever the address says, so title the tab after that PR.
  if (query.fixture === "demo") return { title: `${demo.pr.owner}/${demo.pr.repo}#${demo.pr.number} · Funny Review` };
  const title = `${decode(owner)}/${decode(repo)}#${decode(number)} · Funny Review`;
  // An address that isn't a PR still answers 200 (with the error card), so keep it out of search.
  if (!refFromSegments(owner, repo, number)) return { title, robots: { index: false } };
  return { title };
}

export default async function PlayerPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ owner, repo, number }, query] = await Promise.all([params, searchParams]);

  // Dev/demo aid: `?fixture=demo` plays the hand-written replay without calling the planner.
  if (query.fixture === "demo") {
    const replay = ReplaySchema.parse(demo);
    return <Player prRef={{ owner: replay.pr.owner, repo: replay.pr.repo, number: replay.pr.number }} initialReplay={replay} />;
  }

  // Same rules as the home input, so a hand-typed /r/ URL can't send junk to the API.
  const ref = refFromSegments(owner, repo, number);
  if (!ref) {
    return (
      <ErrorCard
        code="invalid_url"
        message="This address doesn't point at a pull request. Paste the PR link on the home page instead."
      />
    );
  }

  // A preloaded example plays right away: no /api/replays request, no GitHub or Claude call.
  const preloaded = findPreloaded(ref);
  if (preloaded) {
    const { owner, repo, number } = preloaded.pr;
    return <Player prRef={{ owner, repo, number }} initialReplay={preloaded} />;
  }

  return <Player prRef={ref} />;
}
