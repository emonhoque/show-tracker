import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { SERIES_COLUMNS } from '@/lib/series'
import { idChunks, memberDirectory, readAttendanceMembers, readChunks } from '@/lib/statistics-read'
import { readShow, shapeShows, SHOW_WITH_MEMBER_DATA, type ShowWithMemberData } from '@/lib/show-read'
import type { MemberIdentity, SeriesRef } from '@/lib/types'
import type { ChecklistRow } from '@/lib/companion/checklist'
import { candidateStartRange, combinedWindow, FESTIVAL_REACH_DAYS, currentEdition, festivalEditions, goesAhead, isWindowOpen, launchWindow, showWindow, type CompanionWindow, type TimedEntry } from '@/lib/show-lifecycle'
import { sortSchedule, type LineupEntry, type ScheduleItem } from '@/lib/companion/schedule'
import { readFestivalBranding } from '@/lib/companion/branding.server'
import { INFO_ITEMS_MAX, isFestivalInfoKind, type FestivalBranding, type FestivalInfoItem } from '@/lib/companion/festival-info'
import { festivalCompanionPath, showCompanionPath, type CompanionNavEvent } from '@/lib/companion/navigation'
import { VENUE_GUIDE_COLUMNS, type VenueGuide } from '@/lib/venue-guide'
import { featureStateFor, readMyFeatures } from '@/lib/feature-access.server'
import { readGuideAccess, venueAsShown } from '@/lib/venue-guide-access.server'

/*
 * Everything the event companion reads (FT-0171), always through the member's own session client: row-level security
 * decides what is visible, and nothing here uses the service role. Three readers, one per consumer:
 *   readCompanionNav       the shell's conditional tab (Concert Day Mode and Festival Mode)
 *   readShowCompanion      Concert Day Mode for one show
 *   readFestivalCompanion  Festival Mode for one festival group
 */


const ITEM_COLUMNS = 'id, show_id, kind, label, entry_id, stage, starts_at, ends_at'

/**
 * What decides when a show's companion is open, joined to the show: whether an administrator took it out of the tab, and of its timetable only the
 * entries that can bound it (scheduledEnd and launchWindow in lib/show-lifecycle.ts): the latest end, the latest start of an entry without one, and
 * the first doors. The tab is read for every page, and a festival has hundreds of sets.
 */
const NAV_COLUMNS = 'id, slug, title, date_time, series_id, last_end:show_schedule_items(kind, starts_at, ends_at), last_start:show_schedule_items(kind, starts_at, ends_at), first_doors:show_schedule_items(kind, starts_at, ends_at), companion:show_companion(hidden)'
interface NavRow { id: string; slug: string | null; title: string; date_time: string; series_id: string | null; last_end: TimedEntry[]; last_start: TimedEntry[]; first_doors: TimedEntry[]; companion: { hidden: boolean } | null }
type GoingRow = NavRow & { venue: string; place: { time_zone: string | null } | null; group: { id: string; slug: string | null; name: string; type: string | null } | null }

function readNavShows(supabase: SupabaseClient, more = '') {
  // Nothing opens for a show that is postponed or cancelled, and a festival's window runs over the days that take place.
  return supabase.from('shows').select(NAV_COLUMNS + more)
    .is('lifecycle_status', null)
    .neq('last_end.kind', 'doors').lt('last_end.ends_at', 'infinity').order('ends_at', { referencedTable: 'last_end', ascending: false }).limit(1, { referencedTable: 'last_end' })
    .neq('last_start.kind', 'doors').is('last_start.ends_at', null).lt('last_start.starts_at', 'infinity').order('starts_at', { referencedTable: 'last_start', ascending: false }).limit(1, { referencedTable: 'last_start' })
    .eq('first_doors.kind', 'doors').gt('first_doors.starts_at', '-infinity').order('starts_at', { referencedTable: 'first_doors' }).limit(1, { referencedTable: 'first_doors' })
}
type Planner = MemberIdentity & { userId: string }

