import { useLayoutEffect, type RefObject } from 'react'

/** 0 is the slide's own look, 1 the tightest: story.css spreads the spacing, type and icon between the two. */
const STEPS = Array.from({ length: 11 }, (_, step) => step / 10)

/** The height the slide's parts need, whatever room they have. Layout sizes only: the entrance animation does not move them. */
function neededHeight(slide: HTMLElement): number {
  const first = slide.firstElementChild as HTMLElement
  const last = slide.lastElementChild as HTMLElement
  const { paddingTop, paddingBottom } = getComputedStyle(slide)
  return last.offsetTop + last.offsetHeight - first.offsetTop + parseFloat(paddingTop) + parseFloat(paddingBottom)
}

/**
 * Tightens the slide only as far as its stage needs to show it whole: first its spacing and type, then the compact arrangement
 * (story.css, `data-compact`), again as large as fits. If even that is too tall, the stage scrolls as before.
 */
export function fitSlide(slide: HTMLElement): void {
  const room = slide.parentElement?.clientHeight
  if (!room) return
  for (const compact of [false, true]) {
    slide.toggleAttribute('data-compact', compact)
    for (const tight of STEPS) {
      slide.style.setProperty('--story-tight', String(tight))
      // One pixel for the rounding of the layout sizes.
      if (neededHeight(slide) + 1 <= room) return
    }
  }
}

/** Fits the slide before it is painted, and again when its stage changes size or the fonts arrive. */
export function useFitSlide(slide: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = slide.current
    if (!element?.parentElement) return
    const fit = () => fitSlide(element)
    fit()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(element.parentElement)
    document.fonts?.ready.then(fit)
    return () => observer?.disconnect()
  }, [slide])
}
