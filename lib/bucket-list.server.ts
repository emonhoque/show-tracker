import type { SupabaseClient } from '@supabase/supabase-js'
import { joinedSelection, OWN_PICKS, readAll, type JoinedPicks } from '@/lib/statistics-read'
import { isAttended } from '@/lib/attendance'
import { deriveBucketList, BUCKET_LIST_MAX, type BucketCycle, type BucketEarlier, type BucketEntry, type BucketLineupRow, type BucketShow, type BucketStatus } from '@/lib/bucket-list'

type Named = { artist_name: string; image_url: string | null }
interface BilledRow extends BucketLineupRow {
  slot: number
  show: BucketShow & { venue_zone: { time_zone: string | null } | null; mine: Array<{ status: string | null }> | null; grouped: Array<BucketLineupRow & { slot: number }> | null; picks: JoinedPicks }
}
type ListedArtist = Named & { billed: BilledRow[] | null }
type OfArtist = { artists: ListedArtist | null }
const ENTRY_COLUMNS = 'id, show_id, slot, billing, artist_id, billed_name, set_tag, b2b_group'
export interface OwnBucketList { entries: Array<BucketStatus & Named>; earlier: Array<BucketEarlier & Named> }

/** A listed artist with every show they are billed on that takes or took place: the show, the member's own answer and artist selection, and the back-to-back sets there. */
const LISTED_ARTIST = `artists(artist_name, image_url, billed:show_lineup(${ENTRY_COLUMNS}, show:shows!inner(id, slug, title, date_time, lifecycle_status, venue, city, poster_url, venue_zone:venues(time_zone), mine:rsvps(status), grouped:show_lineup(${ENTRY_COLUMNS}), ${OWN_PICKS})))`

/**
 * The member's own bucket list with its derived status (WS-G). Everything is read through the member's session, so RLS makes the
 * list private: another member's entries cannot be returned here. The open entries, and beside them the closed listings, each with
 * its artist's lineups, their shows and the member's own RSVPs and Artists Seen selections: one round of two reads (no per-artist loop).
 * `earlier` holds the nights of listings the member closed by listing the artist again (MIG-107), newest first.
 */
export async function readBucketList(supabase: SupabaseClient, userId: string, only?: string): Promise<OwnBucketList> {
  const now = new Date()
  const own = (table: 'artist_bucket_list' | 'artist_bucket_history', columns: string, count?: 'exact') => {
    const rows = supabase.from(table).select(`${columns}, ${LISTED_ARTIST}`, { count }).eq('user_id', userId)
      .is('artists.billed.show.recycled_at', null).is('artists.billed.show.lifecycle_status', null).eq('artists.billed.show.mine.user_id', userId).eq('artists.billed.show.picks.user_id', userId)
      .not('artists.billed.show.grouped.b2b_group', 'is', null)
    return only ? rows.eq('artist_id', only) : rows
  }
  const [{ data, error }, closed] = await Promise.all([
    own('artist_bucket_list', 'artist_id, created_at, alerts').order('created_at', { ascending: false }).limit(BUCKET_LIST_MAX),
    readAll<BucketCycle & OfArtist>((from, to) => own('artist_bucket_history', 'id, artist_id, listed_at, ended_at', 'exact')
      .order('id').range(from, to).overrideTypes<Array<BucketCycle & OfArtist>, { merge: false }>(), (row) => row.id),
  ])
  if (error) throw new Error('Could not read the bucket list', { cause: error })
  const rows = (data ?? []) as unknown as Array<BucketEntry & OfArtist>
  if (!rows.length && !closed.length) return { entries: [], earlier: [] }
  const entries: BucketEntry[] = rows.map(({ artist_id, created_at, alerts }) => ({ artist_id, created_at, alerts }))
  const history: BucketCycle[] = closed.map(({ id, artist_id, listed_at, ended_at }) => ({ id, artist_id, listed_at, ended_at }))

  const found = [...new Map([...rows, ...closed].flatMap((row) => row.artists?.billed ?? []).map((row) => [row.id, row])).values()]
    .sort((a, b) => (a.show_id < b.show_id ? -1 : a.show_id > b.show_id ? 1 : a.slot - b.slot))
  const lineup = found.map(({ show: _show, ...entry }) => { void _show; return entry })
  const joined = [...new Map(found.map((row) => [row.show_id, row.show])).values()]
  const shows: BucketShow[] = joined.map(({ venue_zone, mine: _mine, grouped: _grouped, picks: _picks, ...show }) => { void _mine; void _grouped; void _picks; return { ...show, venue_time_zone: venue_zone?.time_zone ?? null } })
  const grouped = joined.flatMap((show) => [...(show.grouped ?? [])].sort((a, b) => a.slot - b.slot))
  const myStatus = new Map(joined.flatMap((show) => (show.mine?.[0] ? [[show.id, show.mine[0].status] as const] : [])))
  // As everywhere, a selection says something about a past show the member is Going to; elsewhere it is not read.
  const mine = new Map(joined.flatMap((show) => {
    const selected = joinedSelection(show.picks)
    return selected && isAttended(show, show.mine?.[0]?.status, now) ? [[show.id, selected] as const] : []
  }))

  const list = deriveBucketList({ entries, history, lineup, grouped, shows, myStatus, selections: mine, now })
  const names = new Map([...closed, ...rows].map((row) => [row.artist_id, row.artists]))
  const named = <T extends { artist_id: string }>(item: T): T & Named => ({ ...item, artist_name: names.get(item.artist_id)?.artist_name ?? 'Unknown artist', image_url: names.get(item.artist_id)?.image_url ?? null })
  return { entries: list.entries.map(named), earlier: list.earlier.map(named) }
}
