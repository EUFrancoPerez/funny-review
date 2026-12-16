"use client";

import { useMemo } from "react";
import { chapterNumber } from "@/lib/player/format";
import type { Verdicts } from "@/lib/player/verdicts";
import type { Replay } from "@/lib/replay/schema";
import { allWorkOrdersText, chironWorkOrders } from "@/lib/review/workOrders";
import { CopyButton } from "./CopyButton";

/**
 * "Copy Chiron Work Order": one ready-to-paste Work Order per rejected chapter, with the first one
 * shown in full so the reader sees what gets pasted. With several, one copy button each plus
 * "Copy all". With none, there is nothing to create, so no button.
 */
export function WorkOrders({ replay, verdicts }: { replay: Replay; verdicts: Verdicts }) {
  const workOrders = useMemo(() => chironWorkOrders(replay, verdicts), [replay, verdicts]);
  const many = workOrders.length > 1;

  return (
    <section aria-labelledby="work-orders-title" data-testid="work-orders" className="rounded-2xl border border-line bg-panel/80 p-4">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-info/15 text-lg">
          🏹
        </span>
        <h3 id="work-orders-title" className="text-base font-black">
          Chiron Work {many ? "Orders" : "Order"}
        </h3>
        {workOrders.length > 0 ? (
          <span className="ml-auto rounded-full border border-info/40 bg-info/10 px-2.5 py-0.5 font-mono text-[11px] font-bold text-info">
            {workOrders.length} to fix
          </span>
        ) : null}
      </div>

      {workOrders.length === 0 ? (
        <p data-testid="no-work-orders" className="mt-3 text-[13px] text-dim">
          Nothing rejected, nothing to fix. <span aria-hidden>🎉</span>
        </p>
      ) : (
        <>
          <p className="mt-2 text-[13px] leading-snug text-dim">
            One fix per rejection, for Chiron&apos;s Plan chat.
          </p>
          <ul className="mt-3 space-y-2">
            {workOrders.map((wo) => (
              <li
                key={wo.chapterId}
                data-testid="work-order"
                className="flex items-center gap-3 rounded-xl border border-line bg-ink/60 py-2 pr-2 pl-3"
              >
                <span className="font-mono text-xs font-bold text-replay">{chapterNumber(wo.order)}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={wo.title}>
                  {wo.title}
                </span>
                {many ? (
                  <CopyButton text={() => wo.text} variant="small" tone="chiron" label={`Copy Work Order for chapter ${wo.order}`}>
                    Copy
                  </CopyButton>
                ) : null}
              </li>
            ))}
          </ul>
          {/* The button first, so it stays on screen at 1600x900; the full text to read follows. */}
          <CopyButton
            text={() => (many ? allWorkOrdersText(workOrders) : workOrders[0]!.text)}
            tone="chiron"
            className="mt-3"
          >
            <span aria-hidden>🏹</span>
            {many ? `Copy all ${workOrders.length} Work Orders` : "Copy Chiron Work Order"}
          </CopyButton>
          {/* Below lg a long URL or path may break anywhere, so the preview never scrolls sideways. */}
          <pre
            data-testid="work-order-preview"
            tabIndex={0}
            aria-label={`Work Order for chapter ${workOrders[0]!.order}`}
            className="mt-3 max-h-48 overflow-auto rounded-xl border border-line bg-ink/80 px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-chalk/80 max-lg:[overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-info/60 focus-visible:outline-none"
          >
            {workOrders[0]!.text}
          </pre>
        </>
      )}
    </section>
  );
}
