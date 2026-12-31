import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasShowStarted } from '@/lib/attendance'
import {
  EMPTY_HALL, EMPTY_PICKS, HALL_CATEGORIES, LIVE_CATEGORIES, hallCandidates, hallDraft, hallPicks, resolveHall,
  pickKey, type HallAttendedShow, type HallDraft, type HallMusic, type HallOfFame, type HallPicks, type HallSourceSeries, type HallSourceShow,
} from '@/lib/hall-of-fame'
import { readMusicPicks, readReleasesOf, type MusicResults } from '@/lib/music-picks.server'
import { showPlace, VENUE_PLACE_EMBED, type VenuePlace } from '@/lib/place-label'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { bySlot, idChunks, LINEUP_COLUMNS, readAll, readGoingShows, readOwnOverrides, type StatisticsLineupRow } from '@/lib/statistics-read'

// The Hall of Fame (FT-0389) read on the caller's own session. Every read names its columns. A member's choices come from the database
// already checked (public.member_hall_of_fame leaves out anything not attended, seen or live); this file only reads what the page
// draws: the shows, their lineups, the days of a festival's group and the music picks (lib/music-picks.server.ts), all of which every signed-in
// member can already read.

const SHOW_COLUMNS = `id, slug, title, date_time, lifecycle_status, venue, city, poster_url, series_id, ${VENUE_PLACE_EMBED}, zone:venues(time_zone), lineup:show_lineup(${LINEUP_COLUMNS})`

type ShowRow = {
  id: string; slug: string | null; title: string; date_time: string; lifecycle_status: LifecycleStatus | null; venue: string; city: string | null; poster_url: string | null; series_id: string | null
  venue_place?: VenuePlace | null; zone: { time_zone: string | null } | null; lineup: StatisticsLineupRow[] | null
}

const sourceOf = (row: ShowRow): HallSourceShow => ({
  id: row.id, slug: row.slug ?? null, title: row.title, date_time: row.date_time, venue: row.venue, city: showPlace(row), poster_url: row.poster_url ?? null,
  ...(row.zone?.time_zone ? { venue_time_zone: row.zone.time_zone } : {}),
  series_id: row.series_id ?? null, lifecycle_status: row.lifecycle_status ?? null, lineup: [...(row.lineup ?? [])].sort(bySlot),
})

async function readShows(supabase: SupabaseClient, ids: readonly string[]): Promise<Map<string, HallSourceShow>> {
  const shows = new Map<string, HallSourceShow>()
  for (const chunk of idChunks([...new Set(ids)])) {
    const { data, error } = await supabase.from('shows').select(SHOW_COLUMNS).in('id', chunk).overrideTypes<ShowRow[], { merge: false }>()
    if (error) throw new Error('Could not load the Hall of Fame shows', { cause: error })
    for (const row of data ?? []) shows.set(row.id, sourceOf(row))
  }
  return shows
}

/** Festival groups with the date of each day that took or takes place: an edition is found from them (festivalEditions), a cancelled day is none of it. */
async function readSeries(supabase: SupabaseClient, ids: readonly string[]): Promise<Map<string, HallSourceSeries>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const [groups, days] = await Promise.all([
    supabase.from('show_series').select('id, slug, name, artwork_url, type').in('id', unique),
    readAll<{ id: string; date_time: string; series_id: string }>((from, to) => supabase.from('shows')
      .select('id, date_time, series_id', { count: 'exact' }).in('series_id', unique).is('lifecycle_status', null).order('date_time').order('id').range(from, to), (row) => row.id),
  ])
  if (groups.error) throw new Error('Could not load the Hall of Fame festivals', { cause: groups.error })
  return new Map((groups.data ?? []).map((group) => [group.id as string, {
    id: group.id as string, slug: (group.slug as string | null) ?? null, name: group.name as string, artwork_url: (group.artwork_url as string | null) ?? null,
    type: (group.type as string | null) ?? null, days: days.filter((day) => day.series_id === group.id).map(({ id, date_time }) => ({ id, date_time })),
  }]))
}

