import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isAhead, isAttended } from '@/lib/attendance'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { profileBadges } from '@/lib/achievements/featured'
import { profileEntries, toAwards, type ProfileEntry } from '@/lib/achievements/present'
import { enrichEarnedSecretArtwork } from '@/lib/badges'
import { memberAttendanceStats, type AttendedShowRow } from '@/lib/entity-stats'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { bySlot, LINEUP_COLUMNS, readAll, readOverrides, logStatisticsError, readProjectedBadges, type StatisticsLineupRow } from '@/lib/statistics-read'
import { entriesSeen } from '@/lib/artist-attendance'
import { readMyFeatures } from '@/lib/feature-access.server'
import { EMPTY_HALL, type HallOfFame } from '@/lib/hall-of-fame'
import { readMemberHallOfFame } from '@/lib/hall-of-fame.server'
import { artistsInCommon, type ArtistInCommon } from '@/lib/member-shared'
import { WALL_WHOLE, wallPageSize } from '@/lib/member-wall'
import { VENUE_PLACE_EMBED, showPlace, type VenuePlace } from '@/lib/place-label'
import { showYear, showYearSpan } from '@/lib/show-calendar'

// The community member profile (Phase 6A, DEC-137; redesigned in V2.2), read through the viewer's own session. Every read names its
// columns explicitly. What another member may see is the approved field list (DEC-140 and its V2.2 extension):
//   the member      name, photo, username, biography, pronouns;
//   their shows     totals, the month of the first one, Going and Maybe plans, and the shows they attended;
//   in common       which of those shows the viewer attended too, which plans the viewer has answered, and artists both have seen;
//   achievements    from public.member_badges, which returns only earned, active or superseded registry badges (never a retired or
//                   financial key, MIG-040) and unlocked secrets with their display fields (MIG-031, DEC-161);
//   Hall of Fame    from public.member_hall_of_fame: the concerts, sets and festival editions the member chose, only those that still
//                   hold (FT-0389). On their own page a member also learns how many of theirs are hidden.
// Email, authentication data, expenses, tickets, guests, question history, goals, the bucket list, the Passport, Explore progress, a
// Not Going answer of the member and administrator data are never read here. Only the viewer's own answer to a plan is returned to them.
//
// The whole history is never sent. It is read once: every show either of the two answered, with its lineup and what a card draws, is
// the one read behind the totals, the plans, what they share and the wall's first page. The poster wall then reads its shows a year,
// and a page, at a time (readWallPage).

export const MEMBER_PROFILE_COLUMNS = 'id, display_name, avatar_url, username, bio, pronouns'
const CARD_COLUMNS = `id, slug, title, date_time, venue, city, venue_id, poster_url, ${VENUE_PLACE_EMBED}, zone:venues(time_zone)`

/** Recent shared shows drawn as posters, and artists in common named; the rest are counts. */
const RECENT_TOGETHER = 4
const ARTISTS_NAMED = 6

type Answer = 'going' | 'maybe' | 'not_going'

/** A show as the profile draws it: show-level fields every member can already read. */
export interface ProfileShow {
  id: string
  slug: string | null
  title: string
  date_time: string
  /** The venue's own zone, when it has one: a show is dated there (FT-0404). */
  venue_time_zone?: string
  venue: string
  /** The place as it is written everywhere (lib/place-label.ts). */
  city: string
  venue_id: string | null
  poster_url: string | null
}

export interface ProfilePlan extends ProfileShow {
  /** The member's answer; a Not Going is never part of a profile. */
  status: 'going' | 'maybe'
  /** The viewer's own answer to the same show; null without one and on their own profile. */
  mine: Answer | null
}

export interface WallShow extends ProfileShow {
  /** The viewer attended it too. */
  together: boolean
}

export interface WallPage {
  shows: WallShow[]
  /** All shows of this year (or all shared shows), whatever the page. */
  total: number
  /** Where the next page starts; null after the last. */
  next: number | null
}

/** What the wall lists: one Eastern year of the member's attended shows, or every show attended by both. */
export type WallView = { year: number } | { together: true }

/** An earned achievement as the community profile shows it (lib/achievements/present.ts profileEntries). */
export type MemberProfileBadge = ProfileEntry

export interface SharedExperiences {
  /** Shows both attended (FT-0034). */
  count: number
  first: Pick<ProfileShow, 'title' | 'date_time' | 'venue_time_zone'> | null
  /** The latest shared shows, newest first. */
  recent: ProfileShow[]
  artists: { named: ArtistInCommon[]; total: number }
}

