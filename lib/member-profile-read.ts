import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasShowStarted, isAttended } from '@/lib/attendance'
import { profileEntries, toAwards, type ProfileEntry } from '@/lib/achievements/present'
import { enrichEarnedSecretArtwork } from '@/lib/badges'
import { memberAttendanceStats, type AttendedShowRow } from '@/lib/entity-stats'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { idChunks as chunks, readAll, readLineups, lineupsByShow, readOverrides, logStatisticsError, readProjectedBadges } from '@/lib/statistics-read'
import { entriesSeen } from '@/lib/artist-attendance'
import { VENUE_PLACE_EMBED, showPlace, type VenuePlace } from '@/lib/place-label'
import { showYear } from '@/lib/show-calendar'

// The community member profile (Phase 6A, DEC-137), read through the viewer's own session. Every read names its
// columns explicitly. The profile is display name, photo, username, biography and optional pronouns (V2.1 Task 8); shows carry only show-level fields
// and the show poster (no ticket, expense or private data, and no embeds that could carry them); badges come from public.member_badges,
// which returns the member's earned active and superseded registry badges (never a retired or financial key, MIG-040)
// and unlocked secret badges with their display name, description and artwork (MIG-031, DEC-161), shown as the highest
// tier per track and earned years per achievement (MAINT-12). A locked secret badge has no earned row, so it is never
// returned. Email, authentication data, expenses, ticket records, question history, financial badges and
// administrator data are never read here.

export const MEMBER_PROFILE_COLUMNS = 'id, display_name, avatar_url, username, bio, pronouns'
// The group's type only (a Festival group makes a show a festival day); nothing else of the group is read here.
const SHOW_COLUMNS = `id, slug, title, date_time, time_local, venue, city, venue_id, poster_url, series:show_series(type), ${VENUE_PLACE_EMBED}`
type ShowRow = Omit<MemberProfileShow, 'year'> & { venue_place?: VenuePlace | null; series?: { type: string | null } | Array<{ type: string | null }> | null }

export interface MemberProfileShow {
  id: string
  slug?: string | null
  title: string
  date_time: string
  venue: string
  /** The place as it is written everywhere (lib/place-label.ts). */
  city: string
  venue_id: string | null
  /** The show's own poster (show-level, visible to every member on Shows); the row thumbnail (FC-048, QA-004). */
  poster_url: string | null
  year: number
}

/** An earned achievement as the community profile shows it (lib/achievements/present.ts profileEntries). */
export type MemberProfileBadge = ProfileEntry

export interface MemberProfileData {
  profile: { id: string; displayName: string; avatarUrl: string | null; username: string | null; bio: string | null; pronouns: string | null }
  stats: ReturnType<typeof memberAttendanceStats>
  upcoming: Array<MemberProfileShow & { status: 'going' | 'maybe' }>
  history: MemberProfileShow[]
  badges: MemberProfileBadge[]
  /**
   * FT-0034: the shows both the viewer and this member attended. Null on the viewer's own profile, when the viewer is
   * unknown, or when the count could not be read (the page then shows nothing rather than a wrong zero).
   */
  together: number | null
  /** A read that failed; the page says the section is unavailable instead of showing zero. */
  unavailable: Array<'shows' | 'badges'>
}

export type MemberProfileResult = { status: 'ok'; data: MemberProfileData } | { status: 'missing' } | { status: 'error' }

// FT-0034. Only what the viewer can already see: this member's attended shows (their profile history, readable by every member)
// against the viewer's own Going RSVPs on those shows (their own rows). Attended means past and Going on both sides (lib/attendance.ts);
// nothing private, financial or per-person beyond the single number is read or returned.
async function countShowsTogether(supabase: SupabaseClient, viewerId: string, attendedIds: readonly string[]): Promise<number | null> {
  try {
    let together = 0
    for (const ids of chunks([...attendedIds])) {
      const rows = await readAll<{ show_id: string }>((from, to) => supabase.from('rsvps')
        .select('show_id', { count: 'exact' }).eq('user_id', viewerId).eq('status', 'going').in('show_id', ids)
        .order('show_id').range(from, to), (row) => row.show_id)
      together += rows.length
    }
    return together
  } catch (error) {
    logStatisticsError('shows together', error)
    return null
  }
}