/** The checked choices of a member, or null when the caller may not see them (not a member, or the function is not deployed yet). */
async function readKeptPicks(supabase: SupabaseClient, memberId: string): Promise<HallPicks | null> {
  const { data, error } = await supabase.rpc('member_hall_of_fame', { p_member: memberId })
  if (error) {
    // Before the migration the function is not there: no Hall of Fame, rather than a broken profile.
    if (error.code === 'PGRST202' || error.code === '42883') return null
    throw new Error('Could not load the Hall of Fame', { cause: error })
  }
  return data ? hallPicks(data) : null
}

/** The member's own stored value, exactly as kept: a save sends it back, so that it never writes over a newer list. */
async function readStored(supabase: SupabaseClient, userId: string): Promise<unknown> {
  const { data, error } = await supabase.from('member_preferences').select('hall_of_fame').eq('user_id', userId).maybeSingle()
  // Before the migration the column is not there.
  if (error && error.code !== '42703') throw new Error('Could not load your Hall of Fame', { cause: error })
  return (data as { hall_of_fame?: unknown } | null)?.hall_of_fame ?? {}
}

/** Pictures of artists, by artist. Decoration: without them a set shows its show's poster. */
async function readArtistArt(supabase: SupabaseClient, ids: readonly string[]): Promise<Map<string, string>> {
  const art = new Map<string, string>()
  const chunks = await Promise.all(idChunks([...new Set(ids)]).map((chunk) => supabase.from('artists').select('id, image_url').in('id', chunk)))
  for (const { data } of chunks) for (const row of data ?? []) if (row.image_url) art.set(row.id as string, row.image_url as string)
  return art
}

/** Artists of the member's history, as a choice draws them. */
async function readArtists(supabase: SupabaseClient, ids: readonly string[]): Promise<HallMusic[]> {
  return [...(await readMusicPicks(supabase, { artists: [...new Set(ids)].map((artist) => ({ artist })), songs: [], albums: [] })).values()]
}

const count = (value: HallPicks | HallOfFame) => HALL_CATEGORIES.reduce((sum, category) => sum + value[category].length, 0)
const showIdsOf = (picks: HallPicks) => LIVE_CATEGORIES.flatMap((category) => picks[category].map((pick) => pick.show))

/** Which of these shows a member answered Going to. */
async function readGoing(supabase: SupabaseClient, userId: string, showIds: readonly string[]): Promise<Set<string>> {
  const chunks = await Promise.all(idChunks([...new Set(showIds)]).map((chunk) => supabase.from('rsvps').select('show_id').eq('user_id', userId).eq('status', 'going').in('show_id', chunk)))
  const failed = chunks.find((chunk) => chunk.error)
  if (failed) throw failed.error
  return new Set(chunks.flatMap((chunk) => (chunk.data ?? []).map((row) => row.show_id as string)))
}

/**
 * A member's Top Picks as another signed-in member sees them. Empty without choices; for a festival edition, how many of its days the member
 * attended is counted from their Going answers to its past days. On the member's own page (`viewerId` is the member) it also says how many choices are
 * hidden; for someone else it marks the nights the viewer was at too.
 */
export async function readMemberHallOfFame(supabase: SupabaseClient, memberId: string, now: Date = new Date(), viewerId?: string): Promise<HallOfFame> {
  const own = viewerId === memberId
  const [picks, stored] = await Promise.all([readKeptPicks(supabase, memberId), own ? readStored(supabase, memberId) : null])
  const hidden = own && picks ? { hidden: count(hallPicks(stored)) - count(picks) } : {}
  if (!picks || count(picks) === 0) return { ...EMPTY_HALL, ...hidden }
  const [shows, series, music, mine] = await Promise.all([
    readShows(supabase, showIdsOf(picks)), readSeries(supabase, picks.festivals.map((pick) => pick.series)), readMusicPicks(supabase, picks),
    // Decoration: without it no night is marked.
    viewerId && !own ? readGoing(supabase, viewerId, showIdsOf(picks)).catch(() => null) : null,
  ])
  const setArtists = picks.sets.flatMap((pick) => (shows.get(pick.show)?.lineup ?? []).flatMap((entry) => (entry.artist_id && pick.entries.includes(entry.id) ? [entry.artist_id] : [])))
  const editionDays = [...series.values()].flatMap((group) => group.days.filter((day) => hasShowStarted(day.date_time, now)).map((day) => day.id))
  const [attended, art] = await Promise.all([
    editionDays.length > 0 ? readGoing(supabase, memberId, editionDays).catch(() => undefined) : undefined,
    readArtistArt(supabase, setArtists),
  ])
  const hall = resolveHall(picks, shows, series, attended, music, art)
  if (mine) for (const entry of [...hall.concerts, ...hall.sets, ...hall.festivals]) if (mine.has(entry.pick.show)) entry.together = true
  return { ...hall, ...hidden }
}