/** Who last changed a show's timetable, and when (MIG-082). `by` is null when that member has since been removed. */
export interface ScheduleEdit { by: string | null; at: string }

/**
 * The last timetable change of each show (public.show_schedule_edits). It is an extra line on the page, never a reason to
 * lose the page: a failed read (or a database that does not have the table yet) leaves it out and says so in the log.
 */
async function readScheduleEdits(supabase: SupabaseClient, showIds: readonly string[]): Promise<Map<string, ScheduleEdit>> {
  const edits = new Map<string, ScheduleEdit>()
  try {
    const rows: Array<{ show_id: string; edited_by: string | null; edited_at: string }> = []
    for (const ids of idChunks([...new Set(showIds)])) {
      const { data, error } = await supabase.from('show_schedule_edits').select('show_id, edited_by, edited_at').in('show_id', ids)
      if (error) throw error
      rows.push(...(data as typeof rows))
    }
    const editors = await readAttendanceMembers(supabase, rows.map((row) => ({ user_id: row.edited_by })))
    // Only the display name goes any further: never a username, an address or a photo.
    for (const row of rows) edits.set(row.show_id, { by: row.edited_by ? editors.get(row.edited_by)?.display_name ?? null : null, at: row.edited_at })
  } catch (error) {
    console.error('Timetable edit read failed:', error instanceof Error ? error.message : 'unknown')
  }
  return edits
}

/**
 * Who has pressed "I'm Here" on each show (Live Mode, FT-0320). A mark exists only while the show's companion window is open: the
 * caller keeps them for an open window alone (openArrivals), so an arrival expires the moment the event is over without anything having to delete the row. It is a
 * momentary signal, never attendance, and nothing else reads this table. An unreadable table (a database without MIG-087) leaves
 * the marks out and says so in the log; it never loses the page.
 */
async function readArrivals(supabase: SupabaseClient, showIds: readonly string[]): Promise<Map<string, string[]>> {
  const arrivals = new Map<string, string[]>()
  try {
    for (const ids of idChunks([...new Set(showIds)])) {
      const { data, error } = await supabase.from('companion_arrivals').select('show_id, user_id').in('show_id', ids)
      if (error) throw error
      for (const row of data as Array<{ show_id: string; user_id: string }>) arrivals.set(row.show_id, [...(arrivals.get(row.show_id) ?? []), row.user_id])
    }
  } catch (error) {
    console.error('Arrival read failed:', error instanceof Error ? error.message : 'unknown')
  }
  return arrivals
}
const openArrivals = (arrivals: ReadonlyMap<string, string[]>, show: ShowWithMemberData, window: CompanionWindow, now: Date = new Date()) =>
  (goesAhead(show) && isWindowOpen(window, now) ? arrivals.get(show.id) ?? [] : [])

type PlannedSet = { user_id: string; item_id: string; created_at: string }
type Venue = { name: string; address: string | null; city: string | null; region?: string | null; country?: string | null } & Partial<VenueGuide>
interface DayRow {
  id: string
  companion: { details: string | null; hidden: boolean } | null
  schedule: Array<ScheduleItem & { picks: PlannedSet[] | null }> | null
  checklist: ChecklistRow[] | null
  lineup: Array<LineupEntry & { slot: number }> | null
  place: Venue | null
}
export interface DayInformation { details: string | null; hidden: boolean; checklist: ChecklistRow[]; lineup: LineupEntry[]; venue: Venue | null }

const byTime = (a: { created_at: string }, b: { created_at: string }) => Date.parse(a.created_at) - Date.parse(b.created_at)

/**
 * What the companion adds to each show, joined to it in one read: the day-of information, the timetable with who plans each set, the
 * viewer's own checklist, the lineup's entries and the venue. It needs only the ids, so it runs beside the shows themselves.
 */
