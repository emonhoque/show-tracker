'use client'

import { useLayoutEffect, useRef } from 'react'
import { EASE, MOTION, prefersReducedMotion } from '@/lib/motion'
import { navigationStart } from '@/lib/navigation-history'
import { pageMotion, type ActiveTab } from '@/lib/page-motion'

/** A tab travels a little further and longer than a page: it follows the indicator gliding along the bar. */
const TRAVEL = {
  tab: { distance: 28, duration: MOTION.slow },
  page: { distance: 24, duration: MOTION.base },
} as const

/**
 * Glide the page in when it replaces another (phones and tablets, below the bottom bar's breakpoint). Which way, and whether at all,
 * is lib/page-motion.ts.
 *
 * A Web Animation on the page's own <main>, started the moment the new page is there: nothing waits for it, nothing is remounted
 * and no state is lost, the page can be used while it moves, and another tap simply ends it. The bars and the messages stand
 * outside <main> and never move. Not on the first page, and never with reduced motion. Returns the ref for the wrapper around the page.
 */
export function usePageMotion<T extends HTMLElement>(pathname: string, tab: ActiveTab | null) {
  const target = useRef<T>(null)
  const previous = useRef({ pathname, tab })
  const playing = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { pathname, tab }
    if (before.pathname === pathname) return
    playing.current?.cancel()
    const page = target.current?.querySelector<HTMLElement>('main')
    const frame = target.current?.parentElement
    if (!page || !frame || typeof page.animate !== 'function') return
    if (!window.matchMedia('(max-width: 1023.98px)').matches || prefersReducedMotion()) return
    const motion = pageMotion({
      start: navigationStart(), from: before.pathname, to: pathname, fromTab: before.tab, toTab: tab,
      sidebar: window.matchMedia('(min-width: 760px)').matches,
    })
    if (!motion) return
    const { distance, duration } = TRAVEL[motion.kind]
    // The page starts off to one side, so it must not grow a horizontal scrollbar while it travels: the frame clips the overflow
    // (clip, unlike hidden, makes no scroll container, so sticky headers keep working).
    frame.style.overflowX = 'clip'
    const animation = page.animate(
      [
        { transform: `translateX(${motion.direction * distance}px)`, opacity: 0 },
        { transform: 'translateX(0)', opacity: 1 },
      ],
      { duration, easing: EASE.emphasized },
    )
    const settle = () => {
      if (playing.current !== animation) return
      playing.current = null
      frame.style.overflowX = ''
    }
    animation.onfinish = settle
    animation.oncancel = settle
    playing.current = animation
  }, [pathname, tab])

  useLayoutEffect(() => () => playing.current?.cancel(), [])
  return target
}
