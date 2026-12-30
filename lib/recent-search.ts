// Recently viewed shows, artists and venues for the global search (FT-0336). Kept in this browser only, never in the account: no
// request, no migration. One list per account (the key carries the account id), so a shared device shows each member their own
// and nobody else's; sign-out removes every list. Pure parsing and ordering here, so what is read back from storage is
// validated as untrusted (a stale, hand-edited or foreign value is dropped, never rendered).
import { isTrustedArtworkUrl } from '@/lib/entities'

export const RECENT_MAX = 5
export const RECENT_KEY_PREFIX = 'st:recently-viewed:v1:'
export const RECENT_TYPES = ['shows', 'artists', 'venues'] as const
export type RecentType = (typeof RECENT_TYPES)[number]

export interface RecentItem {
  type: RecentType
  id: string
  name: string
  context: string
  imageUrl: string | null
  href: string
}

export const recentStorageKey = (accountId: string) => `${RECENT_KEY_PREFIX}${accountId}`

const HREF = /^\/(shows|artists|venues)\/[A-Za-z0-9._~-]{1,120}$/
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

/** One stored entry, or null when it is not exactly a recent item of a known kind pointing at a page of that kind. */
export function parseRecentItem(value: unknown): RecentItem | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (!RECENT_TYPES.includes(item.type as RecentType) || !text(item.id, 64) || !text(item.name, 300) || typeof item.context !== 'string' || item.context.length > 300) return null
  if (typeof item.href !== 'string') return null
  const match = HREF.exec(item.href)
  if (!match || match[1] !== item.type) return null
  const imageUrl = typeof item.imageUrl === 'string' && isTrustedArtworkUrl(item.imageUrl) ? item.imageUrl : null
  return { type: item.type as RecentType, id: item.id, name: item.name, context: item.context, imageUrl, href: item.href }
}

/** The stored list: up to RECENT_MAX valid entries, newest first, one per page. Anything unreadable is an empty list. */
export function parseRecent(raw: string | null): RecentItem[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return pushRecent([], ...parsed.map(parseRecentItem).filter((item): item is RecentItem => item !== null).reverse())
  } catch {
    return []
  }
}

/** Puts items at the front (the last argument ends up first), drops an earlier copy of the same page, keeps the newest five. */
export function pushRecent(list: readonly RecentItem[], ...items: RecentItem[]): RecentItem[] {
  let next = [...list]
  for (const item of items) next = [item, ...next.filter((entry) => !(entry.type === item.type && entry.id === item.id))]
  return next.slice(0, RECENT_MAX)
}

/** Removes every account's list from this browser (the end of a session, like the offline copy). */
export function clearAllRecentlyViewed(): void {
  try {
    const store = window.localStorage
    for (const key of Array.from({ length: store.length }, (_, i) => store.key(i))) if (key?.startsWith(RECENT_KEY_PREFIX)) store.removeItem(key)
  } catch { /* storage refused: nothing to clear */ }
}
