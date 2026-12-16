import type { CSSProperties } from "react";
import { ImageResponse } from "next/og";

/*
 * The share card (og:image for every page that doesn't set its own). Rendered at build time with
 * next/og's bundled Noto Sans, so it needs no network: keep the text to plain Latin characters
 * (no emoji, arrows or ▶), because a glyph the bundled font lacks makes next/og fetch a font.
 * The bundled font has one weight; headings get their weight from a same-color text stroke.
 */

export const alt = "Funny Review: Don't read the PR. Replay it.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#0b0d12";
const RAISED = "#1b2030";
const LINE = "#262c3a";
const CHALK = "#e8ecf4";
const DIM = "#8b93a7";
const REPLAY = "#ff4d6d";
const OK = "#3ddc97";
const WARN = "#ffb547";

/** A hint of the player's chapter rail, from the demo PR. Chapter 4 is the plot twist. */
const RAIL: { title: string; risk: "low" | "medium" | "high"; twist?: boolean; done?: boolean }[] = [
  { title: "Config and feature flags", risk: "low", done: true },
  { title: "Subscription tables", risk: "medium", done: true },
  { title: "Plans, pricing, coupons", risk: "low", done: true },
  { title: "Retry payment failures", risk: "high", twist: true },
  { title: "Renewal job and receipts", risk: "high" },
  { title: "Subscription API", risk: "high" },
];

const RISK_COLOR = { low: OK, medium: WARN, high: REPLAY } as const;

function bold(color: string, width = 2): CSSProperties {
  return { color, WebkitTextStroke: `${width}px ${color}` };
}

function PlayMark({ size: s }: { size: number }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: s,
        height: s,
        borderRadius: s * 0.25,
        background: REPLAY,
        boxShadow: `0 0 ${s * 0.6}px rgba(255, 77, 109, 0.55)`,
      }}
    >
      <svg width={s * 0.5} height={s * 0.5} viewBox="0 0 32 32">
        <path d="M9 5.5v21l17-10.5z" fill="#fff" />
      </svg>
    </div>
  );
}

function Rail() {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: 380,
        padding: 20,
        gap: 10,
        borderRadius: 28,
        border: `2px solid ${LINE}`,
        background: "rgba(20, 24, 33, 0.92)",
        boxShadow: "0 30px 80px rgba(0, 0, 0, 0.6)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 6px 6px" }}>
        <div style={{ display: "flex", fontSize: 15, letterSpacing: 4, color: DIM }}>COVERAGE</div>
        <div style={{ display: "flex", fontSize: 20, ...bold(OK, 1) }}>100%</div>
      </div>
      <div style={{ display: "flex", height: 6, borderRadius: 3, background: OK, margin: "0 6px 8px" }} />
      {RAIL.map((chapter, i) => {
        const active = Boolean(chapter.twist);
        return (
          <div
            key={chapter.title}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              padding: "12px 16px",
              borderRadius: 16,
              border: `2px solid ${active ? REPLAY : "transparent"}`,
              background: active ? "rgba(255, 77, 109, 0.16)" : RAISED,
              boxShadow: active ? "0 0 36px rgba(255, 77, 109, 0.45)" : "none",
              opacity: active || chapter.done ? 1 : 0.55,
            }}
          >
            <div style={{ display: "flex", width: 28, flexShrink: 0, fontSize: 18, ...bold(active ? REPLAY : DIM, 1) }}>{`0${i + 1}`}</div>
            <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: 6 }}>
              <div style={{ display: "flex", fontSize: 19, ...bold(active ? "#fff" : CHALK, 0.6) }}>{chapter.title}</div>
              {active ? (
                <div style={{ display: "flex", fontSize: 12, letterSpacing: 2, ...bold(REPLAY, 0.5) }}>
                  PLOT TWIST: CHARGES TWICE
                </div>
              ) : null}
            </div>
            <div
              style={{
                display: "flex",
                flexShrink: 0,
                width: 14,
                height: 14,
                borderRadius: 7,
                background: chapter.done ? OK : RISK_COLOR[chapter.risk],
                boxShadow: active ? `0 0 14px ${REPLAY}` : "none",
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          position: "relative",
          background: INK,
          fontFamily: "Noto Sans",
          color: CHALK,
        }}
      >
        {/* Stage lights and a faint grid, like the home page. */}
        <div
          style={{
            display: "flex",
            position: "absolute",
            inset: 0,
            backgroundImage: `radial-gradient(circle at 30% -10%, rgba(255, 77, 109, 0.32), transparent 55%), radial-gradient(circle at 100% 100%, rgba(61, 220, 151, 0.12), transparent 45%), radial-gradient(circle at 0% 80%, rgba(122, 162, 255, 0.12), transparent 40%)`,
          }}
        />
        <div
          style={{
            display: "flex",
            position: "absolute",
            inset: 0,
            backgroundImage: `linear-gradient(to right, rgba(139, 147, 167, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(139, 147, 167, 0.08) 1px, transparent 1px)`,
            backgroundSize: "56px 56px",
          }}
        />

        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 0 64px 72px", width: 760 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <PlayMark size={60} />
            <div style={{ display: "flex", fontSize: 38, letterSpacing: -1 }}>
              <span style={bold(CHALK, 1.4)}>Funny&nbsp;</span>
              <span style={bold(REPLAY, 1.4)}>Review</span>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", fontSize: 78, lineHeight: 1.04, letterSpacing: -2.5 }}>
            <div style={{ display: "flex", ...bold("#ffffff", 3) }}>Don&apos;t read the PR.</div>
            <div style={{ display: "flex", ...bold(REPLAY, 3) }}>Replay it.</div>
          </div>

          <div style={{ display: "flex", fontSize: 27, color: DIM, lineHeight: 1.4, maxWidth: 600 }}>
            Any GitHub PR as a few chapters in build order, with the plot twists flagged.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", flexGrow: 1, paddingRight: 44 }}>
          <Rail />
        </div>

        <div style={{ display: "flex", position: "absolute", left: 0, right: 0, bottom: 0, height: 8, background: REPLAY }} />
      </div>
    ),
    { ...size },
  );
}
