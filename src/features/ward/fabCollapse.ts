/**
 * The ward list's floating "Add patient" button shrinks to a round ＋ while
 * the list scrolls down, so it stops covering the card underneath, and grows
 * back when the user scrolls up or reaches the top (interface review,
 * 11 Dec 2026).
 */

/** Near the top of the page the full button always shows. */
export const FAB_EXPANDED_ABOVE_PX = 80;
/** Ignore jitter smaller than this. */
const MIN_STEP_PX = 6;

export function nextFabCollapsed(prevY: number, y: number, wasCollapsed: boolean): boolean {
  if (y < FAB_EXPANDED_ABOVE_PX) return false;
  if (y - prevY >= MIN_STEP_PX) return true;   // scrolling down
  if (prevY - y >= MIN_STEP_PX) return false;  // scrolling up
  return wasCollapsed;
}
