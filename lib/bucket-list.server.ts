import type { SupabaseClient } from '@supabase/supabase-js'
import { ownSelections, readAll } from '@/lib/statistics-read'
import { deriveBucketList, BUCKET_LIST_MAX, type BucketCycle, type BucketEarlier, type BucketEntry, type BucketLineupRow, type BucketShow, type BucketStatus } from '@/lib/bucket-list'

type Named = { artist_name: string; image_url: string | null }
type OfArtist = { artists: Named | Named[] | null }
interface BilledRow extends BucketLineupRow {
  slot: number
  listed: unknown
  show: BucketShow & { venue_zone: { time_zone: string | null } | null; mine: Array<{ status: string | null }> | null; grouped: Array<BucketLineupRow & { slot: number }> | null }
}
const ENTRY_COLUMNS = 'id, show_id, slot, billing, artist_id, billed_name, set_tag, b2b_group'
export interface OwnBucketList { entries: Array<BucketStatus & Named>; earlier: Array<BucketEarlier & Named> }

/**
 * The member's own bucket list with its derived status (WS-G). Everything is read through the member's session, so RLS makes the
 * list private: another member's entries cannot be returned here. The entries, and beside them the lineups of the listed
 * artists with their shows and the member's own RSVPs, and the member's Artists Seen selections: one round of reads (no per-artist loop).
 * `earlier` holds the nights of listings the member closed by listing the artist again (MIG-107), newest first.
 */
export async function readBucketList(supabase: SupabaseClient, userId: string, only?: string): Promise<OwnBucketList> {
  const now = new Date()
  let query = supabase.from('artist_bucket_list').select('artist_id, created_at, alerts, artists(artist_name, image_url)').eq('user_id', userId)
  if (only) query = query.eq('artist_id', only)
  // The lineups of the artists on one of the member's own lists, found through that list, so they are read beside it.
  const billed = (list: 'artist_bucket_list' | 'artist_bucket_history') => readAll<BilledRow>((from, to) => {
    const rows = supabase.from('show_lineup').select(`${ENTRY_COLUMNS}, listed:artists!inner(entry:${list}!inner(artist_id)), show:shows!inner(id, slug, title, date_time, venue, city, poster_url, venue_zone:venues(time_zone), mine:rsvps(status), grouped:show_lineup(${ENTRY_COLUMNS}))`, { count: 'exact' })
      .eq('listed.entry.user_id', userId).is('show.recycled_at', null).eq('show.mine.user_id', userId).not('show.grouped.b2b_group', 'is', null)
    return (only ? rows.eq('artist_id', only) : rows).order('show_id').order('slot').range(from, to).overrideTypes<BilledRow[], { merge: false }>()
  }, (row) => row.id)
  const [{ data, error }, closed, open, past, selections] = await Promise.all([
    query.order('created_at', { ascending: false }).limit(BUCKET_LIST_MAX),
    readAll<BucketCycle & OfArtist>((from, to) => {
      const own = supabase.from('artist_bucket_history').select('id, artist_id, listed_at, ended_at, artists(artist_name, image_url)', { count: 'exact' }).eq('user_id', userId)
      return (only ? own.eq('artist_id', only) : own).order('id').range(from, to).overrideTypes<Array<BucketCycle & OfArtist>, { merge: false }>()
    }, (row) => row.id),
    billed('artist_bucket_list'),
    billed('artist_bucket_history'),
    ownSelections(supabase, userId),
  ])
  if (error) throw new Error('Could not read the bucket list', { cause: error })
  const rows = (data ?? []) as unknown as Array<BucketEntry & OfArtist>
  if (!rows.length && !closed.length) return { entries: [], earlier: [] }
  const entries: BucketEntry[] = rows.map(({ artist_id, created_at, alerts }) => ({ artist_id, created_at, alerts }))
  const history: BucketCycle[] = closed.map(({ id, artist_id, listed_at, ended_at }) => ({ id, artist_id, listed_at, ended_at }))

  const listed = new Set([...entries, ...history].map((row) => row.artist_id))
  const found = [...new Map([...open, ...past].map((row) => [row.id, row])).values()]
    .filter((row) => row.artist_id && listed.has(row.artist_id))
    .sort((a, b) => (a.show_id < b.show_id ? -1 : a.show_id > b.show_id ? 1 : a.slot - b.slot))
  const lineup = found.map(({ listed: _listed, show: _show, ...entry }) => { void _listed; void _show; return entry })
  const joined = [...new Map(found.map((row) => [row.show_id, row.show])).values()]
  const shows: BucketShow[] = joined.map(({ venue_zone, mine: _mine, grouped: _grouped, ...show }) => { void _mine; void _grouped; return { ...show, venue_time_zone: venue_zone?.time_zone ?? null } })
  const grouped = joined.flatMap((show) => [...(show.grouped ?? [])].sort((a, b) => a.slot - b.slot))
  const myStatus = new Map(joined.flatMap((show) => (show.mine?.[0] ? [[show.id, show.mine[0].status] as const] : [])))
  // As everywhere, a selection says something about a past show the member is Going to; elsewhere it is not read.
  const mine = new Map(joined.flatMap((show) => {
    const selected = selections.get(show.id)
    return selected && show.mine?.[0]?.status === 'going' && Date.parse(show.date_time) < now.getTime() ? [[show.id, selected] as const] : []
  }))

  const list = deriveBucketList({ entries, history, lineup, grouped, shows, myStatus, selections: mine, now })
  const names = new Map([...closed, ...rows].map((row) => [row.artist_id, Array.isArray(row.artists) ? row.artists[0] : row.artists]))
  const named = <T extends { artist_id: string }>(item: T): T & Named => ({ ...item, artist_name: names.get(item.artist_id)?.artist_name ?? 'Unknown artist', image_url: names.get(item.artist_id)?.image_url ?? null })
  return { entries: list.entries.map(named), earlier: list.earlier.map(named) }
}
