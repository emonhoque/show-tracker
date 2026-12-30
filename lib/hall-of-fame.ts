import { format } from 'date-fns'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { normalizeSearchText } from '@/lib/search'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { zoned } from '@/lib/time'
import { performancesOf, seenPerformances, type PerformanceEntry } from '@/lib/performances'
import { festivalEditions, goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'

/*
 * Top Picks (FT-0389; `hall_of_fame` in the code and the database): up to three favorite concerts, sets, festival editions, artists, songs and
 * albums. Each list is optional, chosen by hand and kept in the member's order. Nothing here ranks, fills or reorders a list.
 *
 * What is stored (member_preferences.hall_of_fame, MIG-150, MIG-165):
 *   concert   { show }                    a show the member attended
 *   set       { show, entries, label }    the exact, sorted lineup entries of a performance the member saw (lib/performances.ts: a b2b set is one
 *                                         performance), as a Set of the Night stores it, and how it read when chosen
 *   festival  { series, show }            a Festival group and one attended day of the edition (lib/show-lifecycle.ts festivalEditions)
 *   artist    { artist } or { music }     any artist: one of the directory, or a music reference
 *   song      { music }                   a single track
 *   album     { release } or { music }    a release of the catalog, or a music reference
 * A music reference (public.music_references) is what Spotify said about something the application has no row for. The music lists are a taste:
 * they need no attendance, and nothing is followed, tracked, announced or counted because of them.
 * Others are shown only what holds when it is read (private.hall_of_fame_kept). A choice that does not hold is hidden, not lost: its member sees
 * it in the editor with the reason, and it is theirs to keep or to remove. This module turns the ids into what a page draws and lists what
 * a member may choose from; a choice it cannot find is never replaced by another.
 */

export const HALL_OF_FAME_LIMIT = 3
/** Chosen from the member's own history. */
export const LIVE_CATEGORIES = ['concerts', 'sets', 'festivals'] as const
/** Chosen from any music. */
export const MUSIC_CATEGORIES = ['artists', 'songs', 'albums'] as const
export const HALL_CATEGORIES = [...LIVE_CATEGORIES, ...MUSIC_CATEGORIES] as const
export type LiveCategory = (typeof LIVE_CATEGORIES)[number]
export type MusicCategory = (typeof MUSIC_CATEGORIES)[number]
export type HallCategory = LiveCategory | MusicCategory
export const isMusicCategory = (category: HallCategory): category is MusicCategory => (MUSIC_CATEGORIES as readonly string[]).includes(category)

export interface ConcertPick { show: string }
export interface SetPick { show: string; entries: string[] }
export interface FestivalPick { series: string; show: string }
/** `spotify` is never stored: it names something chosen just now, which the save turns into one of the others. */
export type MusicPick = { artist: string } | { release: string } | { music: string } | { spotify: string }
export type LivePick = ConcertPick | SetPick | FestivalPick
export type HallPick = LivePick | MusicPick
export interface HallPicks { concerts: ConcertPick[]; sets: SetPick[]; festivals: FestivalPick[]; artists: MusicPick[]; songs: MusicPick[]; albums: MusicPick[] }

export const EMPTY_PICKS: HallPicks = { concerts: [], sets: [], festivals: [], artists: [], songs: [], albums: [] }

export const HALL_CATEGORY_LABELS: Record<HallCategory, { title: string; one: string; empty: string }> = {
  concerts: { title: 'Concerts', one: 'concert', empty: 'No favorite concerts chosen' },
  sets: { title: 'Sets', one: 'set', empty: 'No favorite sets chosen' },
  festivals: { title: 'Festivals', one: 'festival', empty: 'No favorite festivals chosen' },
  artists: { title: 'Artists', one: 'artist', empty: 'No favorite artists chosen' },
  songs: { title: 'Songs', one: 'song', empty: 'No favorite songs chosen' },
  albums: { title: 'Albums', one: 'album', empty: 'No favorite albums chosen' },
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

/** What two choices of one list are compared by. */
export function pickKey(pick: HallPick): string {
  if ('entries' in pick) return `${pick.show}:${pick.entries.join('+')}`
  if ('series' in pick) return `${pick.series}:${pick.show}`
  if ('show' in pick) return pick.show
  const [[kind, value]] = Object.entries(pick)
  return `${kind}:${value}`
}

/** The stored value as picks: what this version cannot read is left out, a repeat keeps its first place, and each list stops at the limit. */
export function hallPicks(stored: unknown): HallPicks {
  const value = stored && typeof stored === 'object' ? stored as Record<string, unknown> : {}
  const list = <T,>(raw: unknown, read: (item: Record<string, unknown>) => T | null, key: (pick: T) => string): T[] => {
    const seen = new Set<string>()
    const out: T[] = []
    for (const item of Array.isArray(raw) ? raw : []) {
      const pick = item && typeof item === 'object' ? read(item as Record<string, unknown>) : null
      if (!pick || seen.has(key(pick))) continue
      seen.add(key(pick))
      out.push(pick)
      if (out.length === HALL_OF_FAME_LIMIT) break
    }
    return out
  }
  const music = (raw: unknown, ...kinds: ('artist' | 'release' | 'music')[]) => list(raw, (item) => {
    const kind = kinds.find((name) => isId(item[name]))
    return kind ? { [kind]: item[kind] } as MusicPick : null
  }, pickKey)
  return {
    concerts: list(value.concerts, (item) => (isId(item.show) ? { show: item.show } : null), pickKey),
    sets: list(value.sets, (item) => (isId(item.show) && Array.isArray(item.entries) && item.entries.length > 0 && item.entries.every(isId) ? { show: item.show, entries: [...item.entries].sort() } : null), pickKey),
    festivals: list(value.festivals, (item) => (isId(item.series) && isId(item.show) ? { series: item.series, show: item.show } : null), pickKey),
    artists: music(value.artists, 'artist', 'music'), songs: music(value.songs, 'music'), albums: music(value.albums, 'release', 'music'),
  }
}

/** A show as a Hall of Fame entry draws it: fields every signed-in member can already read. */
export interface HallShow {
  id: string
  slug: string | null
  title: string
  date_time: string
  venue_time_zone?: string
  venue: string
  city: string
  poster_url: string | null
}

export interface HallArtist { name: string; artistId: string | null }

export interface HallConcert { kind: 'concert'; key: string; pick: ConcertPick; show: HallShow; together?: boolean }
export interface HallSet {
  kind: 'set'
  /** The show and the entries of the performance: another partner or a split set is another key. */
  key: string
  pick: SetPick
  show: HallShow
  /** The distinct artists on stage, in lineup order. */
  artists: HallArtist[]
  /** A special set label ("Detox"), or null. */
  tag: string | null
  /** Two or more artists share the set. */
  b2b: boolean
  /** A picture for each of its artists, in lineup order, null where the reader has none: two sets of one night share a poster. */
  faces?: (string | null)[]
  /** The viewer of a profile was there too. */
  together?: boolean
}
export interface HallFestival {
  kind: 'festival'
  /** The edition: its group and its first day. */
  key: string
  pick: FestivalPick
  series: { id: string; slug: string | null; name: string; artwork_url: string | null }
  /** The first and last day of the edition, and the zone its days are dated in. */
  first: string
  last: string
  venue_time_zone?: string
  /** How many days the edition has, and how many of them the member attended (when known). */
  days: number
  attended: number | null
  /** The anchor day's poster, drawn when the group has no artwork of its own. */
  poster_url: string | null
  together?: boolean
}
/** A favorite artist, song or album. */
export interface HallMusic {
  kind: 'artist' | 'song' | 'album'
  /** Its Spotify id where it has one, so the same thing is the same choice wherever it was found. */
  key: string
  pick: MusicPick
  name: string
  /** Who a song or album is by; null for an artist. */
  by: string | null
  image: string | null
  /** The artist's page here, or the song or album on Spotify. */
  href: string | null
}
export type LiveEntry = HallConcert | HallSet | HallFestival
export type HallEntry = LiveEntry | HallMusic
export const MUSIC_KIND = { artists: 'artist', songs: 'song', albums: 'album' } as const satisfies Record<MusicCategory, HallMusic['kind']>
export const musicKey = (kind: HallMusic['kind'], id: string) => `${kind}:${id}`

/** Why a stored choice is not shown to others. */
export type HallHiddenReason = 'gone' | 'show_off' | 'not_attended' | 'lineup_changed' | 'not_seen' | 'not_festival'
/** A stored choice that does not hold now, for its member alone. */
export interface HallHidden { kind: 'hidden'; key: string; pick: HallPick; text: string; reason: HallHiddenReason }
export const HIDDEN_NOTES: Record<HallHiddenReason, string> = {
  gone: 'It was removed.',
  show_off: 'The show was postponed or cancelled. Your choice is back if it takes place after all.',
  not_attended: 'The show is no longer marked as one you went to.',
  lineup_changed: 'The lineup changed, so this set is no longer listed as you chose it.',
  not_seen: 'You no longer have this set ticked in Artists Seen.',
  not_festival: 'The show is no longer part of that festival.',
}

export interface HallOfFame {
  concerts: HallConcert[]
  sets: HallSet[]
  festivals: HallFestival[]
  artists: HallMusic[]
  songs: HallMusic[]
  albums: HallMusic[]
  /** For the member themselves: how many of their choices are hidden now. */
  hidden?: number
}
/** What the editor works on: the member's own order, hidden choices in their places. */
export type HallDraft = Record<HallCategory, (HallEntry | HallHidden)[]>
export const EMPTY_HALL: HallOfFame = { concerts: [], sets: [], festivals: [], artists: [], songs: [], albums: [] }

export const hallIsEmpty = (hall: HallOfFame) => HALL_CATEGORIES.every((category) => hall[category].length === 0)

/** The picks a Hall of Fame or a draft was drawn from, in its order: what a save sends. */
export const picksOf = (hall: HallOfFame | HallDraft): HallPicks =>
  Object.fromEntries(HALL_CATEGORIES.map((category) => [category, hall[category].map((entry) => entry.pick)])) as unknown as HallPicks

/** A saved draft as the profile shows it. */
export function shownOf(draft: HallDraft): HallOfFame {
  const shown = Object.fromEntries(HALL_CATEGORIES.map((category) => [category, draft[category].filter((entry) => entry.kind !== 'hidden')])) as unknown as HallOfFame
  return { ...shown, hidden: HALL_CATEGORIES.reduce((sum, category) => sum + draft[category].length - shown[category].length, 0) }
}

/** A show the entries are drawn from: its card fields, its lineup and its group. */
export interface HallSourceShow extends HallShow {
  series_id: string | null
  /** Postponed or cancelled: nobody went to it (FT-0293). */
  lifecycle_status?: LifecycleStatus | null
  lineup: readonly (PerformanceEntry & { id: string })[]
}

/** A Festival group with the date of every day it has, so an edition can be found (lib/show-lifecycle.ts festivalEditions). */
export interface HallSourceSeries {
  id: string
  slug: string | null
  name: string
  artwork_url: string | null
  type: string | null
  days: ReadonlyArray<{ id: string; date_time: string }>
}

const cardOf = (show: HallShow): HallShow => ({
  id: show.id, slug: show.slug, title: show.title, date_time: show.date_time, venue: show.venue, city: show.city, poster_url: show.poster_url,
  ...(show.venue_time_zone ? { venue_time_zone: show.venue_time_zone } : {}),
})

function setOf(show: HallSourceShow, performance: ReturnType<typeof performancesOf>[number]): HallSet | null {
  if (performance.entryIds.length === 0 || performance.artists.length === 0) return null
  const pick = { show: show.id, entries: [...performance.entryIds].sort() }
  return {
    kind: 'set', key: pickKey(pick), pick, show: cardOf(show),
    artists: performance.artists.map((artist) => ({ name: artist.name, artistId: artist.artistId })), tag: performance.tag, b2b: performance.b2b,
  }
}

const withFaces = (entry: HallSet, art: ReadonlyMap<string, string>): HallSet =>
  ({ ...entry, faces: entry.artists.map((artist) => (artist.artistId && art.get(artist.artistId)) || null) })

function festivalOf(series: HallSourceSeries, edition: ReadonlyArray<{ id: string; date_time: string }>, anchor: HallSourceShow, attended: ReadonlySet<string> | null): HallFestival {
  return {
    kind: 'festival', key: `${series.id}:${edition[0].id}`, pick: { series: series.id, show: anchor.id },
    series: { id: series.id, slug: series.slug, name: series.name, artwork_url: series.artwork_url },
    first: edition[0].date_time, last: edition[edition.length - 1].date_time,
    ...(anchor.venue_time_zone ? { venue_time_zone: anchor.venue_time_zone } : {}),
    days: edition.length, attended: attended ? edition.filter((day) => attended.has(day.id)).length : null, poster_url: anchor.poster_url,
  }
}

const editionOf = (series: HallSourceSeries, showId: string) => festivalEditions(series.days).find((edition) => edition.some((day) => day.id === showId)) ?? null

/**
 * The entries of a Hall of Fame, in the member's order. A show, entry or group this reader cannot find is left out. The same performance
 * or edition named twice is kept once. `music` has what each music pick names, by its key (pickKey); `artistArt` the artists' pictures, for sets. Validity (attended, seen, not recycled) is the database's: it returns only what holds.
 */
export function resolveHall(picks: HallPicks, shows: ReadonlyMap<string, HallSourceShow>, series: ReadonlyMap<string, HallSourceSeries>, attendedIds?: ReadonlySet<string>,
  music: ReadonlyMap<string, HallMusic> = new Map(), artistArt: ReadonlyMap<string, string> = new Map()): HallOfFame {
  const once = <T extends { key: string }>(entries: (T | null)[]): T[] => {
    const seen = new Set<string>()
    return entries.filter((entry): entry is T => !!entry && !seen.has(entry.key) && !!seen.add(entry.key)).slice(0, HALL_OF_FAME_LIMIT)
  }
  const named = (list: MusicPick[]) => once(list.map((pick) => music.get(pickKey(pick)) ?? null))
  return {
    artists: named(picks.artists), songs: named(picks.songs), albums: named(picks.albums),
    concerts: once(picks.concerts.map((pick) => {
      const show = shows.get(pick.show)
      return show ? { kind: 'concert' as const, key: show.id, pick: { show: show.id }, show: cardOf(show) } : null
    })),
    sets: once(picks.sets.map((pick) => {
      const show = shows.get(pick.show)
      if (!show) return null
      // Exactly the chosen performance: one that shares an entry with it (a new partner, half of a split set) is another.
      const entry = performancesOf(show.lineup).flatMap((performance) => setOf(show, performance) ?? []).find((set) => set.key === pickKey(pick))
      return entry ? withFaces(entry, artistArt) : null
    })),
    festivals: once(picks.festivals.map((pick) => {
      const group = series.get(pick.series)
      const anchor = shows.get(pick.show)
      if (!group || group.type !== 'festival' || !anchor || anchor.series_id !== group.id) return null
      const edition = editionOf(group, anchor.id)
      return edition && { ...festivalOf(group, edition, anchor, attendedIds ?? null), pick: { series: pick.series, show: pick.show } }
    })),
  }
}

/** What the editor needs to know about a show a hidden choice names: its title, and its lineup when the member went to it. */
export interface HallKnownShow { title: string; lifecycle_status?: LifecycleStatus | null; series_id: string | null; lineup: readonly (PerformanceEntry & { id: string })[] }

/**
 * The member's own list as they stored it: each choice that holds as it is drawn, and each hidden one in its place, as it read, with the reason.
 * `known` has every named show the member can still see (absent: removed), `attended` the ones they went to.
 */
export function hallDraft(stored: unknown, current: HallOfFame, known: ReadonlyMap<string, HallKnownShow>, attended: ReadonlySet<string>, series: ReadonlyMap<string, { name: string }>): HallDraft {
  const picks = hallPicks(stored)
  const labels = new Map(Object.entries((stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>).flatMap(([category, list]) =>
    category !== 'sets' || !Array.isArray(list) ? [] : list.flatMap((item) => (typeof item?.label === 'string' && Array.isArray(item.entries) ? [[pickKey(item as SetPick), item.label as string] as const] : []))))
  const reasonOf = (category: HallCategory, pick: HallPick): HallHiddenReason => {
    if (!('show' in pick)) return 'gone'
    const show = known.get(pick.show)
    if (!show) return 'gone'
    if (!goesAhead(show)) return 'show_off'
    if (!attended.has(pick.show)) return 'not_attended'
    if (category === 'festivals') return 'not_festival'
    return performancesOf(show.lineup).some((performance) => 'entries' in pick && [...performance.entryIds].sort().join() === pick.entries.join()) ? 'not_seen' : 'lineup_changed'
  }
  const textOf = (category: HallCategory, pick: HallPick): string => {
    if (!('show' in pick)) return `A favorite ${HALL_CATEGORY_LABELS[category].one}`
    const title = known.get(pick.show)?.title
    if ('entries' in pick) return [labels.get(pickKey(pick)) ?? 'A set', title].filter(Boolean).join(' at ')
    if ('series' in pick) return series.get(pick.series)?.name ?? title ?? 'A festival'
    return title ?? 'A concert'
  }
  const list = (category: HallCategory): (HallEntry | HallHidden)[] => {
    const held = new Map<string, HallEntry>(current[category].map((entry) => [pickKey(entry.pick), entry]))
    return picks[category].map((pick) => held.get(pickKey(pick))
      ?? { kind: 'hidden', key: `hidden:${pickKey(pick)}`, pick, text: textOf(category, pick), reason: reasonOf(category, pick) })
  }
  return Object.fromEntries(HALL_CATEGORIES.map((category) => [category, list(category)])) as HallDraft
}

/** One of the member's attended shows, with the entries they saw when they chose (absent: every one). */
export interface HallAttendedShow extends HallSourceShow { selected?: ReadonlySet<string> | null }

/**
 * Everything a member may choose from, newest first: every attended show, every performance they saw at one, and every edition of a
 * Festival group with an attended day (named by its first attended day). `artistArt` maps an artist to their picture. The editor lists these; the database checks the save again.
 */
export function hallCandidates(attended: readonly HallAttendedShow[], series: ReadonlyMap<string, HallSourceSeries>, artistArt: ReadonlyMap<string, string> = new Map()): HallOfFame {
  const newest = [...attended].sort((a, b) => Date.parse(b.date_time) - Date.parse(a.date_time) || a.id.localeCompare(b.id))
  const attendedIds = new Set(newest.map((show) => show.id))
  const festivals: HallFestival[] = []
  const editions = new Set<string>()
  // Oldest first, so an edition is named by the first day the member attended.
  for (const show of [...newest].reverse()) {
    const group = show.series_id ? series.get(show.series_id) : undefined
    if (!group || group.type !== 'festival') continue
    const edition = editionOf(group, show.id)
    if (!edition || editions.has(`${group.id}:${edition[0].id}`)) continue
    editions.add(`${group.id}:${edition[0].id}`)
    festivals.push(festivalOf(group, edition, show, attendedIds))
  }
  return {
    artists: [], songs: [], albums: [],
    concerts: newest.map((show) => ({ kind: 'concert' as const, key: show.id, pick: { show: show.id }, show: cardOf(show) })),
    sets: newest.flatMap((show) => seenPerformances(show.lineup, show.selected).flatMap((performance) => {
      const entry = setOf(show, performance)
      return entry ? withFaces(entry, artistArt) : []
    })),
    festivals: festivals.reverse(),
  }
}

/** The words an entry is found by: the show's title, venue and place; a set's artists and label; a festival's name. */
export function hallSearchText(entry: HallEntry): string {
  if (entry.kind === 'festival') return entry.series.name
  if (!('show' in entry)) return [entry.name, entry.by].filter(Boolean).join(' ')
  const show = [entry.show.title, entry.show.venue, entry.show.city]
  return (entry.kind === 'set' ? [...entry.artists.map((artist) => artist.name), entry.tag ?? '', ...show] : show).join(' ')
}

/** Accent- and case-insensitive: every word of the query appears in the entry (lib/search.ts). */
export function matchesHallSearch(entry: HallEntry, query: string): boolean {
  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean)
  if (terms.length === 0) return true
  const text = normalizeSearchText(hallSearchText(entry))
  return terms.every((term) => text.includes(term))
}

/**
 * An edition's dates in its own zone: "Aug 14, 2026" for one day, "Aug 14 – 16, 2026" within a month, "Aug 30 – Sep 1, 2026" across one,
 * "Dec 30, 2026 – Jan 1, 2027" across a year. Its year is the year of its first day.
 */
export function editionDates(entry: Pick<HallFestival, 'first' | 'last' | 'days' | 'venue_time_zone'>): { text: string; year: number } {
  const zone = isCalendarTimeZone(entry.venue_time_zone) ? entry.venue_time_zone : SHOW_TIME_ZONE
  const first = zoned(new Date(entry.first), zone)
  const last = zoned(new Date(entry.last), zone)
  const year = first.getFullYear()
  const sameDay = format(first, 'yyyy-MM-dd') === format(last, 'yyyy-MM-dd')
  if (entry.days <= 1 || sameDay) return { text: format(first, 'MMM d, yyyy'), year }
  if (first.getFullYear() !== last.getFullYear()) return { text: `${format(first, 'MMM d, yyyy')} – ${format(last, 'MMM d, yyyy')}`, year }
  if (first.getMonth() !== last.getMonth()) return { text: `${format(first, 'MMM d')} – ${format(last, 'MMM d, yyyy')}`, year }
  return { text: `${format(first, 'MMM d')} – ${format(last, 'd, yyyy')}`, year }
}

/** "Alpha b2b Beta (Detox)": how a set reads everywhere (lib/lineup-display.ts). */
export function hallSetName(entry: Pick<HallSet, 'artists' | 'tag'>): string {
  const names = entry.artists.map((artist) => artist.name).join(' b2b ')
  return entry.tag ? `${names} (${entry.tag})` : names
}

/** An entry's name, wherever it stands. */
export function hallTitle(entry: HallEntry): string {
  if (entry.kind === 'concert') return entry.show.title
  if (entry.kind === 'set') return hallSetName(entry)
  return entry.kind === 'festival' ? `${entry.series.name} ${editionDates(entry).year}` : entry.name
}

/** Moves the entry at `from` to `to` within one list; anything out of range leaves the list as it is. */
export function moveEntry<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list]
  const next = [...list]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}