async function readDays(supabase: SupabaseClient, viewerId: string, showIds: readonly string[]) {
  const guides = readGuideAccess(supabase)
  const rows = (await readChunks([...new Set(showIds)], async (ids) => {
    const { data, error } = await supabase.from('shows')
      .select(`id, companion:show_companion(details, hidden), schedule:show_schedule_items(${ITEM_COLUMNS}, picks:companion_set_picks(user_id, item_id, created_at)), checklist:companion_checklist_items(id, builtin, label, done, created_at), lineup:show_lineup(id, slot, billed_name, billing, set_tag, b2b_group), place:venues(name, address, city, region, country, ${VENUE_GUIDE_COLUMNS})`)
      .in('id', ids).eq('checklist.user_id', viewerId).overrideTypes<DayRow[], { merge: false }>()
    if (error) throw new Error('Could not read the event companion', { cause: error })
    return data
  })).flat()
  const access = await guides
  const schedule = rows.flatMap((row) => row.schedule ?? []).sort((a, b) => a.id < b.id ? -1 : 1)
  const days = new Map(rows.map((row): [string, DayInformation] => [row.id, {
    details: row.companion?.details ?? null, hidden: row.companion?.hidden ?? false,
    checklist: [...(row.checklist ?? [])].sort(byTime),
    lineup: [...(row.lineup ?? [])].sort((a, b) => a.slot - b.slot),
    venue: row.place && venueAsShown(row.place, access),
  }]))
  return {
    days,
    schedule: sortSchedule(schedule.map(({ picks: _picks, ...item }): ScheduleItem => { void _picks; return item })),
    // Plans count only on sets (an entry an administrator turned into doors or another entry keeps no plans).
    picks: schedule.flatMap((item) => (item.kind === 'set' ? item.picks ?? [] : [])).sort(byTime),
  }
}

/** Who plans each set: member identities by schedule item, the viewer's own picks among them. */
async function readPicks(supabase: SupabaseClient, rows: readonly PlannedSet[], viewerId: string) {
  const profiles = await readAttendanceMembers(supabase, rows)
  const planners: Record<string, Planner[]> = {}
  const mine: string[] = []
  for (const row of rows) {
    const profile = profiles.get(row.user_id)
    // A plan whose author is not readable (an account that is no longer active) is not shown.
    if (!profile) continue
    ;(planners[row.item_id] ??= []).push({ userId: row.user_id, displayName: profile.display_name, avatarUrl: trustedAvatarUrl(profile.avatar_url), username: profile.username })
    if (row.user_id === viewerId) mine.push(row.item_id)
  }
  return { planners, mine }
}

// ---- The shell -----------------------------------------------------------------------------------------------------------

/**
 * The companions the member may see in the navigation now or within the next day: a show they are Going to, or a festival
 * edition with at least one day they are Going to, whose window is open or opens soon, and that no administrator has taken
 * out of the tab. Maybe, Not going and no answer never qualify (DEC-624). The reads run with the member's session, so this
 * is also the server-side rule behind /api/companion and the companion hub.
 * A festival day is part of its festival, never a separate concert. Any failure yields no tab, never an error.
 */
