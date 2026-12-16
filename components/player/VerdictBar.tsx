"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Verdict } from "@/lib/player/verdicts";

export const REASON_MAX_LENGTH = 200;

/**
 * Approve / Reject for one chapter. Rejecting opens a one-line reason field; the confirm button
 * stays disabled until the trimmed reason is non-empty. Mount it with `key={chapter.id}` so a
 * half-typed reason doesn't follow the reader to the next chapter. Closing the field puts focus
 * back on the Reject button, and Undo (which unmounts itself) hands focus to Approve, so keyboard
 * and screen reader users don't land on <body>. `onEditingChange` reports
 * when the field opens and closes (or unmounts while open), so Play can pause meanwhile; pass a
 * stable function. Below sm the player gives it a row of its own, so the controls stretch to fill it.
 */
export function VerdictBar({
  verdict,
  onApprove,
  onReject,
  onClear,
  onEditingChange,
}: {
  verdict: Verdict | undefined;
  onApprove: () => void;
  onReject: (reason: string) => void;
  onClear: () => void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const canConfirm = draft.trim().length > 0;
  const approveRef = useRef<HTMLButtonElement>(null);
  const rejectRef = useRef<HTMLButtonElement>(null);
  const refocusReject = useRef(false);

  useEffect(() => {
    if (!editing || !onEditingChange) return;
    onEditingChange(true);
    return () => onEditingChange(false);
  }, [editing, onEditingChange]);

  useEffect(() => {
    if (editing || !refocusReject.current) return;
    refocusReject.current = false;
    rejectRef.current?.focus();
  }, [editing]);

  const closeForm = () => {
    refocusReject.current = true;
    setEditing(false);
  };

  const startReject = () => {
    setDraft(verdict?.status === "rejected" ? (verdict.reason ?? "") : "");
    setEditing(true);
  };

  // Undo disappears once the verdict is cleared: move focus first, to the first verdict control.
  const undo = () => {
    approveRef.current?.focus({ preventScroll: true });
    onClear();
  };

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    if (!canConfirm) return;
    onReject(draft.trim());
    closeForm();
  };

  if (editing) {
    return (
      <form onSubmit={confirm} className="flex min-w-0 flex-1 items-center gap-2" aria-label="Reject this chapter">
        <label htmlFor="reject-reason" className="sr-only">
          Why reject this chapter? One line.
        </label>
        <input
          id="reject-reason"
          autoFocus
          value={draft}
          maxLength={REASON_MAX_LENGTH}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeForm();
          }}
          placeholder="One line: what's wrong?"
          autoComplete="off"
          className="h-10 min-w-0 flex-1 rounded-xl border border-replay/50 bg-ink px-4 text-sm text-chalk placeholder:text-dim/70 focus:border-replay focus:ring-2 focus:ring-replay/30 focus:outline-none max-sm:text-base"
        />
        <button
          type="submit"
          disabled={!canConfirm}
          className="h-10 shrink-0 rounded-xl bg-replay px-4 text-sm font-bold text-white transition enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 max-sm:px-3"
        >
          {/* "Reject" on phones, so the reason field keeps a usable width. */}
          Reject<span className="max-sm:hidden"> chapter</span>
        </button>
        <button
          type="button"
          onClick={closeForm}
          className="h-10 shrink-0 rounded-xl px-3 text-sm text-dim hover:text-chalk max-sm:px-2.5"
        >
          Cancel
        </button>
      </form>
    );
  }

  const approved = verdict?.status === "approved";
  const rejected = verdict?.status === "rejected";

  return (
    <div className="flex items-center gap-2 max-sm:w-full" role="group" aria-label="Verdict">
      <button
        ref={approveRef}
        type="button"
        onClick={onApprove}
        aria-pressed={approved}
        className={`h-10 rounded-xl border px-5 text-sm font-bold transition max-sm:min-w-0 max-sm:flex-1 max-sm:px-3 max-sm:whitespace-nowrap ${
          approved
            ? "border-ok bg-ok text-ink shadow-[0_0_18px_rgb(61_220_151/0.45)]"
            : "border-ok/40 text-ok hover:bg-ok/10"
        }`}
      >
        {approved ? "✓ Approved" : "✅ Approve"}
      </button>
      <button
        ref={rejectRef}
        type="button"
        onClick={startReject}
        aria-pressed={rejected}
        title={rejected ? "Change the reason" : undefined}
        className={`h-10 rounded-xl border px-5 text-sm font-bold transition max-sm:min-w-0 max-sm:flex-1 max-sm:px-3 max-sm:whitespace-nowrap ${
          rejected
            ? "border-replay bg-replay text-white shadow-[0_0_18px_rgb(255_77_109/0.45)]"
            : "border-replay/40 text-replay hover:bg-replay/10"
        }`}
      >
        {rejected ? "✕ Rejected" : "❌ Reject"}
      </button>
      {verdict ? (
        <button type="button" onClick={undo} className="h-10 rounded-xl px-3 text-sm text-dim hover:text-chalk max-sm:shrink-0">
          Undo
        </button>
      ) : null}
    </div>
  );
}