export interface MemberProfileData {
  profile: { id: string; displayName: string; avatarUrl: string | null; username: string | null; bio: string | null; pronouns: string | null }
  /** The viewer, drawn beside the member on shared shows. Null on the viewer's own profile. */
  viewer: { displayName: string; avatarUrl: string | null } | null
  totals: { shows: number; artists: number; venues: number; firstAttended: string | null; /** The zone of that show's venue. */ firstZone?: string | null }
  /** Going and Maybe plans, soonest first. */
  plans: ProfilePlan[]
  /** Null on the viewer's own profile, and when the shows could not be read (the page then says nothing rather than a wrong zero). */
  shared: SharedExperiences | null
  /** `more`: the latest others, or all of them when there are few. `total` counts every entry; the rest is read on request (readMemberBadges). */
  badges: { featured: MemberProfileBadge[]; more: MemberProfileBadge[]; total: number }
  wall: {
    /** Every year with an attended show, newest first. */
    years: Array<{ year: number; shows: number }>
    /** The newest year's first page; null without attended shows. */
    first: (WallPage & { year: number }) | null
  }
  /** The member's chosen favourites (FT-0389); every list empty when they chose none. */
  hallOfFame: HallOfFame
  /** A read that failed; the page says the section is unavailable instead of showing zero. */
  unavailable: Array<'shows' | 'badges' | 'hallOfFame'>
}

export type MemberProfileResult =
  | { status: 'ok'; data: MemberProfileData; /** For the server only: the established statistics, never sent to the page. */ stats: ReturnType<typeof memberAttendanceStats> }
  | { status: 'missing' }
  | { status: 'error' }

type CardRow = Omit<ProfileShow, 'slug' | 'venue_time_zone'> & { slug?: string | null; venue_place?: VenuePlace | null; zone: { time_zone: string | null } | null }
type Answered = Array<{ status: Answer }> | null
type AnsweredRow = CardRow & { lifecycle_status: LifecycleStatus | null; theirs: Answered; ours?: Answered; lineup: StatisticsLineupRow[] | null }
type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null; count: number | null }>

const toCard = (row: CardRow): ProfileShow => ({
  id: row.id, slug: row.slug ?? null, title: row.title, date_time: row.date_time, venue: row.venue, city: showPlace(row),
  ...(row.zone?.time_zone ? { venue_time_zone: row.zone.time_zone } : {}),
  venue_id: row.venue_id ?? null, poster_url: row.poster_url ?? null,
})
const newestFirst = (a: { id: string; date_time: string }, b: { id: string; date_time: string }) =>
  Date.parse(b.date_time) - Date.parse(a.date_time) || a.id.localeCompare(b.id)

/** Every show the member is Going or Maybe to, and every show the viewer answered, each once with both answers. */
const readAnswered = (supabase: SupabaseClient, memberId: string, viewerId: string | null) => readAll<AnsweredRow>((from, to) => {
  // Both joins need their own name, as in readWallPage.
  let query = supabase.from('shows')
    .select(`${CARD_COLUMNS}, lifecycle_status, theirs:rsvps(status)${viewerId ? ', ours:rsvps(status)' : ''}, lineup:show_lineup(${LINEUP_COLUMNS})`, { count: 'exact' })
    .eq('theirs.user_id', memberId).in('theirs.status', ['going', 'maybe'])
  if (viewerId) query = query.eq('ours.user_id', viewerId)
  return query.or(viewerId ? 'theirs.not.is.null,ours.not.is.null' : 'theirs.not.is.null').order('id').range(from, to) as unknown as Page<AnsweredRow>
}, (row) => row.id)

const yearOf = (row: Pick<CardRow, 'date_time' | 'zone'>) => showYear(row.date_time, row.zone?.time_zone)

/** The member's shows around New Year that the span of `year` holds but that are dated in another year at their venue: the wall is counted and read in pages, so the database leaves them out by id. */
async function neighboursOf(supabase: SupabaseClient, memberId: string, year: number): Promise<string[]> {
  const { start, end } = showYearSpan(year)
  const edge = (from: Date, days: number) => { const to = new Date(from.getTime() + days * 86_400_000); const [a, b] = from < to ? [from, to] : [to, from]; return `and(date_time.gte.${a.toISOString()},date_time.lt.${b.toISOString()})` }
  const { data, error } = await supabase.from('shows').select('id, date_time, zone:venues(time_zone), rsvps!inner(status)')
    .eq('rsvps.user_id', memberId).eq('rsvps.status', 'going').is('lifecycle_status', null).or(`${edge(start, 2)},${edge(end, -2)}`)
    .overrideTypes<Array<Pick<CardRow, 'id' | 'date_time' | 'zone'>>, { merge: false }>()
  if (error || !data) throw new Error('Could not load attended shows', { cause: error })
  return data.filter((row) => yearOf(row) !== year).map((row) => row.id)
}

