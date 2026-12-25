'use client'

import { useLayoutEffect, useRef } from 'react'
import { EASE, MOTION, prefersReducedMotion } from '@/lib/motion'

/**
 * When the member picks another item in a selector (a festival day), the area that shows it eases in from slightly faint to
 * full (opacity only, the fast token). Nothing is remounted, so focus, scroll position and anything typed stay where they are,
 * and the new content is shown from the first frame. It never plays on the first render or with reduced motion. Returns the
 * ref to put on the area.
 */
export function useArriveOnChange<T extends HTMLElement>(key: string | null) {
  const target = useRef<T>(null)
  const previous = useRef(key)
  useLayoutEffect(() => {
    if (previous.current === key) return
    previous.current = key
    const element = target.current
    if (!element || key === null || prefersReducedMotion() || typeof element.animate !== 'function') return
    element.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: MOTION.fast, easing: EASE.standard })
  }, [key])
  return target
}