export interface HallEditorData {
  /** The stored value the editor started from; a save sends it back (public.set_my_hall_of_fame p_expected). */
  stored: unknown
  /** The member's choices in their order, hidden ones in their places with the reason. */
  draft: HallDraft
  /** Everything they may choose from their own history, newest first; for artists, the ones they have seen (any other is found by searching). */
  candidates: HallOfFame
  /** The newest releases of those artists, before anything is searched. */
  releases: Record<'songs' | 'albums', MusicResults>
}

/**
 * The editor's data for the signed-in member: their stored choices and every candidate from their own attended history (Going, started),
 * with the performances they saw by their own artist selection (lib/performances.ts seenPerformances).
 */
export async function readHallOfFameEditor(supabase: SupabaseClient, userId: string, now: Date = new Date()): Promise<HallEditorData> {
  const going = readGoingShows(supabase, userId)
  const [all, stored, kept, overrides] = await Promise.all([going, readStored(supabase, userId), readKeptPicks(supabase, userId), readOwnOverrides(supabase, userId, going, now)])
  const picks = hallPicks(stored)
  const attended = all.filter((show) => hasShowStarted(show.date_time, now))
  const attendedIds = new Set(attended.map((show) => show.id))
  const festivalIds = attended.flatMap((show) => (show.series?.type === 'festival' && show.series_id ? [show.series_id] : []))
  const artistIds = attended.flatMap((show) => show.lineup.flatMap((entry) => (entry.artist_id ? [entry.artist_id] : [])))
  const [series, knownArtists, elsewhere, music, releases] = await Promise.all([
    readSeries(supabase, [...festivalIds, ...picks.festivals.map((pick) => pick.series)]),
    readArtists(supabase, artistIds),
    // Shows a hidden choice names that are not in the member's history now.
    readShows(supabase, showIdsOf(picks).filter((id) => !attendedIds.has(id))),
    readMusicPicks(supabase, kept ?? EMPTY_PICKS),
    readReleasesOf(supabase, artistIds),
  ])
  const art = new Map(knownArtists.flatMap((artist) => ('artist' in artist.pick && artist.image ? [[artist.pick.artist, artist.image] as const] : [])))
  const sources: HallAttendedShow[] = attended.map((show) => ({
    id: show.id, slug: show.slug ?? null, title: show.title, date_time: show.date_time, venue: show.venue ?? '',
    city: show.place ? showPlace({ city: show.city, venue_place: { region: show.place.region, country: show.place.country } }) : (show.city ?? ''),
    poster_url: show.poster_url ?? null, ...(show.place?.time_zone ? { venue_time_zone: show.place.time_zone } : {}),
    series_id: show.series_id ?? null, lineup: show.lineup, selected: overrides.get(show.id) ?? null,
  }))
  const byId = new Map(sources.map((show) => [show.id, show]))
  const current = resolveHall(kept ?? EMPTY_PICKS, byId, series, attendedIds, music, art)
  const candidates = hallCandidates(sources, series, art)
  // The artists of the sets they saw, latest first.
  const seen = new Set(candidates.sets.flatMap((set) => set.artists.flatMap((artist) => (artist.artistId ? [artist.artistId] : []))))
  const artists = new Map(knownArtists.map((artist) => [pickKey(artist.pick), artist]))
  return {
    stored, draft: hallDraft(stored, current, new Map([...elsewhere, ...byId]), attendedIds, series), releases,
    candidates: { ...candidates, artists: [...seen].flatMap((artist) => artists.get(pickKey({ artist })) ?? []) },
  }
}
