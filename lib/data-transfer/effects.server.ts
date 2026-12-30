import 'server-only'
import { createHash } from 'node:crypto'
import { hasShowStarted, tookPlace } from '@/lib/attendance'
import { asText, type TransferKind } from '@/lib/data-transfer/kinds'
import { isPastEither, type DatabaseChange, type PresentRecords } from '@/lib/data-transfer/save.server'
import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'
import { LINEUP_COLUMNS, idChunks, readAll } from '@/lib/statistics-read'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { memberEffects, type MemberEffects } from '@/lib/venue-dates/effects.server'
import type { DateReading, ReadGroup } from '@/lib/venue-dates/reading'

/*
 * What an import changes for members (V2.3.1): badges that become possible, badge dates that stay, shows by year, goals, and how many artists,
 * venues and cities count. The records are counted twice with the application's own rules, as they are and as the file makes them, exactly like
 * the correction of a venue's dates (FT-0404). Nothing is written here. For administrators: the route checks that first.
 */

export interface ImportEffect {
  /** Past shows whose place in members' statistics changes, and how many members are Going to them. */
  shows: number
  members: number
  badges: MemberEffects['badges']
  /** Stored badge dates that stay although the records would now say another one. */
  keptDates: number
  years: MemberEffects['years']
  goals: MemberEffects['goals']
  figures: MemberEffects['figures']
  /** Upcoming shows with another start or venue, and the members who are told. */
  told: { shows: number; members: number }
  /** What was shown; saving needs the same. */
  print: string
}

const PLACE = ['city', 'region', 'country'] as const
const weighsForShow = (change: DatabaseChange, present: PresentRecords, now: Date) => {
  const show = present.shows.get(change.id!)
  return Boolean(show) && ('date_time' in change.set || 'venue' in change.set || ((Boolean(change.lineup) || 'series_id' in change.set) && isPastEither(show!, change.set, now)))
}

/** The changes that can alter what members' statistics, badges or goals count. */
export function weightyChanges(kind: TransferKind, changes: readonly DatabaseChange[], present: PresentRecords, now: Date): DatabaseChange[] {
  if (kind === 'shows') return changes.filter((change) => weighsForShow(change, present, now))
  if (kind === 'venues') return changes.filter(({ id, set }) => id && PLACE.some((key) => key in set))
  return kind === 'groups' ? changes.filter(({ id, set }) => id && 'type' in set) : []
}

type Answer = { user_id: string | null; status: string }
interface Row {
  id: string; date_time: string; lifecycle_status: LifecycleStatus | null; venue_id: string | null; series_id: string | null; place: { time_zone: string | null } | null
  going: Answer[]; lineup: Array<{ id: string; slot: number; identity: { spotify_id: string | null } | null } & Record<string, unknown>>
}
type Group = Omit<ReadGroup, 'days'> & { days: Array<ReadGroup['days'][number] & { going: Answer[] }> }

