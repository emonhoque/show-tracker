import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { artistsAtShow } from '@/lib/artist-attendance'
import { isAhead, tookPlace } from '@/lib/attendance'
import type { ShowCardArtist } from '@/lib/costs'
import { readAttendedFacts } from '@/lib/goals.server'
import { periodFilter } from '@/lib/member-spending'
import type { MyShow, MyShows } from '@/lib/my-shows'
import { nightNotes } from '@/lib/night-notes'
import { VENUE_PLACE_EMBED, type VenuePlace } from '@/lib/place-label'
import { rsvpDisplayName } from '@/lib/rsvp-display'
import { showYear } from '@/lib/show-calendar'
import { isPending, LIFECYCLE_COLUMNS, ongoingListCutoff, type LifecycleStatus } from '@/lib/show-lifecycle'
import { readShowListTiming } from '@/lib/show-list-timing.server'
import { LINEUP_LINKS, withCurrentLineupArtists } from '@/lib/show-read'
import { bySlot, LINEUP_COLUMNS, memberDirectory, readAll, readAttendanceMembers, type StatisticsLineupRow } from '@/lib/statistics-read'
import type { TicketStatus } from '@/lib/tickets'

interface Row {
  id: string; slug: string | null; title: string; date_time: string; lifecycle_status: LifecycleStatus | null; rescheduled_from: string | null; time_local: string; venue: string; city: string
  venue_place: VenuePlace | null; poster_url: string | null
  show_artists: ShowCardArtist[] | null
  lineup_links?: Parameters<typeof withCurrentLineupArtists>[0][number]['lineup_links']
  zone: { time_zone: string | null } | null
  mine: Array<{ status: 'going' | 'maybe' }>
  going: Array<{ id: string; name: string | null; status: string; user_id: string | null; updated_at: string }> | null
  lineup: StatisticsLineupRow[] | null
  ticket: Array<{ status: TicketStatus }> | null
  series: { id: string; slug: string | null; name: string; type: string | null } | null
}

/**
 * The member's shows on their own session: the ones they went to in this year (or ever), latest first, and every one still ahead that they
 * answered Going or Maybe, soonest first, whatever the year. What was postponed or cancelled is neither and comes apart. A Maybe that is over is not a night they had, so it is not here (DEC-943).
 * No expense is read. What the nights were to them is counted over the whole history, by the rules every other page counts with.
 */
export async function readMyShows(db: SupabaseClient, userId: string, year: number | 'all', now: Date): Promise<MyShows> {
  void memberDirectory(db)
  const when = periodFilter(year, new Date(ongoingListCutoff(now)))
  const [facts, rows, { ongoing }] = await Promise.all([
    readAttendedFacts(db, userId, now),
    readAll<Row>((from, to) => {
      let query = db.from('shows')
        .select(`id, slug, title, date_time, ${LIFECYCLE_COLUMNS}, time_local, venue, city, poster_url, show_artists, ${VENUE_PLACE_EMBED}, zone:venues(time_zone), mine:rsvps!inner(status), going:rsvps(id, name, status, user_id, updated_at), ticket:show_ticket_status(status), series:show_series(id, slug, name, type), lineup:show_lineup(${LINEUP_COLUMNS}), ${LINEUP_LINKS}`, { count: 'exact' })
        .eq('mine.user_id', userId).in('mine.status', ['going', 'maybe']).eq('going.status', 'going').eq('ticket.user_id', userId)
      if (when) query = query.or(`${when},lifecycle_status.eq.postponed`)
      return query.order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null; count: number | null }>
    }, (row) => row.id),
    readShowListTiming(db, now),
  ])
  const ahead = rows.filter((row) => isAhead(row, now) || ongoing.has(row.id))
  const pending = rows.filter((row) => isPending(row, now))
  const went = rows.filter((row) => !ongoing.has(row.id) && row.mine[0]?.status === 'going' && tookPlace(row, now) && (year === 'all' || showYear(row.date_time, row.zone?.time_zone) === year))
  const people = await readAttendanceMembers(db, [...ahead, ...pending, ...went].flatMap((row) => row.going ?? []))
  const names = new Map(Array.from(people, ([id, member]) => [id, member.display_name]))
  const notes = nightNotes(facts, ahead.filter((row) => !ongoing.has(row.id)).map((row) => ({ id: row.id, startsAt: row.date_time, lead: artistsAtShow([...(row.lineup ?? [])].sort(bySlot))[0] ?? null, going: row.mine[0].status === 'going' })))

  const present = (list: Row[], isAhead: boolean): MyShow[] => withCurrentLineupArtists(list).map((row) => ({
    id: row.id, slug: row.slug, title: row.title, date_time: row.date_time, lifecycle_status: row.lifecycle_status, rescheduled_from: row.rescheduled_from, time_local: row.time_local, venue: row.venue, city: row.city,
    venue_place: row.venue_place, ...(row.zone?.time_zone ? { venue_time_zone: row.zone.time_zone } : {}), poster_url: row.poster_url, show_artists: row.show_artists ?? [],
    status: row.mine[0].status,
    ticket: isAhead ? row.ticket?.[0]?.status ?? null : null,
    // In the order they answered; the id only breaks a tie. The timestamps are one format, so text order is time order.
    going: [...(row.going ?? [])].sort((a, b) => (a.updated_at === b.updated_at ? (a.id < b.id ? -1 : 1) : a.updated_at < b.updated_at ? -1 : 1))
      .map((rsvp) => ({ userId: rsvp.user_id, displayName: rsvpDisplayName({ ...rsvp, show_id: row.id } as Parameters<typeof rsvpDisplayName>[0], names), ...(rsvp.user_id ? { username: people.get(rsvp.user_id)?.username ?? null } : {}) })),
    festival: row.series?.type === 'festival' ? { id: row.series.id, slug: row.series.slug, name: row.series.name } : null,
    ongoingUntil: ongoing.get(row.id),
    note: notes.get(row.id) ?? null,
  }))
  return { upcoming: present(ahead, true), past: present(went.reverse(), false), pending: present(pending, true) }
}