export async function readCompanionNav(supabase: SupabaseClient, viewerId: string, now: Date = new Date()): Promise<CompanionNavEvent[]> {
  try {
    const { concert_day: concertDay, festival_mode: festivalMode } = await readMyFeatures(supabase)
    if (concertDay === 'off') return []
    const range = candidateStartRange(now)
    // The member's own Going shows near now, widened by FESTIVAL_REACH_DAYS so that a festival edition whose only
    // Going day is later (or earlier) in the edition still qualifies. Nothing Going means no tab.
    const reach = FESTIVAL_REACH_DAYS * 24 * 3_600_000
    const { data, error } = await readNavShows(supabase, ', venue, place:venues(time_zone), rsvps!inner(status), group:show_series(id, slug, name, type)')
      .eq('rsvps.user_id', viewerId).eq('rsvps.status', 'going')
      .gte('date_time', new Date(Date.parse(range.from) - reach).toISOString())
      .lte('date_time', new Date(Date.parse(range.to) + reach).toISOString()).order('date_time')
    if (error) throw error
    const going = (data ?? []) as unknown as GoingRow[]
    if (going.length === 0) return []
    const planning = new Set(going.map((show) => show.id))
    const [nearFrom, nearTo] = [Date.parse(range.from), Date.parse(range.to)]
    const nearShows = going.filter((show) => { const at = Date.parse(show.date_time); return at >= nearFrom && at <= nearTo })

    // Only then every day of those festivals, planned or not, once for each festival: its window runs from its first day to its last.
    const festivals = [...new Map(going.flatMap(({ group }) => (group?.type === 'festival' && festivalMode !== 'off' ? [[group.id, group] as const] : []))).values()]
    const festivalIds = new Set(festivals.map((group) => group.id))
    const days = festivals.length ? await readNavShows(supabase).in('series_id', [...festivalIds]).order('date_time') : { data: [], error: null }
    if (days.error) throw days.error
    const festivalDays = (days.data ?? []) as unknown as NavRow[]
    const concerts = nearShows.filter((show) => !show.series_id || !festivalIds.has(show.series_id))
    const entriesOf = (show: NavRow) => [...show.last_end, ...show.last_start, ...show.first_doors]
    const windowOf = (show: NavRow) => showWindow(show.date_time, entriesOf(show))
    const relevant = (window: CompanionWindow | null) => !!window
      && new Date(window.closesAt).getTime() > now.getTime() && new Date(window.opensAt).getTime() <= now.getTime() + 24 * 3_600_000

    const events: CompanionNavEvent[] = []
    for (const show of concerts) {
      if (!planning.has(show.id) || show.companion?.hidden) continue
      const window = windowOf(show)
      if (relevant(window)) events.push({ kind: 'show', id: show.id, title: show.title, href: showCompanionPath(show), startsAt: show.date_time, venue: show.venue, zone: show.place?.time_zone ?? null, ...window, launch: [launchWindow(show.date_time, entriesOf(show))] })
    }
    for (const group of festivals) {
      // One edition at a time: last year's days never stretch this year's window (lib/show-lifecycle.ts).
      for (const days of festivalEditions(festivalDays.filter((day) => day.series_id === group.id))) {
        if (!days.some((day) => planning.has(day.id))) continue
        const window = combinedWindow(days.filter((day) => !day.companion?.hidden).map(windowOf))
        // Opening the app lands on the festival only on a day the member is Going to (FT-0331), though any Going day opens the tab.
        const launch = days.filter((day) => planning.has(day.id) && !day.companion?.hidden).map((day) => launchWindow(day.date_time, entriesOf(day)))
        if (window && relevant(window)) { events.push({ kind: 'festival', id: group.id, title: group.name, href: festivalCompanionPath(group), ...window, launch }); break }
      }
    }
    return events.sort((a, b) => a.opensAt.localeCompare(b.opensAt))
  } catch (error) {
    console.error('Companion navigation read failed:', error instanceof Error ? error.message : 'unknown')
    return []
  }
}

// ---- Concert Day Mode ----------------------------------------------------------------------------------------------------

export interface ShowCompanion {
  viewerId: string
  show: ShowWithMemberData
  lineup: LineupEntry[]
  schedule: ScheduleItem[]
  planners: Record<string, Planner[]>
  myPicks: string[]
  details: string | null
  autoTab: boolean
  venue: Venue | null
  checklist: ChecklistRow[]
  window: CompanionWindow
  festival: Pick<SeriesRef, 'id' | 'slug' | 'name'> | null
  /** Who last changed the times and when; null when no change has been recorded (MIG-082). */
  scheduleEdit?: ScheduleEdit | null
  /** Members who pressed "I'm Here" (MIG-087); empty once the companion window has closed. Absent in a copy saved before V2.1.3. */
  arrivals?: string[]
}

export type CompanionRead<T> = { status: 'ok'; data: T } | { status: 'missing' } | { status: 'error' }