export async function workOutImport(kind: TransferKind, changes: readonly DatabaseChange[], present: PresentRecords, now: Date): Promise<{ effect: ImportEffect; holds: MemberEffects['holds'] } | null> {
  const weighty = weightyChanges(kind, changes, present, now)
  if (!weighty.length) return null
  const db = createSupabaseAdminClient()
  const byId = new Map(weighty.map((change) => [change.id!, change]))
  const column = kind === 'shows' ? 'id' : kind === 'venues' ? 'venue_id' : 'series_id'
  const rows: Row[] = []
  for (const ids of idChunks([...byId.keys()])) {
    rows.push(...await readAll<Row>((from, to) => db.from('shows')
      .select(`id, date_time, lifecycle_status, venue_id, series_id, place:venues(time_zone), going:rsvps(user_id, status), lineup:show_lineup(${LINEUP_COLUMNS}, identity:artists(spotify_id))`, { count: 'exact' })
      .in(column, ids).in('going.status', ['going', 'maybe']).is('recycled_at', null).order('id').range(from, to).overrideTypes<Row[], { merge: false }>(), (row) => row.id))
  }
  const setOf = (row: Row) => (kind === 'shows' ? byId.get(row.id)!.set : {})
  const startOf = (row: Row) => asText(setOf(row).date_time ?? row.date_time)

  const starts = new Map<string, { start: string; time: string }>(), sites = new Map<string, NonNullable<ReturnType<NonNullable<DateReading['sites']>['get']>>>()
  const lineups = new Map<string, unknown[]>(), series = new Map<string, string | null>()
  if (kind === 'shows') {
    for (const row of rows) {
      const { set, lineup } = byId.get(row.id)!
      if ('date_time' in set) starts.set(row.id, { start: asText(set.date_time), time: asText(set.time_local) })
      if ('venue' in set) {
        const venue = 'venue_id' in set ? asText(set.venue_id) || null : row.venue_id
        sites.set(row.id, { venue_id: venue, venue: asText(set.venue), city: asText(set.city), place: venue ? present.venues.get(venue) ?? null : null })
      }
      if ('series_id' in set) series.set(row.id, asText(set.series_id) || null)
      if (lineup) {
        const own = new Map(row.lineup.map((entry) => [entry.id, entry]))
        // An added artist has no number yet. Who chose their artists of the show gets it as after saving (readShow, selectionAfter).
        lineups.set(row.id, lineup.map((entry, slot) => ({
          ...(entry.entry_id ? own.get(entry.entry_id) : { id: `new:${slot}`, show_id: row.id, added_revision: 0, identity: entry.artist_id ? { spotify_id: present.artists.get(entry.artist_id)?.spotify_id ?? null } : null }),
          slot, billed_name: entry.name, billing: entry.position, artist_id: entry.artist_id, set_tag: entry.set_tag, b2b_group: entry.b2b_group,
        })))
      }
    }
  }
  const leftOut = new Map<string, Map<string, string[]>>()
  for (const ids of idChunks([...lineups.keys()])) {
    const left = await readAll<{ user_id: string; show_id: string; left_out: string[] }>((from, to) => db.from('show_attendance_selections').select('user_id, show_id, left_out', { count: 'exact' })
      .in('show_id', ids).neq('left_out', '{}').order('show_id').order('user_id').range(from, to), (row) => `${row.show_id}:${row.user_id}`)
    for (const { user_id, show_id, left_out } of left) leftOut.set(show_id, (leftOut.get(show_id) ?? new Map<string, string[]>()).set(user_id, left_out))
  }
  const { groups, others } = await regrouped(db, kind, rows, byId, starts, series)
  const after: DateReading = {
    starts, sites, lineups, leftOut, series, groups,
    places: new Map(kind === 'venues' ? weighty.map(({ id, set }) => [id!, Object.fromEntries(PLACE.filter((key) => key in set).map((key) => [key, asText(set[key]) || null]))]) : []),
  }

  const past = rows.filter((row) => tookPlace(row, now) || tookPlace({ ...row, date_time: startOf(row) }, now))
  const goingTo = new Map<string, string[]>()
  for (const row of past) for (const { user_id, status } of row.going) if (user_id && status === 'going') goingTo.set(user_id, [...(goingTo.get(user_id) ?? []), row.id])
  const members = [...new Set([...goingTo.keys(), ...others(now)])].sort()
  const every = rows.map((row) => row.id)
  // A show that is ahead and becomes past is read as well.
  const until = past.reduce((latest, row) => Math.max(latest, Date.parse(row.date_time) + 1), now.getTime())
  const { holds, badges, years, goals, figures } = await memberEffects(db, members, now, undefined, after, { changed: (member) => goingTo.get(member) ?? every, until: new Date(until) })

  const told = rows.filter((row) => {
    const set = setOf(row)
    return goesAhead(row) && !hasShowStarted(row.date_time, now) && !hasShowStarted(startOf(row), now) && (Date.parse(startOf(row)) !== Date.parse(row.date_time) || 'venue_id' in set || ('venue' in set && !row.venue_id))
  })
  const shown = {
    shows: past.length, members: goingTo.size, badges, keptDates: holds.filter((hold) => hold.kind === 'date').length, years, goals, figures,
    told: { shows: told.length, members: new Set(told.flatMap((row) => row.going.flatMap(({ user_id }) => user_id ?? []))).size },
  }
  return { effect: { ...shown, print: createHash('sha256').update(JSON.stringify([shown, holds, changes])).digest('hex') }, holds }
}

/** The groups whose shows, days or type change, as they are afterwards, and who else counts their days: a festival is the group, not each show. */
async function regrouped(db: ReturnType<typeof createSupabaseAdminClient>, kind: TransferKind, rows: readonly Row[], changes: ReadonlyMap<string, DatabaseChange>, starts: ReadonlyMap<string, unknown>, series: ReadonlyMap<string, string | null>) {
  const ids = kind === 'groups' ? [...changes.keys()]
    : [...new Set(rows.flatMap((row) => (starts.has(row.id) || series.has(row.id) ? [row.series_id, series.get(row.id)].flatMap((id) => id ?? []) : [])))]
  const stored: Group[] = []
  for (const chunk of idChunks(ids)) {
    const { data, error } = await db.from('show_series').select('id, type, days:shows(id, date_time, lifecycle_status, venue_id, place:venues(time_zone), going:rsvps(user_id, status))')
      .in('id', chunk).is('days.recycled_at', null).overrideTypes<Group[], { merge: false }>()
    if (error || !data) throw new Error('Could not read the groups', { cause: error })
    stored.push(...data)
  }
  const joined = (id: string) => rows.filter((row) => series.get(row.id) === id && row.series_id !== id)
  const groups = new Map(stored.map((group): [string, ReadGroup] => [group.id, {
    id: group.id, type: kind === 'groups' ? asText(changes.get(group.id)!.set.type) : group.type,
    days: [...group.days.filter((day) => !series.has(day.id) || series.get(day.id) === group.id), ...joined(group.id)].map(({ id, date_time, lifecycle_status, venue_id, place }) => ({ id, date_time, lifecycle_status, venue_id, place })),
  }]))
  const others = (now: Date) => stored.filter((group) => group.type === 'festival' || groups.get(group.id)!.type === 'festival')
    .flatMap((group) => group.days.filter((day) => tookPlace(day, now)).flatMap((day) => day.going.flatMap(({ user_id, status }) => (user_id && status === 'going' ? [user_id] : []))))
  return { groups, others }
}
