/*
 * How long the open page waits before it asks for new notifications again.
 *
 * A member who is using the page keeps the one-minute rhythm. A visible page nobody has touched for a while backs off, because
 * nothing is waiting for an answer: push delivery is separate and unaffected, and returning to the page (focus or visibility)
 * always checks at once. Nothing here runs while the page is hidden.
 */
export const ACTIVE_POLL_MS = 60_000
export const IDLE_POLL_MS = 120_000
export const QUIET_POLL_MS = 180_000
/** How recently the member must have used the page to count as present. */
export const PRESENT_WINDOW_MS = 2 * 60_000
/** Empty checks in a row, while idle, before the longest interval applies. */
export const QUIET_AFTER_EMPTY_CHECKS = 5
/** A focus and a visibility event usually arrive together: the second one within this gap asks for nothing. */
export const WAKE_GAP_MS = 5_000

export function nextPollDelay(sinceInputMs: number, emptyChecksInARow: number): number {
  if (sinceInputMs <= PRESENT_WINDOW_MS) return ACTIVE_POLL_MS
  return emptyChecksInARow >= QUIET_AFTER_EMPTY_CHECKS ? QUIET_POLL_MS : IDLE_POLL_MS
}
