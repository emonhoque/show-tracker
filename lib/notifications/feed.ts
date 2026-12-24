import { isInternalPath } from '@/lib/notifications/text'

/*
 * The shape the Notification Center and the unread toast read: display fields only. A row's link is re-checked here on the
 * way out, so even a row written by a future producer with a bad link can never send the member somewhere else.
 */

export interface FeedItem {
  id: string
  category: string
  kind: string
  title: string
  body: string | null
  url: string
  reason: string
  at: string
  read: boolean
  dismissed: boolean
}

export interface FeedRow {
  id: string
  category: string
  kind: string
  title: string
  body: string | null
  url: string
  reason: string
  visible_at: string
  read_at: string | null
  dismissed_at: string | null
}

/** Rows of a first view, and of each "Show older". */
export const FEED_PAGE = 25

/** Where a view of the Notification Center is read: the page asks for the same address the component would. */
export function firstFeedUrl({ filter = 'all', category = '', limit = FEED_PAGE }: { filter?: string; category?: string; limit?: number } = {}): string {
  const params = new URLSearchParams({ filter, limit: String(limit) })
  if (category) params.set('category', category)
  return `/api/notifications?${params}`
}

export const FEED_COLUMNS = 'id, category, kind, title, body, url, reason, visible_at, read_at, dismissed_at'

export function toFeedItem(row: FeedRow): FeedItem {
  return {
    id: row.id, category: row.category, kind: row.kind, title: row.title, body: row.body,
    url: isInternalPath(row.url) ? row.url : '/notifications', reason: row.reason,
    at: row.visible_at, read: row.read_at !== null, dismissed: row.dismissed_at !== null,
  }
}
