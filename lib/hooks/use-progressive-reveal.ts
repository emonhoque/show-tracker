'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/*
 * Shows a long list in batches so the page does not render hundreds of cards the member has not scrolled to (the Shows page's
 * upcoming list). Nothing is dropped: the rest is revealed as the member nears the end of what is shown, or at once with the
 * button, and a list returned to with Back (or already short) is shown whole.
 */
export const REVEAL_FIRST = 24
export const REVEAL_STEP = 24

export function useProgressiveReveal(total: number, startWhole: boolean) {
  const [limit, setLimit] = useState(startWhole ? Number.POSITIVE_INFINITY : REVEAL_FIRST)
  const count = Math.min(total, limit)
  const remaining = total - count
  const more = useCallback(() => setLimit((current) => current + REVEAL_STEP), [])
  const through = useCallback((count: number) => setLimit((current) => Math.max(current, count + REVEAL_STEP)), [])
  const all = useCallback(() => setLimit(Number.POSITIVE_INFINITY), [])
  const observer = useRef<IntersectionObserver | null>(null)
  // A callback ref: the observer exists exactly while the end-of-list marker is mounted.
  const sentinelRef = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!node || typeof IntersectionObserver === 'undefined') return
    observer.current = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) more() }, { rootMargin: '800px 0px' })
    observer.current.observe(node)
  }, [more])
  useEffect(() => () => observer.current?.disconnect(), [])
  return { count, remaining, more, all, through, sentinelRef }
}