/**
 * One page of the poster wall, newest first (then by id, so two shows at the same instant keep their order between pages).
 * Attended means Going to a past show that took place, on both sides for a shared show (lib/attendance.ts). Throws when a read fails.
 */
export async function readWallPage(
  supabase: SupabaseClient, memberId: string, viewerId: string | null, view: WallView, offset: number, now: Date = new Date(),
): Promise<WallPage> {
  const both = 'together' in view
  if (both && (!viewerId || viewerId === memberId)) return { shows: [], total: 0, next: null }
  // A shared show joins the answers twice. Both joins need their own name: PostgREST reads a filter on `rsvps.` as applying to every
  // join of that table that has none, which asks for a row belonging to both people and finds nothing.
  const theirs = both ? 'theirs' : 'rsvps'
  let query = supabase.from('shows')
    .select(both ? `${CARD_COLUMNS}, theirs:rsvps!inner(status), ours:rsvps!inner(status)` : `${CARD_COLUMNS}, rsvps!inner(status)`, { count: 'exact' })
    .eq(`${theirs}.user_id`, memberId).eq(`${theirs}.status`, 'going').is('lifecycle_status', null)
  if (both) query = query.eq('ours.user_id', viewerId!).eq('ours.status', 'going').lt('date_time', now.toISOString())
  else {
    const { start, end } = showYearSpan(view.year)
    query = query.gte('date_time', start.toISOString()).lt('date_time', (end < now ? end : now).toISOString())
    const strangers = await neighboursOf(supabase, memberId, view.year)
    if (strangers.length > 0) query = query.not('id', 'in', `(${strangers.join(',')})`)
  }
  const { data, error, count } = await (query.order('date_time', { ascending: false }).order('id').range(offset, offset + WALL_WHOLE - 1) as unknown as Page<CardRow>)
  // A page that starts past the end (a list that has since become shorter) is empty, not a failure.
  if (error?.code === 'PGRST103') return { shows: [], total: offset, next: null }
  if (error || !data || count === null) throw new Error('Could not load attended shows', { cause: error })

  const rows = data.slice(0, wallPageSize(count - offset))
  const shared = new Set(both ? rows.map((row) => row.id) : [])
  if (!both && viewerId && viewerId !== memberId && rows.length > 0) {
    const ids = rows.map((row) => row.id)
    const mine = await supabase.from('rsvps').select('show_id').eq('user_id', viewerId).eq('status', 'going').in('show_id', ids)
    if (mine.error) throw new Error('Could not load shared shows', { cause: mine.error })
    for (const row of mine.data ?? []) shared.add(row.show_id as string)
  }
  const reached = offset + rows.length
  return { shows: rows.map((row) => ({ ...toCard(row), together: shared.has(row.id) })), total: count, next: rows.length > 0 && reached < count ? reached : null }
}

const NOTHING = { totals: { shows: 0, artists: 0, venues: 0, firstAttended: null }, plans: [], shared: null, wall: { years: [], first: null } } satisfies
  Pick<MemberProfileData, 'totals' | 'plans' | 'shared' | 'wall'>

