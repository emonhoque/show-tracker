'use client'

import { useEffect, useRef } from 'react'

/**
 * Marks the guide explored once the page has rendered in the browser (WS-K). It runs in an effect, so a link's prefetch of the page,
 * which never mounts it, records nothing. One request per mount, kept alive (WS-Q, Q-12) so leaving the page quickly does not cancel it; a failure is silent and the next visit tries again.
 */
export function ExploreMark({ guideKey }: { guideKey: string }) {
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    void fetch(`/api/explore/${guideKey}`, { method: 'POST', keepalive: true }).catch(() => { sent.current = false })
  }, [guideKey])
  return null
}
