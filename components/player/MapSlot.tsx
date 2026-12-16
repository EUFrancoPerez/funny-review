import type { Chapter, Replay } from "@/lib/replay/schema";
import { CodeMap } from "@/components/map/CodeMap";

/**
 * Right-hand map panel: the live code map (components/map/CodeMap.tsx). The current chapter's
 * modules glow, earlier chapters' stay dimly lit, later ones wait unlit, and the edges touching
 * this chapter animate. Below lg the panel stacks under the card, so it gets a fixed height there.
 */
export function MapSlot({ replay, chapters, currentIndex }: { replay: Replay; chapters: Chapter[]; currentIndex: number }) {
  return (
    <aside
      aria-label="Code map"
      data-testid="map-slot"
      className="flex h-[440px] min-h-0 flex-col bg-panel/40 bg-[radial-gradient(circle,rgb(139_147_167/0.14)_1px,transparent_1px)] bg-size-[18px_18px] lg:h-auto lg:flex-1"
    >
      <CodeMap replay={replay} chapters={chapters} currentIndex={currentIndex} />
    </aside>
  );
}
