/*
 * The rules of a notification row's swipe (V2.2 WS-B, FT-0344), kept apart from the component so they can be tested without a
 * screen. A swipe never competes with scrolling: the gesture is decided from the first few pixels of movement, vertical wins
 * unless the finger is clearly travelling sideways, and once it is a scroll the row ignores the rest of the touch. A swipe commits
 * only when it passes `COMMIT_FRACTION` of the row's width; a shorter one springs back and does nothing.
 */

/** Pixels a touch may move before the row decides what the gesture is. */
export const SLOP = 10
/** How much more sideways than vertical a movement must be to count as a swipe (1.5 means a clear horizontal intent). */
export const LOCK_RATIO = 1.5
/** The share of the row's width a swipe must pass to commit (owner decision B-2). */
export const COMMIT_FRACTION = 0.4
/** Touches that start this close to the screen's left edge belong to the system's own back gesture. */
export const EDGE_GUARD = 24

export type SwipeAxis = 'pending' | 'horizontal' | 'vertical'
export type SwipeDirection = 'left' | 'right'

/** What a touch that has moved `dx`, `dy` from where it started is doing. */
export function classify(dx: number, dy: number): SwipeAxis {
  const x = Math.abs(dx)
  const y = Math.abs(dy)
  if (x < SLOP && y < SLOP) return 'pending'
  if (x >= SLOP && x > y * LOCK_RATIO) return 'horizontal'
  // Past the slop in any other way (mostly vertical, or a diagonal): the member is scrolling, and scrolling always wins.
  return 'vertical'
}

/** How far the row follows the finger: freely to the commit point, then with growing resistance, never beyond the row. */
export function followOffset(dx: number, width: number): number {
  if (width <= 0) return 0
  const limit = width * COMMIT_FRACTION
  const x = Math.abs(dx)
  const shown = x <= limit ? x : limit + (x - limit) * 0.35
  return Math.sign(dx) * Math.min(shown, width * 0.9)
}

/** Whether releasing at `dx` commits, and in which direction; null springs the row back. */
export function resolveRelease(dx: number, width: number): SwipeDirection | null {
  if (width <= 0 || Math.abs(dx) < width * COMMIT_FRACTION) return null
  return dx < 0 ? 'left' : 'right'
}

/** Share (0 to 1) of the way to committing, for the reveal behind the row. */
export function progress(dx: number, width: number): number {
  return width <= 0 ? 0 : Math.min(1, Math.abs(dx) / (width * COMMIT_FRACTION))
}
