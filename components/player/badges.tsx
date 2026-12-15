import type { Chapter, FileStatus, RiskLevel } from "@/lib/replay/schema";
import { chapterIcon, RISK_LABEL } from "@/lib/player/format";
import type { Verdict } from "@/lib/player/verdicts";

const RISK_STYLE: Record<RiskLevel, string> = {
  none: "border-line text-dim",
  low: "border-ok/30 bg-ok/10 text-ok",
  medium: "border-warn/40 bg-warn/10 text-warn",
  high: "border-replay bg-replay text-white shadow-[0_0_16px_rgb(255_77_109/0.55)] motion-safe:animate-glow",
};

export function RiskBadge({ level, size = "sm" }: { level: RiskLevel; size?: "sm" | "md" }) {
  return (
    <span
      data-testid="risk-badge"
      data-risk={level}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-bold tracking-wide uppercase ${
        size === "md" ? "px-3 py-1 text-xs" : "px-2 py-0.5 text-[10px]"
      } ${RISK_STYLE[level]}`}
    >
      {level === "high" ? <span aria-hidden>⚠</span> : null}
      {RISK_LABEL[level]}
    </span>
  );
}

export function IntentIcon({ chapter, className = "" }: { chapter: Pick<Chapter, "intent" | "unsorted">; className?: string }) {
  const meta = chapterIcon(chapter);
  return (
    <span role="img" aria-label={meta.label} title={meta.label} className={`inline-block leading-none ${className}`}>
      {meta.emoji}
    </span>
  );
}

export function VerdictMark({ verdict, className = "" }: { verdict: Verdict | undefined; className?: string }) {
  if (!verdict) {
    return <span aria-label="No verdict yet" className={`inline-block size-4 rounded-full border-2 border-line ${className}`} />;
  }
  return verdict.status === "approved" ? (
    <span role="img" aria-label="Approved" className={className}>
      ✅
    </span>
  ) : (
    <span role="img" aria-label="Rejected" className={className}>
      ❌
    </span>
  );
}

const STATUS_STYLE: Partial<Record<FileStatus, string>> = {
  added: "text-ok border-ok/30",
  removed: "text-replay border-replay/40",
  modified: "text-warn border-warn/30",
  renamed: "text-info border-info/30",
  copied: "text-info border-info/30",
};

export function FileStatusBadge({ status }: { status: FileStatus }) {
  return (
    <span
      className={`shrink-0 rounded border px-1.5 py-px font-mono text-[10px] tracking-wider uppercase ${
        STATUS_STYLE[status] ?? "border-line text-dim"
      }`}
    >
      {status}
    </span>
  );
}

/** `+343 −13` in green and red. */
export function LineDelta({ additions, deletions, className = "" }: { additions: number; deletions: number; className?: string }) {
  return (
    <span className={`inline-flex gap-1.5 font-mono tabular-nums ${className}`}>
      <span className="text-ok">+{additions.toLocaleString("en-US")}</span>
      <span className="text-replay">−{deletions.toLocaleString("en-US")}</span>
    </span>
  );
}