export async function readMemberProfile(supabase: SupabaseClient, memberId: string, now: Date = new Date(), viewerId?: string): Promise<MemberProfileResult> {
  const { data: profile, error } = await supabase.from('profiles').select(MEMBER_PROFILE_COLUMNS).eq('id', memberId).maybeSingle()
  if (error) { logStatisticsError('member profile', error); return { status: 'error' } }
  if (!profile) return { status: 'missing' }

  const unavailable: MemberProfileData['unavailable'] = []
  let upcoming: MemberProfileData['upcoming'] = []
  let attendedRows: AttendedShowRow[] = []
  let history: MemberProfileShow[] = []

  // Attendance and badges are independent, so they are read together (P9-27); each fails on its own, as before.
  const readAttendance = async () => {
    try {
      const rsvps = await readAll<{ show_id: string; status: 'going' | 'maybe' }>((from, to) => supabase
        .from('rsvps').select('show_id, status', { count: 'exact' }).eq('user_id', memberId).in('status', ['going', 'maybe'])
        .order('show_id').range(from, to), (row) => row.show_id)
      const statusByShow = new Map((rsvps ?? []).map((row) => [row.show_id as string, row.status as 'going' | 'maybe']))
      const shows: ShowRow[] = []
      for (const ids of chunks([...statusByShow.keys()])) {
        const data = await readAll<ShowRow>((from, to) => supabase.from('shows')
          .select(SHOW_COLUMNS, { count: 'exact' }).in('id', ids).order('id').range(from, to) as unknown as PromiseLike<{ data: ShowRow[] | null; error: { message: string } | null; count: number | null }>, (row) => row.id)
        if (data.length !== ids.length) throw new Error('Incomplete member history')
        shows.push(...data)
      }
      const withYear = (show: ShowRow): MemberProfileShow => ({
        id: show.id, slug: show.slug ?? null, title: show.title, date_time: show.date_time, venue: show.venue, city: showPlace(show),
        venue_id: show.venue_id ?? null, poster_url: show.poster_url ?? null, year: showYear(show.date_time),
      })
      // Upcoming plans: Going and Maybe, independent of any selected year; Not Going is never shown.
      upcoming = shows
        .filter((show) => !hasShowStarted(show.date_time, now))
        .map((show) => ({ ...withYear(show), status: statusByShow.get(show.id)! }))
        .sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time))
      const attended = shows.filter((show) => isAttended(show.date_time, statusByShow.get(show.id) ?? null, now))
      history = attended.map(withYear).sort((a, b) => Date.parse(b.date_time) - Date.parse(a.date_time))

      const attendedIds = attended.map((show) => show.id)
      const [entries, overrides] = await Promise.all([readLineups(supabase, attendedIds), readOverrides(supabase, attendedIds)])
      const lineupByShow = lineupsByShow(entries)
      attendedRows = attended.map((show) => ({
        id: show.id, date_time: show.date_time, venue_id: show.venue_id ?? null, venue: show.venue, city: show.city,
        lineup: entriesSeen(lineupByShow.get(show.id) ?? [], overrides.get(show.id)?.get(memberId)),
        allEntries: lineupByShow.get(show.id) ?? [],
        selected: overrides.get(show.id)?.get(memberId),
        festival: (Array.isArray(show.series) ? show.series[0] : show.series)?.type === 'festival',
      }))
    } catch (error) {
      logStatisticsError('member attendance', error)
      unavailable.push('shows')
      attendedRows = []
      history = []
      upcoming = []
    }
  }

  let badges: MemberProfileBadge[] = []
  const readBadges = async () => {
    try {
      const projected = await readProjectedBadges(supabase, memberId)
      badges = profileEntries(toAwards(await enrichEarnedSecretArtwork(supabase, projected)))
    } catch (error) {
      logStatisticsError('member badges', error)
      unavailable.push('badges')
    }
  }
  await Promise.all([readAttendance(), readBadges()])
  const together = viewerId && viewerId !== memberId && !unavailable.includes('shows')
    ? await countShowsTogether(supabase, viewerId, history.map((show) => show.id))
    : null

  return {
    status: 'ok',
    data: {
      profile: {
        id: profile.id, displayName: profile.display_name, avatarUrl: trustedAvatarUrl(profile.avatar_url),
        username: profile.username ?? null, bio: profile.bio ?? null, pronouns: profile.pronouns ?? null,
      },
      stats: memberAttendanceStats(attendedRows),
      upcoming,
      history,
      badges,
      together,
      // Fixed order (attendance first), whichever concurrent read failed first.
      unavailable: (['shows', 'badges'] as const).filter((section) => unavailable.includes(section)),
    },
  }
}
