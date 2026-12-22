import type { SupabaseClient } from '@supabase/supabase-js'
import { readAll, readChunks, readOverrides } from '@/lib/statistics-read'
import { deriveBucketList, BUCKET_LIST_MAX, type BucketEntry, type BucketLineupRow, type BucketShow, type BucketStatus } from '@/lib/bucket-list'

/**
 * The member's own bucket list with its derived status (WS-G). Everything is read through the member's session, so RLS makes the
 * list private: another member's entries cannot be returned here. One read for the entries, then the lineups of the listed
 * artists, their shows, the member's own RSVPs and Artists Seen selections, in a handful of bounded queries (no per-artist loop).
 */
export async function readBucketList(supabase: SupabaseClient, userId: string, only?: string): Promise<Array<BucketStatus & { artist_name: string; image_url: string | null }>> {
  let query = supabase.from('artist_bucket_list').select('artist_id, created_at, alerts, artists(artist_name, image_url)').eq('user_id', userId)
  if (only) query = query.eq('artist_id', only)
  const { data, error } = await query.order('created_at', { ascending: false }).limit(BUCKET_LIST_MAX)
  if (error) throw new Error('Could not read the bucket list', { cause: error })
  const rows = (data ?? []) as unknown as Array<BucketEntry & { artists: { artist_name: string; image_url: string | null } | { artist_name: string; image_url: string | null }[] | null }>
  if (!rows.length) return []
  const entries: BucketEntry[] = rows.map(({ artist_id, created_at, alerts }) => ({ artist_id, created_at, alerts }))
  const artistIds = entries.map((entry) => entry.artist_id)

  const lineup = (await readChunks(artistIds, (ids) => readAll<BucketLineupRow>((from, to) => supabase
    .from('show_lineup').select('id, show_id, slot, billing, artist_id, billed_name, set_tag, b2b_group', { count: 'exact' })
    .in('artist_id', ids).order('show_id').order('slot').range(from, to), (row) => `${row.show_id}:${row.slot}`))).flat()
  const showIds = [...new Set(lineup.map((row) => row.show_id))]
  const groupedShowIds = [...new Set(lineup.filter((row) => row.b2b_group != null).map((row) => row.show_id))]

  const [shows, grouped, rsvps, selections] = await Promise.all([
    readChunks(showIds, (ids) => readAll<BucketShow & { venue_zone: { time_zone: string | null } | null }>((from, to) => supabase
      .from('shows').select('id, title, date_time, venue, city, venue_zone:venues(time_zone)', { count: 'exact' }).in('id', ids).is('recycled_at', null)
      .order('id').range(from, to).overrideTypes<Array<BucketShow & { venue_zone: { time_zone: string | null } | null }>, { merge: false }>(), (row) => row.id)).then((chunks) => chunks.flat().map(({ venue_zone, ...show }) => ({ ...show, venue_time_zone: venue_zone?.time_zone ?? null }))),
    readChunks(groupedShowIds, (ids) => readAll<BucketLineupRow>((from, to) => supabase
      .from('show_lineup').select('id, show_id, slot, billing, artist_id, billed_name, set_tag, b2b_group', { count: 'exact' })
      .in('show_id', ids).not('b2b_group', 'is', null).order('show_id').order('slot').range(from, to), (row) => `${row.show_id}:${row.slot}`)).then((chunks) => chunks.flat()),
    readChunks(showIds, (ids) => readAll<{ show_id: string; status: string | null; id: string }>((from, to) => supabase
      .from('rsvps').select('id, show_id, status', { count: 'exact' }).eq('user_id', userId).in('show_id', ids)
      .order('id').range(from, to), (row) => row.id)).then((chunks) => chunks.flat()),
    showIds.length ? readOverrides(supabase, showIds) : Promise.resolve(new Map<string, Map<string, ReadonlySet<string>>>()),
  ])
  const myStatus = new Map(rsvps.map((row) => [row.show_id, row.status]))
  const mine = new Map<string, ReadonlySet<string>>()
  for (const [showId, members] of selections) { const own = members.get(userId); if (own) mine.set(showId, own) }

  const status = deriveBucketList({ entries, lineup, grouped, shows, myStatus, selections: mine })
  const names = new Map(rows.map((row) => [row.artist_id, Array.isArray(row.artists) ? row.artists[0] : row.artists]))
  return status.map((item) => ({ ...item, artist_name: names.get(item.artist_id)?.artist_name ?? 'Unknown artist', image_url: names.get(item.artist_id)?.image_url ?? null }))
}
