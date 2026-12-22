'use client'

import { useLayoutEffect, useRef } from 'react'
import { EASE, MOTION, prefersReducedMotion } from '@/lib/motion'

/** The tab the member is on: a stable identity (its link, or "companion") and its place in the bar, left to right. */
export type ActiveTab = { key: string; index: number }

const SLIDE_DISTANCE_PX = 28
const SLIDE_DURATION_MS = MOTION.slow
const SLIDE_EASING = EASE.emphasized

/**
 * Glide the page content sideways when the member switches tabs in the bottom bar (phones only).
 *
 * The content enters from the side the new tab sits on: Home to Profile slides in from the right, Profile to Home from the
 * left. It is a Web Animation on the content wrapper, played the moment the new route commits, so nothing is remounted and
 * no state is lost. It plays only when the tab itself changes (a move inside a tab, such as /shows to /shows/x, does not), not
 * on the first render, not above the bottom bar's breakpoint (the top bar has no gliding indicator to match), and never with
 * reduced motion. Returns the ref to put on the content wrapper.
 */
export function useTabSlide<T extends HTMLElement>(tab: ActiveTab | null) {
  const target = useRef<T>(null)
  const previous = useRef<ActiveTab | null>(tab)
  const playing = useRef<Animation | null>(null)
  const key = tab?.key ?? null
  const index = tab?.index ?? -1

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = key === null ? null : { key, index }
    const element = target.current
    const frame = element?.parentElement
    if (!element || !frame || !before || key === null || before.key === key) return
    if (typeof element.animate !== 'function') return
    if (!window.matchMedia('(max-width: 1023.98px)').matches) return
    if (prefersReducedMotion()) return

    playing.current?.cancel()
    const direction = index > before.index ? 1 : -1
    // The content starts off to one side, so the page must not grow a horizontal scrollbar while it travels: its parent clips
    // the overflow (clip, unlike hidden, makes no scroll container, so sticky headers keep working).
    frame.style.overflowX = 'clip'
    const animation = element.animate(
      [
        { transform: `translateX(${direction * SLIDE_DISTANCE_PX}px)`, opacity: 0 },
        { transform: 'translateX(0)', opacity: 1 },
      ],
      { duration: SLIDE_DURATION_MS, easing: SLIDE_EASING },
    )
    const settle = () => {
      if (playing.current === animation) {
        playing.current = null
        frame.style.overflowX = ''
      }
    }
    animation.onfinish = settle
    animation.oncancel = settle
    playing.current = animation
  }, [key, index])

  useLayoutEffect(() => () => playing.current?.cancel(), [])
  return target
}
