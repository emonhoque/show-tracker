import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import type { NewShow, NotificationStore } from '@/lib/notifications/store'
import { newShowsContent } from '@/lib/notifications/templates'

/*
 * Consumer: somebody added an upcoming show (FT-0403). Every member who did not add or answer it is told once, in the Notification Center;
 * push is the member's own choice. The database decides what is due and for whom (public.notification_new_shows): one show is due
 * after 2 minutes, what is added in the half hour after an announcement is gathered into the next one, and everything due together is one
 * announcement. So an import of 40 shows is one notification. The dedup key holds the announcement, not the shows: a run that repeats it creates nothing twice, even when the member
 * answered one of its shows in between.
 */

export interface NewShowsSummary { shows: number; created: number }

export async function announceNewShows(store: NotificationStore, now: Date = new Date()): Promise<NewShowsSummary> {
  const rows = await store.newShows(now)
  const summary: NewShowsSummary = { shows: rows.length, created: 0 }
  const told = new Map<string, { batch: string; userId: string; shows: NewShow[] }>()
  for (const show of rows) {
    const batch = new Date(show.batch).toISOString()
    for (const userId of show.user_ids) {
      const key = `${batch} ${userId}`
      const own = told.get(key)
      if (own) own.shows.push(show)
      else told.set(key, { batch, userId, shows: [show] })
    }
  }
  if (told.size === 0) return summary
  const requests = Array.from(told.values(), ({ batch, userId, shows }): NotificationRequest => ({
    userId, category: 'new_shows', kind: 'show.added',
    url: shows.length === 1 ? `/shows/${shows[0].show_id}` : '/shows',
    topic: shows.length === 1 ? `show:${shows[0].show_id}` : null,
    dedupKey: dedupKey('new-shows', userId, batch),
    visibleAt: now,
    ...newShowsContent(shows),
  }))
  summary.created = (await produce(store, requests, now)).created
  return summary
}
