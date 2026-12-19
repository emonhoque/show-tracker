// When the Back to Top control shows (FT-0327). Pure, so the thresholds are tested without a browser.

/** How far down the page must be scrolled, at least, before the control appears (px). */
export const BACK_TO_TOP_MIN_SCROLL = 400
/** A page must be at least this many viewport heights tall to count as a page that needs the control. */
export const BACK_TO_TOP_MIN_PAGES = 1.75

/**
 * Hidden at the top and on a page that barely scrolls; shown once the member is well down a page long enough that getting back
 * is a chore. The scroll threshold is the larger of a fixed distance and half a screen, so a tall tablet and a short phone agree.
 */
export function shouldShowBackToTop({ scrollY, viewportHeight, pageHeight }: { scrollY: number; viewportHeight: number; pageHeight: number }): boolean {
  if (viewportHeight <= 0 || pageHeight < viewportHeight * BACK_TO_TOP_MIN_PAGES) return false
  return scrollY >= Math.max(BACK_TO_TOP_MIN_SCROLL, viewportHeight / 2)
}
