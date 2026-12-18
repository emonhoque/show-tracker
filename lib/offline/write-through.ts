'use client'

import type { FestivalCompanion, ShowCompanion } from '@/lib/companion/read.server'
import { pickFestivalCompanion, pickShowCompanion } from '@/lib/offline/allowlist'
import { updateOfflineCopy } from '@/lib/offline/store'

/*
 * Keeping the offline copy current without asking the server again (FT-0275). Concert Day and Festival Mode already read the
 * show or festival online and change it locally after every saved tick, plan or ticket update; that same data refreshes
 * the matching entry of the saved copy. Only an entry already in the copy, for the same member, is replaced (which shows are
 * saved is the server's decision), through the same allowlist the server uses. Written a moment after the last change.
 */

const DELAY_MS = 1_500
const pending = new Map<string, ReturnType<typeof setTimeout>>()

function later(key: string, write: () => Promise<unknown>) {
  const queued = pending.get(key)
  if (queued) clearTimeout(queued)
  pending.set(key, setTimeout(() => {
    pending.delete(key)
    void write().catch(() => undefined)
  }, DELAY_MS))
}

export function rememberOnlineShow(data: ShowCompanion) {
  if (typeof window === 'undefined') return
  later(`show:${data.show.id}`, () => updateOfflineCopy(data.viewerId, (record) => {
    const index = record.snapshot.shows.findIndex((entry) => entry.show.id === data.show.id)
    if (index < 0) return null
    const shows = [...record.snapshot.shows]
    shows[index] = pickShowCompanion(data)
    // The ETag no longer describes what is stored (the page may show a change the server has not confirmed yet), so the next
    // refresh fetches the copy whole instead of accepting a 304.
    return { ...record, etag: null, snapshot: { ...record.snapshot, shows } }
  }))
}

export function rememberOnlineFestival(data: FestivalCompanion) {
  if (typeof window === 'undefined') return
  later(`festival:${data.festival.id}`, () => updateOfflineCopy(data.viewerId, (record) => {
    const index = record.snapshot.festivals.findIndex((entry) => entry.festival.id === data.festival.id)
    if (index < 0) return null
    const festivals = [...record.snapshot.festivals]
    festivals[index] = pickFestivalCompanion(data)
    // The ETag no longer describes what is stored (the page may show a change the server has not confirmed yet), so the next
    // refresh fetches the copy whole instead of accepting a 304.
    return { ...record, etag: null, snapshot: { ...record.snapshot, festivals } }
  }))
}
