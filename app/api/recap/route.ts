import { NextRequest, NextResponse } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { afterAnswer } from '@/lib/after-answer'
import { evaluateAndUnlockBadges, recentEvaluations } from '@/lib/badges'
import { memberDirectory, readAll, readAttendanceMembers, readChunks, readOverrides, rsvpsByShow, logStatisticsError, type StatisticsRsvp } from '@/lib/statistics-read'
import { RECAP_SHOW_COLUMNS, splitRecapShows, type JoinedRecapShow } from '@/lib/recap-read'
import { rowRsvps } from '@/lib/show-read'
import { appYear, showYear, showYearSpan } from '@/lib/show-calendar'
import { readRecapComparison } from '@/lib/recap-comparison.server'
import { popularityByArtist, type PopularityRow } from '@/lib/popularity/order'
import {
  availableYears,
  buildLifetimeRecap,
  buildRecap,
  type RecapMemberRow,
  type RecapShowRow,
} from '@/lib/recap-stats'
import { showAttendees } from '@/lib/statistics/rules'
import { signInNotChecked } from '@/lib/auth/refusal'
import { badgesAreLookedFor } from '@/lib/feature-access.server'
import { whileOn } from '@/lib/feature-gate.server'

export type { RecapData } from '@/lib/recap-stats'

type MemberClient = Awaited<ReturnType<typeof getActiveMember>>['supabase']

/** The years with a show that started before `now`, by the show's date at its venue, as the member's session sees the shows (MIG-086). */
async function readStartedYears(supabase: MemberClient, now: Date): Promise<number[]> {
  const { data, error } = await supabase.rpc('started_show_years', { p_before: now.toISOString() })
  if (error || !Array.isArray(data)) throw new Error('Could not read the Recap years', { cause: error ?? undefined })
  return data.map(Number).filter(Number.isInteger)
}

/** The period list: the started years and the current one, newest first (as availableYears). */
const withCurrentYear = (years: readonly number[], now: Date) => [...new Set([appYear(now), ...years])].sort((a, b) => b - a)

/**
 * WS-H: the stored Spotify listeners of the artists the member's ranking can hold, for the Festival Lineup artwork only. A stored snapshot is read,
 * never a provider. A failed read leaves every artist unknown: the artwork then keeps the Recap's own order and Recap never fails.
 */
async function readPopularity(supabase: MemberClient, artistIds: readonly string[]): Promise<PopularityRow[]> {
  try {
    return (await readChunks([...new Set(artistIds)], async (part) => {
      const { data, error } = await supabase.from('artist_popularity').select('artist_id, year, spotify_listeners').in('artist_id', part)
      if (error) throw error
      return data as PopularityRow[]
    })).flat()
  } catch (error) {
    logStatisticsError('Recap popularity', error)
    return []
  }
}

/**
 * GET /api/recap?year=YYYY|all — the signed-in member's Recap for one calendar year (Phase 8), each show on its date at the venue, or for every
 * show recorded (MAINT-14).
 *
 * Reads only through the member's session (RLS applies): the period's started shows with their RSVPs, normalized lineup
 * and artist and venue identities in one joined read, then, for the shows someone attended, the artist selections and the attendees'
 * profiles (display name, username, avatar). Every read is paged and batched (no per-show query). `availableYears`
 * lists the years that have a started show, plus the current one (MIG-086 for one year). Statistics are computed in lib/recap-stats.ts.
 * Nothing financial, ticket- or badge-related is read or returned: spending comes from the owner-only
 * /api/costs/summary and badges from the owner-only /api/badges.
 */
