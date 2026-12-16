import type { Chapter, Replay } from "@/lib/replay/schema";
import { CodeMap } from "@/components/map/CodeMap";

const DOTS = "bg-panel/40 bg-[radial-gradient(circle,rgb(139_147_167/0.14)_1px,transparent_1px)] bg-size-[18px_18px]";

/**
 * The live code map panel (components/map/CodeMap.tsx). The current chapter's modules glow,
 * earlier chapters' stay dimly lit, later ones wait unlit, and the edges touching this chapter
 * animate. From lg up it fills the right-hand column. Below lg (`inline`) the player puts it in the
 * chapter card, before the diff, so phones see it without scrolling past every hunk. There the map
 * always runs top → bottom in a 440 px panel: the left → right flow is too wide for a 6–8 chapter
 * map at the minimum zoom, even across a 768–1023 px panel, so modules fell off its right edge.
 */
export function MapSlot({
  replay,
  chapters,
  currentIndex,
  inline = false,
}: {
  replay: Replay;
  chapters: Chapter[];
  currentIndex: number;
  inline?: boolean;
}) {
  return (
    <aside
      aria-label="Code map"
      data-testid="map-slot"
      data-inline={inline || undefined}
      className={`flex min-h-0 flex-col ${DOTS} ${
        inline ? "h-[440px] overflow-hidden rounded-2xl border border-line" : "h-[440px] lg:h-auto lg:flex-1"
      }`}
    >
      <CodeMap replay={replay} chapters={chapters} currentIndex={currentIndex} flow={inline ? "down" : undefined} />
    </aside>
  );
}
