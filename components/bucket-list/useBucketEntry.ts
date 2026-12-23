'use client'

import { useCallback, useEffect, useState } from 'react'

export interface BucketEntryState { alerts: boolean; completed_at: string | null; seen_before: boolean }

/**
 * The member's own bucket list entry for one artist (WS-G), for the artist page. `entry` is null when the artist is not listed
 * and `ready` is false until the first answer, so the page never offers the wrong action. A failed read leaves the action off.
 * `listed` is true while they are still to see: an artist seen since they were listed can be listed again (MIG-107), and that night
 * stays under Seen, so the page then offers adding, not removing.
 */
export function useBucketEntry(artistId: string) {
  const [entry, setEntry] = useState<BucketEntryState | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)

  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/bucket-list?artist=${artistId}`, { headers: { 'Cache-Control': 'no-cache' }, signal })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.entries)) return
      const found = (data.entries as Array<BucketEntryState & { artist_id: string }>).find((item) => item.artist_id === artistId)
      setEntry(found ? { alerts: found.alerts, completed_at: found.completed_at, seen_before: found.seen_before } : null)
      setReady(true)
    } catch { /* the page works without it */ }
  }, [artistId])

  useEffect(() => {
    const controller = new AbortController()
    queueMicrotask(() => void read(controller.signal))
    return () => controller.abort()
  }, [read])

  const listed = entry !== null && !entry.completed_at

  const toggle = async (): Promise<string | null> => {
    if (busy) return null
    setBusy(true)
    try {
      const response = listed
        ? await fetch(`/api/bucket-list/${artistId}`, { method: 'DELETE' })
        : await fetch('/api/bucket-list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artist_id: artistId }) })
      if (!response.ok) return ((await response.json().catch(() => ({}))) as { error?: string }).error || 'Could not change your bucket list.'
      await read()
      return null
    } catch { return 'Could not change your bucket list.' } finally { setBusy(false) }
  }
  return { entry, listed, ready, busy, toggle, refresh: read }
}