async function readShows(supabase: SupabaseClient, memberId: string, viewerId: string | null, now: Date) {
  const rows = await readAnswered(supabase, memberId, viewerId)
  const theirAnswer = (row: AnsweredRow) => row.theirs?.[0]?.status ?? null
  const myAnswer = (row: AnsweredRow) => row.ours?.[0]?.status ?? null
  const answered = rows.filter((row) => theirAnswer(row))
  const attendedOf = (answerOf: (row: AnsweredRow) => Answer | null) => rows.filter((row) => isAttended(row, answerOf(row), now)).sort(newestFirst)
  const attended = attendedOf(theirAnswer)
  const upcoming = answered.filter((row) => isAhead(row, now)).sort((a, b) => newestFirst(b, a))
  const myAttended = attendedOf(myAnswer)
  const mineIds = new Set(myAttended.map((row) => row.id))
  const together = attended.filter((row) => mineIds.has(row.id))
  const recent = together.slice(0, RECENT_TOGETHER)
  const oldest = together.at(-1)

  const years = new Map<number, number>()
  for (const row of attended) years.set(yearOf(row), (years.get(yearOf(row)) ?? 0) + 1)
  const newestYear = attended[0] ? yearOf(attended[0]) : null

  // The wall's first page is its newest year, from the same rows (as readWallPage answers it).
  const newest = newestYear === null ? [] : attended.filter((row) => yearOf(row) === newestYear)
  const first = newest.slice(0, wallPageSize(newest.length))

  const seenShows = [...new Map([...attended, ...myAttended].map((row) => [row.id, row])).values()]
  const overrides = await readOverrides(supabase, seenShows.map((row) => row.id))
  const lineups = new Map(seenShows.map((row) => [row.id, [...(row.lineup ?? [])].sort(bySlot)]))
  // What a member saw at a show is their own artist selection, never the whole lineup by assumption (lib/artist-attendance.ts).
  const seenBy = (userId: string, rows: readonly AnsweredRow[]) => rows.map((row) => ({
    lineup: entriesSeen(lineups.get(row.id) ?? [], overrides.get(row.id)?.get(userId)),
  }))
  const seen = seenBy(memberId, attended)
  const stats = memberAttendanceStats(attended.map((row, index): AttendedShowRow => ({
    id: row.id, date_time: row.date_time, venue_time_zone: row.zone?.time_zone ?? null, venue_id: row.venue_id ?? null, venue: row.venue, city: row.city,
    lineup: seen[index].lineup, allEntries: lineups.get(row.id) ?? [], selected: overrides.get(row.id)?.get(memberId),
  })))
  const common = viewerId ? artistsInCommon(seen, seenBy(viewerId, myAttended)) : []

  return {
    stats,
    totals: { shows: stats.allTime.shows, artists: stats.allTime.uniqueArtists, venues: stats.allTime.uniqueVenues, firstAttended: attended.at(-1)?.date_time ?? null, firstZone: attended.at(-1)?.zone?.time_zone ?? null },
    plans: upcoming.map((row): ProfilePlan => ({ ...toCard(row), status: theirAnswer(row) as 'going' | 'maybe', mine: myAnswer(row) })),
    shared: viewerId ? {
      count: together.length,
      first: oldest ? { title: oldest.title, date_time: oldest.date_time, ...(oldest.zone?.time_zone ? { venue_time_zone: oldest.zone.time_zone } : {}) } : null,
      recent: recent.map(toCard),
      artists: { named: common.slice(0, ARTISTS_NAMED), total: common.length },
    } : null,
    wall: {
      years: [...years].sort(([a], [b]) => b - a).map(([year, shows]) => ({ year, shows })),
      first: newestYear === null ? null : {
        year: newestYear, shows: first.map((row) => ({ ...toCard(row), together: mineIds.has(row.id) })),
        total: newest.length, next: first.length < newest.length ? first.length : null,
      },
    },
  }
}

/** Every earned achievement a member's profile may show, newest first: the same projection and grouping for the page and for the full list. */
export const readMemberBadges = async (supabase: SupabaseClient, memberId: string): Promise<MemberProfileBadge[]> =>
  profileEntries(toAwards(await enrichEarnedSecretArtwork(supabase, await readProjectedBadges(supabase, memberId))))

export async function readMemberProfile(supabase: SupabaseClient, memberId: string, now: Date = new Date(), viewer?: string): Promise<MemberProfileResult> {
  const viewerId = viewer && viewer !== memberId ? viewer : null
  const readPeople = () => supabase.from('profiles').select(MEMBER_PROFILE_COLUMNS).in('id', viewerId ? [memberId, viewerId] : [memberId])

  // What is off for whoever looks (Access Management) is not read, and the page says nothing of it.
  const on = await readMyFeatures(supabase)
  // The four are independent, so they are read together; shows, badges and the Hall of Fame each fail on their own.
  const [people, shows, badges, fame] = await Promise.all([
    readPeople(),
    readShows(supabase, memberId, viewerId, now).catch((error) => { logStatisticsError('member attendance', error); return null }),
    on.badges === 'off' ? [] : readMemberBadges(supabase, memberId).catch((error) => { logStatisticsError('member badges', error); return null }),
    on.top_picks === 'off' ? EMPTY_HALL : readMemberHallOfFame(supabase, memberId, now, viewer).catch((error) => { logStatisticsError('member hall of fame', error); return null }),
  ])
  if (people.error) { logStatisticsError('member profile', people.error); return { status: 'error' } }
  const profile = people.data?.find((row) => row.id === memberId)
  if (!profile) return { status: 'missing' }
  const me = viewerId ? people.data?.find((row) => row.id === viewerId) : null

  const { stats, ...sections } = shows ?? { ...NOTHING, stats: memberAttendanceStats([]) }
  return {
    status: 'ok',
    stats,
    data: {
      profile: {
        id: profile.id, displayName: profile.display_name, avatarUrl: trustedAvatarUrl(profile.avatar_url),
        username: profile.username ?? null, bio: profile.bio ?? null, pronouns: profile.pronouns ?? null,
      },
      viewer: me ? { displayName: me.display_name, avatarUrl: trustedAvatarUrl(me.avatar_url) } : null,
      ...sections,
      badges: profileBadges(badges ?? []),
      hallOfFame: fame ?? EMPTY_HALL,
      unavailable: [...(shows ? [] : ['shows' as const]), ...(badges ? [] : ['badges' as const]), ...(fame ? [] : ['hallOfFame' as const])],
    },
  }
}