export async function readShowCompanion(supabase: SupabaseClient, viewerId: string, showId: string): Promise<CompanionRead<ShowCompanion>> {
  const beside = readBeside(supabase, viewerId, [showId])
  const shown = await readShow(supabase, viewerId, showId)
  if (shown.status !== 'ok') return shown
  try {
    const [companion] = await assembleShowCompanions(supabase, viewerId, [shown.show], await beside)
    return { status: 'ok', data: companion }
  } catch (error) {
    console.error('Show companion read failed:', error instanceof Error ? error.message : 'unknown')
    return { status: 'error' }
  }
}

/**
 * Concert Day Mode for several shows at once (the offline copy, FT-0275): the same answer as readShowCompanion for each
 * show, read in a fixed number of queries whatever the number of shows. Shows the member cannot read are left out. Throws
 * on a failed read: a partial answer would look complete.
 */
export async function readShowCompanions(supabase: SupabaseClient, viewerId: string, showIds: readonly string[]): Promise<ShowCompanion[]> {
  if (showIds.length === 0) return []
  const [shows, beside] = await Promise.all([readShows(supabase, viewerId, showIds, 'Could not read the shows'), readBeside(supabase, viewerId, showIds)])
  return assembleShowCompanions(supabase, viewerId, shows, beside)
}

/** Shows as the member sees them, in time order within each batch of ids. */
async function readShows(supabase: SupabaseClient, viewerId: string, showIds: readonly string[], failure: string): Promise<ShowWithMemberData[]> {
  void memberDirectory(supabase)
  return (await readChunks([...new Set(showIds)], async (chunk) => {
    const { data: rows, error } = await supabase.from('shows').select(SHOW_WITH_MEMBER_DATA)
      .eq('show_ticket_private.user_id', viewerId).in('id', chunk).order('date_time')
    if (error) throw new Error(failure, { cause: error })
    return shapeShows(supabase, (rows ?? []) as unknown as Parameters<typeof shapeShows>[1], viewerId)
  })).flat()
}

/** Everything else a companion shows about these shows. It is read beside them, so a failure is thrown only where it is awaited. */
function readBeside(supabase: SupabaseClient, viewerId: string, showIds: readonly string[]) {
  const reading = Promise.all([readDays(supabase, viewerId, showIds), readScheduleEdits(supabase, showIds), readArrivals(supabase, showIds)])
    .then(([day, scheduleEdits, arrivals]) => ({ ...day, scheduleEdits, arrivals }))
  reading.catch(() => {})
  return reading
}

async function assembleShowCompanions(supabase: SupabaseClient, viewerId: string, shows: readonly ShowWithMemberData[], { days, schedule, picks, scheduleEdits, arrivals }: Awaited<ReturnType<typeof readBeside>>): Promise<ShowCompanion[]> {
  // What somebody wants to see belongs to Festival Mode, also on a Concert Day page.
  const festivalMode = await featureStateFor(supabase, 'festival_mode')
  // Without an answer nothing is said: "nobody plans anything" would be kept as the truth, also in the copy for offline.
  if (festivalMode === null) throw new Error('Could not ask what is on')
  const { planners, mine } = festivalMode !== 'off' ? await readPicks(supabase, picks, viewerId) : { planners: {}, mine: [] as string[] }
  return shows.map((show) => {
    const items = schedule.filter((item) => item.show_id === show.id)
    const itemIds = new Set(items.map((item) => item.id))
    const day = days.get(show.id)
    const series = show.series
    const window = showWindow(show.date_time, items)
    return {
      viewerId, show, lineup: day?.lineup ?? [], schedule: items,
      planners: Object.fromEntries(Object.entries(planners).filter(([id]) => itemIds.has(id))),
      myPicks: mine.filter((id) => itemIds.has(id)),
      checklist: day?.checklist ?? [],
      details: day?.details ?? null,
      autoTab: !(day?.hidden ?? false),
      venue: day?.venue ?? null,
      window,
      festival: series && series.type === 'festival' ? { id: series.id, slug: series.slug ?? null, name: series.name } : null,
      scheduleEdit: scheduleEdits.get(show.id) ?? null,
      arrivals: openArrivals(arrivals, show, window),
    }
  })
}

// ---- Festival Mode -------------------------------------------------------------------------------------------------------

