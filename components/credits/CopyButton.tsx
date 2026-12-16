"use client";

import { useEffect, useState, type ReactNode } from "react";
import { copyText } from "./copyText";

type CopyState = "idle" | "copied" | "failed";

const VARIANT = {
  big: "h-12 w-full rounded-xl px-5 text-[15px]",
  small: "h-9 rounded-lg px-3 text-sm",
} as const;

/**
 * A button that copies text and says "Copied ✓" for a moment. `text` is read on click, so the copy
 * always matches the verdicts of that instant.
 */
export function CopyButton({
  text,
  children,
  label,
  variant = "big",
  tone = "plain",
  className = "",
}: {
  text: () => string;
  children: ReactNode;
  /** Accessible name when the visible content isn't enough (e.g. "Copy Work Order for chapter 4"). */
  label?: string;
  variant?: keyof typeof VARIANT;
  tone?: "plain" | "chiron";
  className?: string;
}) {
  const [state, setState] = useState<CopyState>("idle");

  useEffect(() => {
    if (state === "idle") return;
    const t = window.setTimeout(() => setState("idle"), 2200);
    return () => window.clearTimeout(t);
  }, [state]);

  const onClick = async () => {
    setState((await copyText(text())) ? "copied" : "failed");
  };

  const look =
    state === "copied"
      ? "border-ok/60 bg-ok/15 text-ok"
      : state === "failed"
        ? "border-warn/60 bg-warn/10 text-warn"
        : tone === "chiron"
          ? "border-info/40 bg-info/10 text-chalk hover:border-info/70 hover:bg-info/20"
          : "border-line bg-raised text-chalk hover:border-chalk/30 hover:bg-[#222839]";

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-label={state === "idle" ? label : undefined}
        data-copy-state={state}
        className={`inline-flex shrink-0 items-center justify-center gap-2 border font-bold transition focus-visible:ring-2 focus-visible:ring-chalk/60 focus-visible:outline-none ${VARIANT[variant]} ${look} ${className}`}
      >
        {state === "copied" ? "Copied ✓" : state === "failed" ? "Couldn't copy" : children}
      </button>
      <span role="status" className="sr-only">
        {state === "copied" ? "Copied to the clipboard" : state === "failed" ? "Couldn't copy to the clipboard" : ""}
      </span>
    </>
  );
}
