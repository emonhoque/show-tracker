'use client'

import { startTransition, useCallback, useEffect, useRef, useState } from 'react'

/*
 * Draws a long list so that the first screen is there at once and the page never stops answering:
 * - What the member can see comes first (`first` items); the rest of the batch follows straight after it, a few items at a time, below
 *   the screen.
 * - The Upcoming list goes on in batches: the next one comes as the member nears the end of what is shown, or all of it at once with
 *   the button. Nothing is dropped.
 * - A list returned to with Back is as long as it was left, in one go, so the saved position exists.
 */
export const REVEAL_BATCH = 24
const FILL_STEP = 3
/** The first fill waits until the page has moved in (app/globals.css); later ones only leave the browser time to draw. */
const FIRST_FILL_MS = 250
const FILL_MS = 16

interface GradualOptions {
  /** Which list this is: another one starts with its own first screen. */
  list: string
  /** Items drawn at once: at least a screenful. */
  first: number
  /** How many items were shown when the member left, on a return with Back; null otherwise. */
  restored: number | null
  /** Items added at a time: more where they are light and many. */
  step?: number
}

/** How many of the `wanted` items to draw now: the first screen, then a few more at a time until all are there. */
export function useGradualCount(wanted: number, { list, first, restored, step = FILL_STEP }: GradualOptions) {
  const [drawn, setDrawn] = useState({ list, count: restored ?? first })
  if (drawn.list !== list) setDrawn({ list, count: first })
  const count = Math.min(wanted, Math.max(drawn.count, first))
  const filling = count < wanted
  const filled = useRef(false)
  useEffect(() => {
    if (!filling) return
    const timer = setTimeout(() => {
      filled.current = true
      startTransition(() => setDrawn({ list, count: count + step }))
    }, filled.current ? FILL_MS : FIRST_FILL_MS)
    return () => clearTimeout(timer)
  }, [filling, count, list, step])
  /** Draws up to this many at once: the member asked for them. */
  const jump = useCallback((to: number) => setDrawn((current) => ({ ...current, count: Math.max(current.count, to) })), [])
  return { count, filling, jump }
}

interface ProgressiveRevealOptions extends GradualOptions {
  /** Show the whole list, not a batch (a list the server already pages). */
  whole?: boolean
}

export function useProgressiveReveal(total: number, { whole = false, ...gradual }: ProgressiveRevealOptions) {
  const [limit, setLimit] = useState(Math.max(gradual.restored ?? 0, REVEAL_BATCH)) // left before the list had come: nothing was shown
  const { count, filling, jump } = useGradualCount(whole ? total : Math.min(total, limit), gradual)

  const more = useCallback(() => setLimit((current) => current + REVEAL_BATCH), [])
  const through = useCallback((count: number) => {
    setLimit((current) => Math.max(current, count + REVEAL_BATCH))
    jump(count + FILL_STEP)
  }, [jump])
  const all = useCallback(() => { setLimit(Number.POSITIVE_INFINITY); jump(Number.POSITIVE_INFINITY) }, [jump])
  const observer = useRef<IntersectionObserver | null>(null)
  // A callback ref: the observer exists exactly while the end-of-list marker is mounted, which it is once a batch is complete.
  const sentinelRef = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!node || typeof IntersectionObserver === 'undefined') return
    observer.current = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) more() }, { rootMargin: '800px 0px' })
    observer.current.observe(node)
  }, [more])
  useEffect(() => () => observer.current?.disconnect(), [])
  return { count, /** Items the member has to ask for; 0 while a batch is still being drawn. */ remaining: filling ? 0 : total - count, all, through, sentinelRef }
}
