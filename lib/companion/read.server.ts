import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { SERIES_COLUMNS } from '@/lib/series'
import { idChunks } from '@/lib/statistics-read'
import { readShow, shapeShows, SHOW_WITH_MEMBER_DATA, type ShowWithMemberData } from '@/lib/show-read'
import type { MemberIdentity, SeriesRef } from '@/lib/types'
import type { ChecklistRow } from '@/lib/companion/checklist'
import { candidateStartRange, combinedWindow, FESTIVAL_REACH_DAYS, currentEdition, festivalEditions, isWindowOpen, launchWindow, showWindow, type CompanionWindow } from '@/lib/companion/lifecycle'
import { sortSchedule, type LineupEntry, type ScheduleItem } from '@/lib/companion/schedule'
import { INFO_ITEMS_MAX, isFestivalInfoKind, type FestivalBranding, type FestivalInfoItem } from '@/lib/companion/festival-info'
import { festivalCompanionPath, showCompanionPath, type CompanionNavEvent } from '@/lib/companion/navigation'

/*
 * Everything the event companion reads (FT-0171), always through the member's own session client: row-level security
 * decides what is visible, and nothing here uses the service role. Three readers, one per consumer:
 *   readCompanionNav       the shell's conditional tab (Concert Day Mode and Festival Mode)
 *   readShowCompanion      Concert Day Mode for one show
 *   readFestivalCompanion  Festival Mode for one festival group
 */


const ITEM_COLUMNS = 'id, show_id, kind, label, entry_id, stage, starts_at, ends_at'

type ShowRow = { id: string; slug: string | null; title: string; date_time: string; venue?: string; series_id: string | null }
type Planner = MemberIdentity & { userId: string }

async function readSchedules(supabase: SupabaseClient, showIds: readonly string[]): Promise<ScheduleItem[]> {
  const items: ScheduleItem[] = []
  for (const ids of idChunks([...new Set(showIds)])) {
    const { data, error } = await supabase.from('show_schedule_items').select(ITEM_COLUMNS).in('show_id', ids).order('starts_at')
    if (error) throw new Error('Could not read the schedule', { cause: error })
    items.push(...(data as ScheduleItem[]))
  }
  return sortSchedule(items)
}

async function readCompanionRows(supabase: SupabaseClient, showIds: readonly string[]) {
  const rows = new Map<string, { details: string | null; hidden: boolean }>()
  for (const ids of idChunks([...new Set(showIds)])) {
    const { data, error } = await supabase.from('show_companion').select('show_id, details, hidden').in('show_id', ids)
    if (error) throw new Error('Could not read day-of information', { cause: error })
    for (const row of data as Array<{ show_id: string; details: string | null; hidden: boolean }>) rows.set(row.show_id, { details: row.details, hidden: row.hidden })
  }
  return rows
}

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
    const names = new Map<string, string>()
    for (const ids of idChunks([...new Set(rows.map((row) => row.edited_by).filter((id): id is string => !!id))])) {
      // Only the display name is read: never a username, an address or a photo.
      const { data } = await supabase.from('profiles').select('id, display_name').in('id', ids)
      for (const profile of (data ?? []) as Array<{ id: string; display_name: string }>) names.set(profile.id, profile.display_name)
    }
    for (const row of rows) edits.set(row.show_id, { by: row.edited_by ? names.get(row.edited_by) ?? null : null, at: row.edited_at })
  } catch (error) {
    console.error('Timetable edit read failed:', error instanceof Error ? error.message : 'unknown')
  }
  return edits
}

/**
 * Who has pressed "I'm Here" on each show (Live Mode, FT-0320). A mark exists only while the show's companion window is open: the
 * caller passes the windows, so an arrival expires the moment the event is over without anything having to delete the row. It is a
 * momentary signal, never attendance, and nothing else reads this table. An unreadable table (a database without MIG-087) leaves
 * the marks out and says so in the log; it never loses the page.
 */
async function readArrivals(supabase: SupabaseClient, windows: ReadonlyMap<string, CompanionWindow>, now: Date = new Date()): Promise<Map<string, string[]>> {
  const arrivals = new Map<string, string[]>()
  const open = [...windows].filter(([, window]) => isWindowOpen(window, now)).map(([id]) => id)
  try {
    for (const ids of idChunks(open)) {
      const { data, error } = await supabase.from('companion_arrivals').select('show_id, user_id').in('show_id', ids)
      if (error) throw error
      for (const row of data as Array<{ show_id: string; user_id: string }>) arrivals.set(row.show_id, [...(arrivals.get(row.show_id) ?? []), row.user_id])
    }
  } catch (error) {
    console.error('Arrival read failed:', error instanceof Error ? error.message : 'unknown')
  }
  return arrivals
}

