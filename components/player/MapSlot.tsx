import type { Chapter, Replay } from "@/lib/replay/schema";
import { INTENT_META } from "@/lib/player/format";

/**
 * Right-hand map panel. For now it lists modules as chips: the current chapter's modules lit,
 * the wires between them and the rest of the PR, modules from earlier chapters dimly lit, the
 * rest waiting. WO4 replaces the body with the React Flow map; keep the props (`replay`,
 * `chapters`, `currentIndex`) so the swap stays local to this file.
 */
export function MapSlot({ replay, chapters, currentIndex }: { replay: Replay; chapters: Chapter[]; currentIndex: number }) {
  const chapter = chapters[currentIndex];
  const current = new Set(chapter?.modules ?? []);
  const seen = new Set(chapters.slice(0, currentIndex).flatMap((c) => c.modules));
  const byId = new Map(replay.modules.map((m) => [m.id, m]));
  const lit = [...current].map((id) => byId.get(id)).filter((m) => m !== undefined);
  const rest = replay.modules.filter((m) => !current.has(m.id));
  const wires = replay.edges.filter(
    (e) => (current.has(e.from) || current.has(e.to)) && byId.has(e.from) && byId.has(e.to),
  );

  return (
    <aside
      aria-label="Code map"
      data-testid="map-slot"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-panel/40 bg-[radial-gradient(circle,rgb(139_147_167/0.14)_1px,transparent_1px)] bg-size-[18px_18px] p-5"
    >
      <p className="text-[11px] font-bold tracking-widest text-dim uppercase">The map</p>
      <p className="mt-1 text-sm text-chalk/80">
        {lit.length > 0 ? "This chapter lights up:" : "This chapter touches no mapped module."}
      </p>
      <ul className="mt-3 flex flex-wrap gap-2" data-testid="map-current">
        {lit.map((m) => (
          <li
            key={m.id}
            className="inline-flex items-center gap-1.5 rounded-full border border-replay/60 bg-replay/15 px-3 py-1.5 text-sm font-semibold text-white shadow-[0_0_16px_rgb(255_77_109/0.35)]"
          >
            <span aria-hidden>{INTENT_META[m.kind].emoji}</span>
            {m.label}
          </li>
        ))}
      </ul>

      {wires.length > 0 ? (
        <>
          <p className="mt-6 text-[11px] font-bold tracking-widest text-dim uppercase">Wires</p>
          <ul className="mt-2 space-y-1.5 font-mono text-xs">
            {wires.map((e) => (
              <li key={`${e.from}->${e.to}`} className="flex items-center gap-2">
                <span className={current.has(e.from) ? "text-chalk" : "text-dim"}>{byId.get(e.from)!.label}</span>
                <span aria-label="calls" className="text-replay">
                  →
                </span>
                <span className={current.has(e.to) ? "text-chalk" : "text-dim"}>{byId.get(e.to)!.label}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {rest.length > 0 ? (
        <>
          <p className="mt-6 text-[11px] font-bold tracking-widest text-dim uppercase">Rest of the PR</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {rest.map((m) => (
              <li
                key={m.id}
                title={seen.has(m.id) ? "Seen in an earlier chapter" : "Coming up"}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
                  seen.has(m.id) ? "border-line bg-raised text-chalk/75" : "border-dashed border-line text-dim"
                }`}
              >
                <span aria-hidden className={seen.has(m.id) ? "" : "opacity-50 grayscale"}>
                  {INTENT_META[m.kind].emoji}
                </span>
                {m.label}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </aside>
  );
}
