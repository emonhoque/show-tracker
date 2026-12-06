import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasShowStarted, isAttended } from '@/lib/attendance'
import { BADGE_MAP, getBadgeImageUrl, type BadgeCategory } from '@/lib/badge-definitions'
import { memberAttendanceStats, type AttendedShowRow } from '@/lib/entity-stats'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { showYear } from '@/lib/show-calendar'

// The community member profile (Phase 6A, DEC-137), read through the viewer's own session. Every read names its
// columns explicitly. The profile is display name, photo, username and biography; shows carry only show-level fields
// (no ticket, expense or private data, and no embeds that could carry them); badges come from public.member_badges,
// which returns approved non-secret, non-financial badges with no metadata. Email, authentication data, expenses, ticket
// records, question history, secret badges and administrator data are never read here.

export const MEMBER_PROFILE_COLUMNS = 'id, display_name, avatar_url, username, bio'
const SHOW_COLUMNS = 'id, title, date_time, time_local, venue, city, venue_id'
const CHUNK = 150

export interface MemberProfileShow {
  id: string
  title: string
  date_time: string
  venue: string
  city: string
  venue_id: string | null
  year: number
}

export interface MemberProfileBadge {
  key: string
  name: string
  description: string
  category: BadgeCategory
  scopeYear: number | null
  unlockedAt: string
  imageUrl: string | null
}

export interface MemberProfileData {
  profile: { id: string; displayName: string; avatarUrl: string | null; username: string | null; bio: string | null }
  stats: ReturnType<typeof memberAttendanceStats>
  upcoming: Array<MemberProfileShow & { status: 'going' | 'maybe' }>
  history: MemberProfileShow[]
  badges: MemberProfileBadge[]
  /** A read that failed; the page says the section is unavailable instead of showing zero. */
  unavailable: Array<'shows' | 'badges'>
}

const chunks = <T,>(values: T[]) => Array.from({ length: Math.ceil(values.length / CHUNK) }, (_, i) => values.slice(i * CHUNK, (i + 1) * CHUNK))

export type MemberProfileResult = { status: 'ok'; data: MemberProfileData } | { status: 'missing' } | { status: 'error' }

export async function readMemberProfile(supabase: SupabaseClient, memberId: string, now: Date = new Date()): Promise<MemberProfileResult> {
  const { data: profile, error } = await supabase.from('profiles').select(MEMBER_PROFILE_COLUMNS).eq('id', memberId).maybeSingle()
  if (error) return { status: 'error' }
  if (!profile) return { status: 'missing' }

  const unavailable: MemberProfileData['unavailable'] = []
  let upcoming: MemberProfileData['upcoming'] = []
  let attendedRows: AttendedShowRow[] = []
  let history: MemberProfileShow[] = []

  const { data: rsvps, error: rsvpError } = await supabase
    .from('rsvps').select('show_id, status').eq('user_id', memberId).in('status', ['going', 'maybe'])
  if (rsvpError) unavailable.push('shows')
  else {
    const statusByShow = new Map((rsvps ?? []).map((row) => [row.show_id as string, row.status as 'going' | 'maybe']))
    const shows: Array<Omit<MemberProfileShow, 'year'>> = []
    let failed = false
    for (const ids of chunks([...statusByShow.keys()])) {
      const { data, error: showsError } = await supabase.from('shows').select(SHOW_COLUMNS).in('id', ids)
      if (showsError) { failed = true; break }
      shows.push(...((data ?? []) as Array<Omit<MemberProfileShow, 'year'>>))
    }
    if (failed) unavailable.push('shows')
    else {
      const withYear = (show: Omit<MemberProfileShow, 'year'>): MemberProfileShow => ({
        id: show.id, title: show.title, date_time: show.date_time, venue: show.venue, city: show.city,
        venue_id: show.venue_id ?? null, year: showYear(show.date_time),
      })
      // Upcoming plans: Going and Maybe, independent of any selected year; Not Going is never shown.
      upcoming = shows
        .filter((show) => !hasShowStarted(show.date_time, now))
        .map((show) => ({ ...withYear(show), status: statusByShow.get(show.id)! }))
        .sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time))
      const attended = shows.filter((show) => isAttended(show.date_time, statusByShow.get(show.id) ?? null, now))
      history = attended.map(withYear).sort((a, b) => Date.parse(b.date_time) - Date.parse(a.date_time))

      const lineupByShow = new Map<string, Array<{ artist_id: string | null }>>()
      for (const ids of chunks(attended.map((show) => show.id))) {
        const { data, error: lineupError } = await supabase.from('show_lineup').select('show_id, artist_id').in('show_id', ids)
        if (lineupError) { failed = true; break }
        for (const row of data ?? []) {
          const list = lineupByShow.get(row.show_id as string) ?? []
          list.push({ artist_id: (row.artist_id as string | null) ?? null })
          lineupByShow.set(row.show_id as string, list)
        }
      }
      if (failed) unavailable.push('shows')
      attendedRows = attended.map((show) => ({
        id: show.id, date_time: show.date_time, venue_id: show.venue_id ?? null, lineup: lineupByShow.get(show.id) ?? [],
      }))
    }
  }

  let badges: MemberProfileBadge[] = []
  const { data: badgeRows, error: badgeError } = await supabase.rpc('member_badges', { p_member: memberId })
  if (badgeError) unavailable.push('badges')
  else {
    badges = ((badgeRows ?? []) as Array<{ badge_key: string; scope_year: number | null; unlocked_at: string }>)
      .flatMap((row) => {
        const definition = BADGE_MAP[row.badge_key]
        if (!definition) return []
        return [{
          key: row.badge_key, name: definition.name, description: definition.description, category: definition.category,
          scopeYear: row.scope_year, unlockedAt: row.unlocked_at, imageUrl: getBadgeImageUrl(row.badge_key),
        }]
      })
      .sort((a, b) => Date.parse(b.unlockedAt) - Date.parse(a.unlockedAt))
  }

  return {
    status: 'ok',
    data: {
      profile: {
        id: profile.id, displayName: profile.display_name, avatarUrl: trustedAvatarUrl(profile.avatar_url),
        username: profile.username ?? null, bio: profile.bio ?? null,
      },
      stats: memberAttendanceStats(attendedRows),
      upcoming,
      history,
      badges,
      unavailable: [...new Set(unavailable)],
    },
  }
}
