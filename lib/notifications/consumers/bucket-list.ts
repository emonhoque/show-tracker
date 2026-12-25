import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import type { NotificationStore } from '@/lib/notifications/store'
import { bucketListContent } from '@/lib/notifications/templates'

/*
 * Consumer: the optional bucket list alert (FT-0140, owner decision D-19). A member who put an artist on their private bucket list AND turned
 * alerts on for that entry (off by default) is told once when an upcoming show lists the artist, unless they already answered Going or
 * Maybe for it. Nothing else is read or changed. The dedup key (member, artist, show) makes the alert once only, and a member who turns
 * the category off (Settings, Notifications) receives nothing; push stays off by default. Shows that were announced before alerts were
 * turned on are included, once, because they are upcoming shows with that artist.
 */

export interface BucketListSummary { candidates: number; created: number }

export async function generateBucketListAlerts(store: NotificationStore, now: Date = new Date()): Promise<BucketListSummary> {
  const candidates = await store.bucketListCandidates(now)
  const summary: BucketListSummary = { candidates: candidates.length, created: 0 }
  if (!candidates.length) return summary
  const requests: NotificationRequest[] = candidates.map((candidate) => ({
    userId: candidate.user_id, category: 'bucket_list', kind: 'bucket_list.artist_announced', url: `/shows/${candidate.show_id}`,
    topic: `show:${candidate.show_id}`,
    dedupKey: dedupKey('bucket-list', candidate.user_id, candidate.artist_id, candidate.show_id),
    visibleAt: now,
    ...bucketListContent(candidate),
  }))
  summary.created = (await produce(store, requests, now)).created
  return summary
}
