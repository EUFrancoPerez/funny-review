import { useSyncExternalStore } from "react";

/** Tailwind's `lg` breakpoint (64rem): from here up the player is three columns. */
export const WIDE_LAYOUT_QUERY = "(min-width: 64rem)";

function wideQuery(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(WIDE_LAYOUT_QUERY)
    : null;
}

function subscribe(onChange: () => void): () => void {
  const query = wideQuery();
  if (!query) return () => {};
  if (typeof query.addEventListener === "function") {
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }
  // Safari before 14.
  query.addListener?.(onChange);
  return () => query.removeListener?.(onChange);
}

/** No matchMedia (jsdom, very old browsers): treat the screen as wide. */
const getSnapshot = () => wideQuery()?.matches ?? true;
/** The server can't know the width: render the desktop layout, which hydration then corrects. */
const getServerSnapshot = () => true;

/**
 * True from `lg` up. For the few places where CSS alone can't rearrange the player (the map moves
 * into the chapter card on small screens); everything else uses Tailwind breakpoints.
 */
export function useWideLayout(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
