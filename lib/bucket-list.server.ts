import type { SupabaseClient } from '@supabase/supabase-js'
import { readAll, readChunks, readOverrides } from '@/lib/statistics-read'
import { deriveBucketList, BUCKET_LIST_MAX, type BucketCycle, type BucketEarlier, type BucketEntry, type BucketLineupRow, type BucketShow, type BucketStatus } from '@/lib/bucket-list'

type Named = { artist_name: string; image_url: string | null }
type OfArtist = { artists: Named | Named[] | null }
export interface OwnBucketList { entries: Array<BucketStatus & Named>; earlier: Array<BucketEarlier & Named> }

/**
 * The member's own bucket list with its derived status (WS-G). Everything is read through the member's session, so RLS makes the
 * list private: another member's entries cannot be returned here. One read for the entries, then the lineups of the listed
 * artists, their shows, the member's own RSVPs and Artists Seen selections, in a handful of bounded queries (no per-artist loop).
 * `earlier` holds the nights of listings the member closed by listing the artist again (MIG-107), newest first.
 */
export async function readBucketList(supabase: SupabaseClient, userId: string, only?: string): Promise<OwnBucketList> {
  let query = supabase.from('artist_bucket_list').select('artist_id, created_at, alerts, artists(artist_name, image_url)').eq('user_id', userId)
  if (only) query = query.eq('artist_id', only)
  const [{ data, error }, closed] = await Promise.all([
    query.order('created_at', { ascending: false }).limit(BUCKET_LIST_MAX),
    readAll<BucketCycle & OfArtist>((from, to) => {
      const own = supabase.from('artist_bucket_history').select('id, artist_id, listed_at, ended_at, artists(artist_name, image_url)', { count: 'exact' }).eq('user_id', userId)
      return (only ? own.eq('artist_id', only) : own).order('id').range(from, to).overrideTypes<Array<BucketCycle & OfArtist>, { merge: false }>()
    }, (row) => row.id),
  ])
  if (error) throw new Error('Could not read the bucket list', { cause: error })
  const rows = (data ?? []) as unknown as Array<BucketEntry & OfArtist>
  if (!rows.length && !closed.length) return { entries: [], earlier: [] }
  const entries: BucketEntry[] = rows.map(({ artist_id, created_at, alerts }) => ({ artist_id, created_at, alerts }))
  const history: BucketCycle[] = closed.map(({ id, artist_id, listed_at, ended_at }) => ({ id, artist_id, listed_at, ended_at }))
  const artistIds = [...new Set([...entries, ...history].map((row) => row.artist_id))]

  const lineup = (await readChunks(artistIds, (ids) => readAll<BucketLineupRow>((from, to) => supabase
    .from('show_lineup').select('id, show_id, slot, billing, artist_id, billed_name, set_tag, b2b_group', { count: 'exact' })
    .in('artist_id', ids).order('show_id').order('slot').range(from, to), (row) => `${row.show_id}:${row.slot}`))).flat()
  const showIds = [...new Set(lineup.map((row) => row.show_id))]
  const groupedShowIds = [...new Set(lineup.filter((row) => row.b2b_group != null).map((row) => row.show_id))]

  const [shows, grouped, rsvps, selections] = await Promise.all([
    readChunks(showIds, (ids) => readAll<BucketShow & { venue_zone: { time_zone: string | null } | null }>((from, to) => supabase
      .from('shows').select('id, slug, title, date_time, venue, city, poster_url, venue_zone:venues(time_zone)', { count: 'exact' }).in('id', ids).is('recycled_at', null)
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

  const list = deriveBucketList({ entries, history, lineup, grouped, shows, myStatus, selections: mine })
  const names = new Map([...closed, ...rows].map((row) => [row.artist_id, Array.isArray(row.artists) ? row.artists[0] : row.artists]))
  const named = <T extends { artist_id: string }>(item: T): T & Named => ({ ...item, artist_name: names.get(item.artist_id)?.artist_name ?? 'Unknown artist', image_url: names.get(item.artist_id)?.image_url ?? null })
  return { entries: list.entries.map(named), earlier: list.earlier.map(named) }
}
