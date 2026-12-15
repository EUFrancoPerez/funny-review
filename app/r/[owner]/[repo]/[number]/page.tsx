import type { Metadata } from "next";
import demo from "@/fixtures/replay-demo.json";
import { ErrorCard } from "@/components/player/ErrorCard";
import { Player } from "@/components/player/Player";
import { parsePrUrl } from "@/lib/github/parsePrUrl";
import { ReplaySchema } from "@/lib/replay/schema";

type Params = Promise<{ owner: string; repo: string; number: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { owner, repo, number } = await params;
  return { title: `${decode(owner)}/${decode(repo)}#${decode(number)} · Funny Review` };
}

export default async function PlayerPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ owner, repo, number }, query] = await Promise.all([params, searchParams]);

  // Dev/demo aid: `?fixture=demo` plays the hand-written replay without calling the planner.
  if (query.fixture === "demo") {
    const replay = ReplaySchema.parse(demo);
    return <Player prRef={{ owner: replay.pr.owner, repo: replay.pr.repo, number: replay.pr.number }} initialReplay={replay} />;
  }

  // Same rules as the home input, so a hand-typed /r/ URL can't send junk to the API.
  const parsed = parsePrUrl(`https://github.com/${decode(owner)}/${decode(repo)}/pull/${decode(number)}`);
  if (!parsed.ok) {
    return (
      <ErrorCard
        code="invalid_url"
        message="This address doesn't point at a pull request. Paste the PR link on the home page instead."
      />
    );
  }

  return <Player prRef={parsed.ref} />;
}
