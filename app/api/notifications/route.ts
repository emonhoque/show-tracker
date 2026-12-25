import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { demoRestriction } from '@/lib/demo/restrictions'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { FEED_COLUMNS, toFeedItem, type FeedRow } from '@/lib/notifications/feed'
import { SYSTEM_CATEGORY, isNotificationCategory } from '@/lib/notifications/categories'
import { scheduledNotificationsActive } from '@/lib/notifications/availability.server'
import { signInNotChecked } from '@/lib/auth/refusal'

// The member's Notification Center (FT-0227): their own notification history, read through their own session, so row-level
// security shows them nothing else and nothing scheduled for later or withdrawn. GET lists (newest first, 25 a page) and counts
// what is unread; PATCH marks read or unread, dismisses and restores. Dismissed notifications stay reachable under
// "Dismissed" until retention (90 days) removes them. Demo Mode has no history: it answers empty and refuses changes.

const noStore = { 'Cache-Control': 'private, no-store' }
const isoDate = z.string().max(40).refine((value) => !Number.isNaN(Date.parse(value)), 'Not a date.')

const listSchema = z.strictObject({
  filter: z.enum(['all', 'unread', 'dismissed']).default('all'),
  category: z.string().refine((id) => isNotificationCategory(id) || id === SYSTEM_CATEGORY, 'Unknown category.').optional(),
  before: isoDate.optional(),
  since: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
})

// Undo (V2.2 WS-B) is a second ordinary change that names exactly what the first one did, so it cannot overwrite anything the
// member (or another device) changed since: every change answers with `at`, the instant it stamped, and the guards below only
// match rows still carrying that stamp. `unread` on a restore also clears the read mark a dismissal set.
const patchSchema = z.strictObject({
  action: z.enum(['read', 'unread', 'dismiss', 'restore']),
  ids: z.array(z.uuid()).min(1).max(100).optional(),
  all: z.literal(true).optional(),
  if_read_at: isoDate.optional(),
  if_dismissed_at: isoDate.optional(),
  unread: z.literal(true).optional(),
}).refine((body) => (body.ids !== undefined) !== (body.all === true), { message: 'Name the notifications or all.' })
  .refine((body) => body.if_read_at === undefined || body.action === 'unread' || body.action === 'restore', { message: 'A read guard goes with unread or restore.' })
  .refine((body) => body.if_dismissed_at === undefined || body.action === 'restore', { message: 'A dismissed guard goes with restore.' })
  .refine((body) => body.unread === undefined || (body.action === 'restore' && body.if_read_at !== undefined), { message: 'Restoring as unread needs the read guard.' })
  .refine((body) => body.all !== true || body.action === 'read' || body.action === 'dismiss' || (body.action === 'unread' && body.if_read_at !== undefined) || (body.action === 'restore' && body.if_dismissed_at !== undefined), { message: 'All needs the guard of the change it undoes.' })

export const GET = memberGet(async ({ supabase }, request: NextRequest) => {
  if (isDemoMode()) return NextResponse.json({ items: [], unread: 0, nextBefore: null, demo: true, scheduled: false }, { headers: noStore })
  const parsed = listSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  const { filter, category, before, since, limit } = parsed.data

  let query = supabase.from('notifications').select(FEED_COLUMNS).order('visible_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
  if (filter === 'dismissed') query = query.not('dismissed_at', 'is', null)
  else query = query.is('dismissed_at', null)
  if (filter === 'unread') query = query.is('read_at', null)
  if (category) query = query.eq('category', category)
  if (before) query = query.lt('visible_at', before)
  if (since) query = query.gt('visible_at', since)

  const unreadQuery = supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null).is('dismissed_at', null)
  const [list, unread] = await Promise.all([query, unreadQuery])
  if (list.error || unread.error) {
    console.error('Error reading notifications:', list.error?.code ?? unread.error?.code)
    return NextResponse.json({ error: 'Your notifications could not be loaded.' }, { status: 503 })
  }
  const rows = (list.data ?? []) as FeedRow[]
  const page = rows.slice(0, limit)
  return NextResponse.json({
    items: page.map(toFeedItem),
    unread: unread.count ?? 0,
    nextBefore: rows.length > limit ? page[page.length - 1].visible_at : null,
    // Whether scheduled notifications run, so an empty Center only mentions what can arrive (availability.ts).
    scheduled: scheduledNotificationsActive(),
  }, { headers: noStore })
})

export async function PATCH(request: NextRequest) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const restricted = demoRestriction('notifications')
  if (restricted) return restricted
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  const { action, ids, if_read_at: ifReadAt, if_dismissed_at: ifDismissedAt, unread: asUnread } = parsed.data
  const now = new Date().toISOString()

  // Row-level security already limits every update to the member's own visible notifications.
  let update = supabase.from('notifications').update(
    action === 'read' ? { read_at: now }
      : action === 'unread' ? { read_at: null }
        // Dismissing also means it has been seen, so a push still waiting for it is cancelled.
        : action === 'dismiss' ? { dismissed_at: now, read_at: now }
          : asUnread ? { dismissed_at: null, read_at: null } : { dismissed_at: null },
  )
  // Restoring everything is bounded by its own condition below.
  if (ids) update = update.in('id', ids)
  else if (action !== 'restore') update = update.is('dismissed_at', null)
  if (action === 'read' || action === 'dismiss') update = update.is(action === 'read' ? 'read_at' : 'dismissed_at', null)
  if (action === 'unread') update = update.not('read_at', 'is', null)
  if (action === 'restore') update = update.not('dismissed_at', 'is', null)
  if (ifReadAt) update = update.eq('read_at', ifReadAt)
  if (ifDismissedAt) update = update.eq('dismissed_at', ifDismissedAt)
  const { data, error } = await update.select('id')
  if (error) {
    console.error('Error updating notifications:', error.code)
    return NextResponse.json({ error: 'Your notifications could not be updated. Try again.' }, { status: 503 })
  }
  const unread = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null).is('dismissed_at', null)
  // `at` and `ids` are what Undo names: the instant stamped, and the rows this change actually moved (not rows already in that state).
  return NextResponse.json({ updated: data?.length ?? 0, unread: unread.count ?? 0, at: now, ...(ids ? { ids: (data ?? []).map((row) => row.id) } : {}) }, { headers: noStore })
}