export interface FestivalDay {
  show: ShowWithMemberData
  venue: Venue | null
  schedule: ScheduleItem[]
  details: string | null
  autoTab: boolean
  window: CompanionWindow
  /** Who last changed this day's times and when; null when no change has been recorded (MIG-082). */
  scheduleEdit?: ScheduleEdit | null
  /** Members who pressed "I'm Here" for this day (MIG-087): each festival day has its own, and it expires with the day's window. */
  arrivals?: string[]
}

export interface FestivalCompanion {
  viewerId: string
  festival: SeriesRef
  days: FestivalDay[]
  planners: Record<string, Planner[]>
  myPicks: string[]
  checklist: ChecklistRow[]
  /** Over the days that take place; null when every day was postponed or cancelled. */
  window: CompanionWindow | null
  /** Administrator-written reference entries (D-06). Absent in a copy saved before they existed. */
  info?: FestivalInfoItem[]
  /** The festival's look: accent, logo, banner and stage colours (absent parts: none). */
  branding?: FestivalBranding | null
}

export async function readFestivalCompanion(supabase: SupabaseClient, viewerId: string, seriesId: string, now: Date = new Date()): Promise<CompanionRead<FestivalCompanion>> {
  try {
    void memberDirectory(supabase)
    // The group and its day starts are independent reads: one round trip of waiting, not two.
    const [{ data: group, error }, { data: starts, error: startError }] = await Promise.all([
      supabase.from('show_series').select(SERIES_COLUMNS).eq('id', seriesId).maybeSingle(),
      // The days of the current edition only (this year's, not every year's): chosen from the start instants alone.
      supabase.from('shows').select('id, date_time').eq('series_id', seriesId).order('date_time'),
    ])
    if (error) throw new Error('Could not read the festival', { cause: error })
    if (!group || (group as SeriesRef).type !== 'festival') return { status: 'missing' }
    if (startError) throw new Error('Could not read the festival days', { cause: startError })
    const edition = currentEdition((starts ?? []) as Array<{ id: string; date_time: string }>, now)
    const dayIds = edition.map((day) => day.id)
    const [shows, { days: information, schedule, picks, scheduleEdits, arrivals }, info, branding] = await Promise.all([
      readShows(supabase, viewerId, dayIds, 'Could not read the festival days'),
      readBeside(supabase, viewerId, dayIds),
      // Reference information and branding are optional: a failure to read them leaves the rest of the festival working.
      supabase.from('festival_info_items').select('id, kind, title, body, url, sort_order, created_at').eq('series_id', seriesId).order('sort_order').order('created_at').limit(INFO_ITEMS_MAX),
      readFestivalBranding(supabase, seriesId),
    ])
    const { planners, mine } = await readPicks(supabase, picks, viewerId)
    // The festival checklist belongs to this edition: it is kept on the edition's first day, so next year starts fresh.
    const checklist = shows.length ? information.get(shows[0].id)?.checklist ?? [] : []
    const days = shows.map((show) => {
      const items = schedule.filter((item) => item.show_id === show.id)
      const day = information.get(show.id)
      const window = showWindow(show.date_time, items)
      return {
        show, venue: day?.venue ?? null, schedule: items,
        details: day?.details ?? null, autoTab: !(day?.hidden ?? false),
        window,
        scheduleEdit: scheduleEdits.get(show.id) ?? null,
        arrivals: openArrivals(arrivals, show, window, now),
      }
    })
    return {
      status: 'ok',
      data: { viewerId, festival: group as SeriesRef, days, planners, myPicks: mine, checklist, window: combinedWindow(days.filter((day) => goesAhead(day.show)).map((day) => day.window)),
        info: info.error ? [] : ((info.data ?? []) as FestivalInfoItem[]).filter((item) => isFestivalInfoKind(item.kind)),
        branding: branding.error ? null : branding.data,
      },
    }
  } catch (error) {
    console.error('Festival companion read failed:', error instanceof Error ? error.message : 'unknown')
    return { status: 'error' }
  }
}
