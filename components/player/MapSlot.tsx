import type { Chapter, Replay } from "@/lib/replay/schema";
import { CodeMap } from "@/components/map/CodeMap";

const DOTS = "bg-panel/40 bg-[radial-gradient(circle,rgb(139_147_167/0.14)_1px,transparent_1px)] bg-size-[18px_18px]";

/**
 * The live code map panel (components/map/CodeMap.tsx). The current chapter's modules glow,
 * earlier chapters' stay dimly lit, later ones wait unlit, and the edges touching this chapter
 * animate. From lg up it fills the right-hand column. Below lg (`inline`) the player puts it in the
 * chapter card, before the diff, so phones see it without scrolling past every hunk. Phones get a
 * panel tall enough for the top → bottom flow to fit whole; from sm the panel is wide, the map runs
 * left → right and only needs a short band.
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
        inline ? "h-[440px] overflow-hidden rounded-2xl border border-line sm:h-80" : "h-[440px] lg:h-auto lg:flex-1"
      }`}
    >
      <CodeMap replay={replay} chapters={chapters} currentIndex={currentIndex} />
    </aside>
  );
}