export const GET = whileOn('recap', async function (request: NextRequest) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const now = new Date()
    const currentYear = appYear(now)
    const param = new URL(request.url).searchParams.get('year') || currentYear.toString()
    const year = param === 'all' ? param : Number(param)
    // The bounds only reject malformed input; no recorded year is excluded.
    if (year !== 'all' && !(Number.isInteger(year) && year >= 1900 && year <= currentYear)) {
      return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
    }

    // The instants a show dated in this year can start at, ended at `now`: an upcoming Going show is not attended (B-44).
    // All time has no lower bound.
    const bounds = year === 'all' ? null : showYearSpan(year)
    const windowEnd = bounds && bounds.end < now ? bounds.end : now

    // FT-0197: the earlier year's own figures for the comparison line, read beside the Recap (annual only). A failed
    // read leaves the comparison out; it never fails the Recap.
    const comparison = year === 'all' ? Promise.resolve(null) : readRecapComparison(supabase, user.id, year, now).catch((error) => {
      logStatisticsError('Recap comparison', error)
      return null
    })

    void memberDirectory(supabase)
    type Row = JoinedRecapShow & { rsvps: Array<Omit<StatisticsRsvp, 'show_id'>> | null }
    const reading = readAll<Row>((from, to) => {
      const query = supabase.from('shows').select(`${RECAP_SHOW_COLUMNS}, rsvps(id, user_id, name, status)`, { count: 'exact' }).is('lifecycle_status', null)
      const bounded = bounds ? query.gte('date_time', bounds.start.toISOString()) : query
      return bounded.lt('date_time', windowEnd.toISOString()).order('date_time').order('id').range(from, to).overrideTypes<Row[], { merge: false }>()
    }, (row) => row.id)
    // The years of every started show, for the period list, as one small read (MIG-086). All time has the shows already.
    const years = bounds ? readStartedYears(supabase, now) : null
    years?.catch(() => {}) // awaited below
    const joined = (await reading).filter((show) => year === 'all' || showYear(show.date_time, show.place?.time_zone) === year)
    const byShow = rsvpsByShow(await rowRsvps(supabase, joined))
    for (const show of joined) show.rsvps = byShow.get(show.id) ?? []
    const attended = joined.filter((show) => showAttendees(show, now).length > 0)
    const mine = attended.filter((show) => show.rsvps?.some((rsvp) => rsvp.user_id === user.id && rsvp.status === 'going'))
    const { lineup, artists, venues } = splitRecapShows(attended)
    const shows = joined.map(({ lineup: _lineup, place, series, ...show }): RecapShowRow => { void _lineup; return { ...show, venue_time_zone: place?.time_zone ?? null, festival: series?.type === 'festival' } })
    const [startedYears, overrides, members, popularity] = await Promise.all([
      years,
      readOverrides(supabase, attended.map((show) => show.id)),
      readAttendanceMembers(supabase, joined.flatMap((show) => show.rsvps ?? []).filter((rsvp) => rsvp.status === 'going')),
      readPopularity(supabase, mine.flatMap((show) => (show.lineup ?? []).flatMap((entry) => (entry.artist_id ? [entry.artist_id] : [])))),
    ])

    const input = {
      viewerId: user.id,
      now,
      shows,
      lineup,
      overrides,
      artists,
      venues,
      members: members as ReadonlyMap<string, RecapMemberRow>,
    }
    const recap = year === 'all' ? buildLifetimeRecap(input) : buildRecap({ ...input, year })
    const listeners = popularityByArtist(popularity, year)
    for (const artist of recap.personal.artists.ranking) (artist as { popularity?: number | null }).popularity = artist.artistId ? listeners.get(artist.artistId) ?? null : null

    // Once the answer is sent, the badges of the recap year are evaluated (insert-only; never revokes, B-47). All time starts
    // none: the page's own /api/badges load already evaluates every year (MAINT-14, DEC-260). Switching between years repeats
    // this request: a year an evaluation on this instance covered a minute ago is not evaluated again (every real change
    // evaluates by itself). It is asked after the answer, when the page's own evaluation is over.
    if (year !== 'all') {
      afterAnswer('Badge evaluation (recap)', async () => {
        if (!recentEvaluations.covered(user.id, year) && await badgesAreLookedFor(supabase)) await evaluateAndUnlockBadges(user.id, [year], now, 'recap')
      })
    }

    const response = NextResponse.json({
      ...recap, availableYears: startedYears ? withCurrentYear(startedYears, now) : availableYears(shows, now),
      ...(year === 'all' ? {} : { comparison: await comparison }),
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('Recap API', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