/** Who plans each set: member identities by schedule item, the viewer's own picks among them. */
async function readPicks(supabase: SupabaseClient, itemIds: readonly string[], viewerId: string) {
  const rows: Array<{ user_id: string; item_id: string; created_at: string }> = []
  for (const ids of idChunks([...new Set(itemIds)])) {
    const { data, error } = await supabase.from('companion_set_picks').select('user_id, item_id, created_at').in('item_id', ids).order('created_at')
    if (error) throw new Error('Could not read planned sets', { cause: error })
    rows.push(...(data as typeof rows))
  }
  const userIds = [...new Set(rows.map((row) => row.user_id))]
  const profiles = new Map<string, { display_name: string; avatar_url: string | null; username: string | null }>()
  for (const ids of idChunks(userIds)) {
    // Only these columns are ever read, as for RSVPs (lib/rsvp-display.ts).
    const { data } = await supabase.from('profiles').select('id, display_name, avatar_url, username').in('id', ids)
    for (const profile of (data ?? []) as Array<{ id: string; display_name: string; avatar_url: string | null; username: string | null }>) profiles.set(profile.id, profile)
  }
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

async function readChecklist(supabase: SupabaseClient, viewerId: string, target: { show_id: string }): Promise<ChecklistRow[]> {
  const { data, error } = await supabase.from('companion_checklist_items').select('id, builtin, label, done, created_at')
    .eq('user_id', viewerId).eq('show_id', target.show_id).order('created_at')
  if (error) throw new Error('Could not read the checklist', { cause: error })
  return data as ChecklistRow[]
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
    const range = candidateStartRange(now)
    // One read: the member's own Going shows near now, widened by FESTIVAL_REACH_DAYS so that a festival edition whose only
    // Going day is later (or earlier) in the edition still qualifies. Nothing Going means no tab.
    const reach = FESTIVAL_REACH_DAYS * 24 * 3_600_000
    const { data: going, error } = await supabase.from('shows').select('id, slug, title, date_time, venue, series_id, rsvps!inner(status)')
      .eq('rsvps.user_id', viewerId).eq('rsvps.status', 'going')
      .gte('date_time', new Date(Date.parse(range.from) - reach).toISOString())
      .lte('date_time', new Date(Date.parse(range.to) + reach).toISOString()).order('date_time')
    if (error) throw error
    const goingShows = ((going ?? []) as ShowRow[]).map(({ id, slug, title, date_time, venue, series_id }) => ({ id, slug, title, date_time, venue, series_id }))
    if (goingShows.length === 0) return []
    const planning = new Set(goingShows.map((show) => show.id))
    const [nearFrom, nearTo] = [Date.parse(range.from), Date.parse(range.to)]
    const nearShows = goingShows.filter((show) => { const at = Date.parse(show.date_time); return at >= nearFrom && at <= nearTo })

    const seriesIds = [...new Set(goingShows.map((show) => show.series_id).filter((id): id is string => !!id))]
    let festivals: Array<{ id: string; slug: string | null; name: string }> = []
    let festivalDays: ShowRow[] = []
    if (seriesIds.length) {
      const { data: groups, error: groupError } = await supabase.from('show_series').select('id, slug, name, type').in('id', seriesIds)
      if (groupError) throw groupError
      festivals = ((groups ?? []) as Array<{ id: string; slug: string | null; name: string; type: string | null }>).filter((group) => group.type === 'festival')
      if (festivals.length) {
        // Every day of the festival, planned or not: the festival's window runs from its first day to its last.
        const { data: days, error: dayError } = await supabase.from('shows').select('id, slug, title, date_time, series_id')
          .in('series_id', festivals.map((group) => group.id)).order('date_time')
        if (dayError) throw dayError
        festivalDays = (days ?? []) as ShowRow[]
      }
    }
    const festivalIds = new Set(festivals.map((group) => group.id))
    const concerts = nearShows.filter((show) => !show.series_id || !festivalIds.has(show.series_id))
    const allIds = [...new Set([...concerts, ...festivalDays].map((show) => show.id))]
    if (allIds.length === 0) return []

    const [items, companions] = await Promise.all([readSchedules(supabase, allIds), readCompanionRows(supabase, allIds)])
    const entriesOf = (show: ShowRow) => items.filter((item) => item.show_id === show.id)
    const windowOf = (show: ShowRow) => showWindow(show.date_time, entriesOf(show))
    const relevant = (window: CompanionWindow | null) => !!window
      && new Date(window.closesAt).getTime() > now.getTime() && new Date(window.opensAt).getTime() <= now.getTime() + 24 * 3_600_000

    const events: CompanionNavEvent[] = []
    for (const show of concerts) {
      if (!planning.has(show.id) || companions.get(show.id)?.hidden) continue
      const window = windowOf(show)
      if (relevant(window)) events.push({ kind: 'show', id: show.id, title: show.title, href: showCompanionPath(show), startsAt: show.date_time, venue: show.venue, ...window, launch: [launchWindow(show.date_time, entriesOf(show))] })
    }
    for (const group of festivals) {
      // One edition at a time: last year's days never stretch this year's window (lib/companion/lifecycle.ts).
      for (const days of festivalEditions(festivalDays.filter((day) => day.series_id === group.id))) {
        if (!days.some((day) => planning.has(day.id))) continue
        const window = combinedWindow(days.filter((day) => !companions.get(day.id)?.hidden).map(windowOf))
        // Opening the app lands on the festival only on a day the member is Going to (FT-0331), though any Going day opens the tab.
        const launch = days.filter((day) => planning.has(day.id) && !companions.get(day.id)?.hidden).map((day) => launchWindow(day.date_time, entriesOf(day)))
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

type Venue = { name: string; address: string | null; city: string | null; region?: string | null; country?: string | null }

async function readVenues(supabase: SupabaseClient, ids: readonly string[]): Promise<Map<string, Venue>> {
  const venues = new Map<string, Venue>()
  for (const chunk of idChunks([...new Set(ids)])) {
    const { data } = await supabase.from('venues').select('id, name, address, city, region, country').in('id', chunk)
    for (const row of (data ?? []) as Array<Venue & { id: string }>) venues.set(row.id, { name: row.name, address: row.address, city: row.city, region: row.region, country: row.country })
  }
  return venues
}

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
  const shown = await readShow(supabase, viewerId, showId)
  if (shown.status !== 'ok') return shown
  try {
    const [companion] = await assembleShowCompanions(supabase, viewerId, [shown.show])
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
  const shows: ShowWithMemberData[] = []
  for (const chunk of idChunks([...new Set(showIds)])) {
    const { data: rows, error } = await supabase.from('shows').select(SHOW_WITH_MEMBER_DATA)
      .eq('show_ticket_private.user_id', viewerId).in('id', chunk).order('date_time')
    if (error) throw new Error('Could not read the shows', { cause: error })
    shows.push(...await shapeShows(supabase, (rows ?? []) as unknown as Parameters<typeof shapeShows>[1], viewerId))
  }
  return assembleShowCompanions(supabase, viewerId, shows)
}

async function readLineups(supabase: SupabaseClient, showIds: readonly string[]): Promise<Map<string, LineupEntry[]>> {
  const lineups = new Map<string, LineupEntry[]>()
  for (const ids of idChunks([...new Set(showIds)])) {
    const { data, error } = await supabase.from('show_lineup').select('id, show_id, slot, billed_name, billing').in('show_id', ids).order('slot')
    if (error) throw new Error('Could not read the lineup', { cause: error })
    for (const { show_id: showId, ...entry } of data as Array<LineupEntry & { show_id: string }>) {
      const list = lineups.get(showId) ?? []
      list.push(entry)
      lineups.set(showId, list)
    }
  }
  return lineups
}

async function readChecklists(supabase: SupabaseClient, viewerId: string, showIds: readonly string[]): Promise<Map<string, ChecklistRow[]>> {
  const lists = new Map<string, ChecklistRow[]>()
  for (const ids of idChunks([...new Set(showIds)])) {
    const { data, error } = await supabase.from('companion_checklist_items').select('id, show_id, builtin, label, done, created_at')
      .eq('user_id', viewerId).in('show_id', ids).order('created_at')
    if (error) throw new Error('Could not read the checklist', { cause: error })
    for (const { show_id: showId, ...row } of data as Array<ChecklistRow & { show_id: string }>) {
      const list = lists.get(showId) ?? []
      list.push(row)
      lists.set(showId, list)
    }
  }
  return lists
}

async function assembleShowCompanions(supabase: SupabaseClient, viewerId: string, shows: readonly ShowWithMemberData[]): Promise<ShowCompanion[]> {
  if (shows.length === 0) return []
  const ids = shows.map((show) => show.id)
  const [lineups, schedule, companions, checklists, venues, scheduleEdits] = await Promise.all([
    readLineups(supabase, ids),
    readSchedules(supabase, ids),
    readCompanionRows(supabase, ids),
    readChecklists(supabase, viewerId, ids),
    readVenues(supabase, shows.map((show) => show.venue_id).filter((id): id is string => !!id)),
    readScheduleEdits(supabase, ids),
  ])
  // Plans count only on sets (an entry an administrator turned into doors or another entry keeps no plans).
  const windows = new Map(shows.map((show) => [show.id, showWindow(show.date_time, schedule.filter((item) => item.show_id === show.id))] as const))
  const [{ planners, mine }, arrivals] = await Promise.all([
    readPicks(supabase, schedule.filter((item) => item.kind === 'set').map((item) => item.id), viewerId),
    readArrivals(supabase, windows),
  ])
  return shows.map((show) => {
    const items = schedule.filter((item) => item.show_id === show.id)
    const itemIds = new Set(items.map((item) => item.id))
    const companion = companions.get(show.id)
    const series = show.series
    return {
      viewerId, show, lineup: lineups.get(show.id) ?? [], schedule: items,
      planners: Object.fromEntries(Object.entries(planners).filter(([id]) => itemIds.has(id))),
      myPicks: mine.filter((id) => itemIds.has(id)),
      checklist: checklists.get(show.id) ?? [],
      details: companion?.details ?? null,
      autoTab: !(companion?.hidden ?? false),
      venue: show.venue_id ? venues.get(show.venue_id) ?? null : null,
      window: showWindow(show.date_time, items),
      festival: series && series.type === 'festival' ? { id: series.id, slug: series.slug ?? null, name: series.name } : null,
      scheduleEdit: scheduleEdits.get(show.id) ?? null,
      arrivals: arrivals.get(show.id) ?? [],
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
  window: CompanionWindow | null
  /** Administrator-written reference entries (D-06). Absent in a copy saved before they existed. */
  info?: FestivalInfoItem[]
  /** The festival's accent colour, used only inside this mode. */
  branding?: FestivalBranding | null
}

export async function readFestivalCompanion(supabase: SupabaseClient, viewerId: string, seriesId: string, now: Date = new Date()): Promise<CompanionRead<FestivalCompanion>> {
  try {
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
    const shows: ShowWithMemberData[] = []
    for (const chunk of idChunks(edition.map((day) => day.id))) {
      const { data: rows, error: showError } = await supabase.from('shows').select(SHOW_WITH_MEMBER_DATA)
        .eq('show_ticket_private.user_id', viewerId).in('id', chunk).order('date_time')
      if (showError) throw new Error('Could not read the festival days', { cause: showError })
      shows.push(...await shapeShows(supabase, (rows ?? []) as unknown as Parameters<typeof shapeShows>[1], viewerId))
    }
    const ids = shows.map((show) => show.id)
    const [schedule, companions, checklist, venues, scheduleEdits, info, branding] = await Promise.all([
      readSchedules(supabase, ids),
      readCompanionRows(supabase, ids),
      // The festival checklist belongs to this edition: it is kept on the edition's first day, so next year starts fresh.
      ids.length ? readChecklist(supabase, viewerId, { show_id: ids[0] }) : Promise.resolve([]),
      readVenues(supabase, shows.map((show) => show.venue_id).filter((id): id is string => !!id)),
      readScheduleEdits(supabase, ids),
      // Reference information and branding are optional: a failure to read them leaves the rest of the festival working.
      supabase.from('festival_info_items').select('id, kind, title, body, url, sort_order, created_at').eq('series_id', seriesId).order('sort_order').order('created_at').limit(INFO_ITEMS_MAX),
      supabase.from('festival_branding').select('accent').eq('series_id', seriesId).maybeSingle(),
    ])
    // Plans count only on sets (an entry an administrator turned into doors or another entry keeps no plans).
    const [{ planners, mine }, arrivals] = await Promise.all([
      readPicks(supabase, schedule.filter((item) => item.kind === 'set').map((item) => item.id), viewerId),
      readArrivals(supabase, new Map(shows.map((show) => [show.id, showWindow(show.date_time, schedule.filter((item) => item.show_id === show.id))] as const)), now),
    ])
    const days = shows.map((show) => {
      const items = schedule.filter((item) => item.show_id === show.id)
      return {
        show, venue: show.venue_id ? venues.get(show.venue_id) ?? null : null, schedule: items,
        details: companions.get(show.id)?.details ?? null, autoTab: !(companions.get(show.id)?.hidden ?? false),
        window: showWindow(show.date_time, items),
        scheduleEdit: scheduleEdits.get(show.id) ?? null,
        arrivals: arrivals.get(show.id) ?? [],
      }
    })
    return {
      status: 'ok',
      data: { viewerId, festival: group as SeriesRef, days, planners, myPicks: mine, checklist, window: combinedWindow(days.map((day) => day.window)),
        info: info.error ? [] : ((info.data ?? []) as FestivalInfoItem[]).filter((item) => isFestivalInfoKind(item.kind)),
        branding: branding.error ? null : (branding.data as FestivalBranding | null) ?? null,
      },
    }
  } catch (error) {
    console.error('Festival companion read failed:', error instanceof Error ? error.message : 'unknown')
    return { status: 'error' }
  }
}
