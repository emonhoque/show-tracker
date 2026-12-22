'use client'

// Recently viewed pages for the global search (FT-0336): the provider that knows the signed-in account, the hook a detail page
// calls once it has loaded, and the hook the search reads. Browser storage only (lib/recent-search.ts).

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react'
import { artistPath, venuePath } from '@/lib/entities'
import { placeLabel, showPlace } from '@/lib/place-label'
import { showPath } from '@/lib/show-share'
import { formatBostonDate } from '@/lib/time'
import type { Show } from '@/lib/types'
import { RECENT_KEY_PREFIX, parseRecent, pushRecent, recentStorageKey, type RecentItem } from '@/lib/recent-search'

const AccountId = createContext<string | null>(null)
const CHANGED = 'st:recently-viewed-changed'

export function RecentlyViewedProvider({ accountId, children }: { accountId: string | null; children: React.ReactNode }) {
  return <AccountId.Provider value={accountId}>{children}</AccountId.Provider>
}

const storage = (): Storage | null => { try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null } }
const notify = () => window.dispatchEvent(new Event(CHANGED))

/** Removes every account's list from this browser (sign-out, like the offline copy). */
export function clearAllRecentlyViewed() {
  const store = storage()
  if (!store) return
  try {
    for (const key of Object.keys(store)) if (key.startsWith(RECENT_KEY_PREFIX)) store.removeItem(key)
  } catch { /* storage refused: nothing to clear */ }
}

/** A page the member has just opened. Does nothing without a signed-in account or storage. */
export function useRecordRecentlyViewed(item: RecentItem | null) {
  const accountId = useContext(AccountId)
  const { type, id, name, context, imageUrl, href } = item ?? {}
  useEffect(() => {
    const store = storage()
    if (!accountId || !store || !type || !id || !name || !href) return
    try {
      const key = recentStorageKey(accountId)
      store.setItem(key, JSON.stringify(pushRecent(parseRecent(store.getItem(key)), { type, id, name, context: context ?? '', imageUrl: imageUrl ?? null, href })))
      notify()
    } catch { /* storage full or refused: the list is a convenience */ }
  }, [accountId, type, id, name, context, imageUrl, href])
}

/** What each detail page records once it has loaded: the same words the search shows for that page. */
export const recentOf = {
  show: (show: Show): RecentItem => ({
    type: 'shows', id: show.id, name: show.title, context: `${formatBostonDate(show.date_time)} · ${show.venue}, ${showPlace(show)}`,
    imageUrl: show.poster_url ?? null, href: showPath(show),
  }),
  artist: (artist: { id: string; slug?: string | null; artist_name: string; image_url?: string | null }): RecentItem => ({
    type: 'artists', id: artist.id, name: artist.artist_name, context: 'Artist', imageUrl: artist.image_url ?? null, href: artistPath(artist),
  }),
  venue: (venue: { id: string; slug?: string | null; name: string; city: string; region?: string | null; country?: string | null; image_url?: string | null }): RecentItem => ({
    type: 'venues', id: venue.id, name: venue.name, context: placeLabel(venue), imageUrl: venue.image_url ?? null, href: venuePath(venue),
  }),
}

const EMPTY: RecentItem[] = []
let cache: { raw: string | null; items: RecentItem[] } = { raw: null, items: EMPTY }

/** The signed-in account's recent pages, newest first, and a way to clear them. Empty without an account. */
export function useRecentlyViewed() {
  const accountId = useContext(AccountId)
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener('storage', onChange)
    window.addEventListener(CHANGED, onChange)
    return () => { window.removeEventListener('storage', onChange); window.removeEventListener(CHANGED, onChange) }
  }, [])
  const read = () => {
    const raw = accountId ? storage()?.getItem(recentStorageKey(accountId)) ?? null : null
    if (raw !== cache.raw) cache = { raw, items: raw ? parseRecent(raw) : EMPTY }
    return cache.items
  }
  const items = useSyncExternalStore(subscribe, read, () => EMPTY)
  const clear = useCallback(() => {
    if (!accountId) return
    try { storage()?.removeItem(recentStorageKey(accountId)) } catch { /* nothing to clear */ }
    notify()
  }, [accountId])
  return { items, clear }
}
