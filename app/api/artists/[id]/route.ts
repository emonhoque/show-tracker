import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { ARTIST_IDENTITY_COLUMNS, entityWriteError } from '@/lib/entities'
import { artistPatchSchema } from '@/lib/entity-schemas'
import { billingBreakdown, entityShowStats } from '@/lib/entity-stats'
import { bySlot, memberDirectory, readAll, readOverrides, rsvpsByShow } from '@/lib/statistics-read'
import { rowRsvps, SHOW_WITH_MEMBER_DATA, shapeShows, type ShowRow } from '@/lib/show-read'
import { isAttended } from '@/lib/attendance'
import { goesAhead, type LifecycleStatus, type ShowLifecycle } from '@/lib/show-lifecycle'
import { featureStateFor } from '@/lib/feature-access.server'
import { GOAL_COLUMNS } from '@/lib/goals.server'
import { goalProgress, periodState, type AttendedFact, type GoalRow } from '@/lib/goals'
import { showDay, appDay } from '@/lib/show-calendar'
import { artistSetCounts, sawArtistAtShow, type PerformanceEntry } from '@/lib/performances'
import { withReleaseCredits } from '@/lib/release-credits'
import { ARTIST_RELEASES_MAX, ARTIST_RELEASES_SINCE } from '@/lib/artist-releases'
import type { Release } from '@/lib/types'
import { signInNotChecked } from '@/lib/auth/refusal'

// One artist identity (DEC-137). Members edit identities through their own session (RLS and column grants decide);
// deleting needs the right to merge artists, and only an identity nothing references goes, decided by public.delete_unused_artist
// in the database, never by this route.

async function readId(params: Promise<{ id: string }>) {
  const parsed = uuidParam.safeParse((await params).id)
  return parsed.success ? parsed.data : null
}

/**
 * The artist page (/artists/[uuid]): the identity, its shows with the member's own data, community and personal
 * statistics over those shows, billing counts and the recent releases. Everything is read through the member's session.
 */
export const GET = memberGet(async ({ supabase, user }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })

    void memberDirectory(supabase)
    // The identity, its show history and its releases are independent reads, so they run together (P9-27).
    const readHistory = async () => {
      // The shows are found by the artist's own entries, and bring them, with the other entries of every back-to-back set on the
      // same night, so a joint set is whole (V2.1 Task 6).
      type Entry = PerformanceEntry & { id: string; show_id: string; slot: number; billing: string | null }
      type Played = ShowRow & { played: Entry[]; grouped: Entry[] | null }
      const entry = 'id, show_id, slot, billing, artist_id, billed_name, set_tag, b2b_group'
      const found = await readAll<Played>((from, to) => supabase.from('shows')
        .select(`${SHOW_WITH_MEMBER_DATA}, played:show_lineup!inner(${entry}), grouped:show_lineup(${entry})`, { count: 'exact' }).eq('show_ticket_private.user_id', user.id)
        .eq('played.artist_id', id).not('grouped.b2b_group', 'is', null)
        .order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: Played[] | null; error: { message: string } | null; count: number | null }>, (row) => row.id)
      const lineup = found.flatMap(({ played }) => [...played].sort(bySlot))
      const grouped = found.flatMap(({ played, grouped: sets }) => (played.some((row) => row.b2b_group != null) ? [...(sets ?? [])].sort(bySlot) : []))
      const rows = found.map(({ played: _played, grouped: _grouped, ...show }) => { void _played; void _grouped; return show as ShowRow })
      const [rsvps, overrides] = await Promise.all([rowRsvps(supabase, rows), readOverrides(supabase, rows.map((show) => show.id))])
      return { lineup, grouped, rows, rsvps, overrides }
    }

    // The latest releases this identity recorded or is credited on by exact Spotify ID, so a collaboration is on every
    // credited artist's page whichever artist's refresh stored it (MAINT-15 part D, MIG-041). Chosen by count, newest
    // first, whatever their age; the page shows five and expands to ten. Stored records only, no music-service request.
    const readReleases = async () => {
      const { data: releases, error: releasesError } = await supabase
        .rpc('artist_releases', { p_artist: id, p_since: ARTIST_RELEASES_SINCE })
        .order('release_date', { ascending: false })
        .order('id', { ascending: true })
        .limit(ARTIST_RELEASES_MAX)
      if (releasesError) console.error('Error reading artist releases:', releasesError)
      return { releasesError, credited: releasesError ? [] : await withReleaseCredits(supabase, (releases ?? []) as Release[]) }
    }

    // The viewer's own goals for this artist (FT-0201). The page works without them, so a failed read only leaves the line out.
    const readGoals = async (): Promise<GoalRow[]> => {
      const state = await featureStateFor(supabase, 'goals')
      if (state === null || state === 'off') return []
      const { data: goals, error: goalsError } = await supabase.from('member_goals').select(GOAL_COLUMNS)
        .eq('user_id', user.id).eq('kind', 'artist').eq('artist_id', id).order('created_at').order('id')
      if (goalsError) console.error('Error reading artist goals:', goalsError)
      return goalsError ? [] : (goals ?? []) as GoalRow[]
    }

    const [{ data: artist, error }, { lineup, grouped, rows, rsvps, overrides }, { releasesError, credited }, goalRows] = await Promise.all([
      supabase.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', id).maybeSingle(),
      readHistory(),
      readReleases(),
      readGoals(),
    ])
    if (error) {
      console.error('Error reading artist:', error)
      return NextResponse.json({ error: 'Could not load artist' }, { status: 500 })
    }
    if (!artist) return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
    const byShow = rsvpsByShow(rsvps)

    // An attendance counts for this artist only when that member saw them; a claimed member is counted once (B-81).
    const ownByShow = new Map<string, PerformanceEntry[]>()
    for (const row of lineup) ownByShow.set(row.show_id, [...(ownByShow.get(row.show_id) ?? []), row])
    const groupedByShow = new Map<string, PerformanceEntry[]>()
    for (const row of grouped) groupedByShow.set(row.show_id, [...(groupedByShow.get(row.show_id) ?? []), row])
    const saw = (showId: string, userId: string | null) =>
      sawArtistAtShow(ownByShow.get(showId) ?? [], groupedByShow.get(showId) ?? [], userId ? overrides.get(showId)?.get(userId) : undefined)
    const counted = rows.map((show) => ({ ...show, rsvps: byShow.get(show.id) ?? [] }))
    // What the artist was billed for at a show that never took place says nothing about the artist's shows (FT-0293).
    const off = new Set(rows.filter((show) => !goesAhead(show as { lifecycle_status?: LifecycleStatus | null })).map((show) => show.id))
    const now = new Date()
    const stats = entityShowStats(counted as unknown as Parameters<typeof entityShowStats>[0], user.id, now, true, saw)
    // The viewer's sets by this artist: the artist's own entries plus the other entries of its back-to-back sets, over the
    // shows the viewer attended (the same counting engine as Home, profiles and Recap).
    const mineAttended = rows.filter((show) => isAttended(show as unknown as ShowLifecycle, (byShow.get(show.id) ?? []).find((rsvp) => rsvp.user_id === user.id)?.status ?? null, now))
    const sets = artistSetCounts(mineAttended.map((show) => {
      const own = ownByShow.get(show.id) ?? []
      const ids = new Set(own.map((entry) => entry.id))
      return { id: show.id, lineup: [...own, ...(groupedByShow.get(show.id) ?? []).filter((entry) => !ids.has(entry.id as string))], selected: overrides.get(show.id)?.get(user.id) }
    }), `artist:${id}`)
    stats.personal.sets = sets
    const shapedShows = await shapeShows(supabase, rows as unknown as Parameters<typeof shapeShows>[1], user.id, rsvps)
    // The viewer's own "Seen by me" flag (MAINT-15 part B): a past Going show whose Artists Seen includes this artist
    // (default: every billed artist), the same rule as the personal figures; false for a show attended without seeing the
    // artist, absent for any other. Nobody else's selection is sent.
    const attendedByMe = new Set(mineAttended.map((show) => show.id))
    const shows = shapedShows.map((show) => (attendedByMe.has(show.id) ? { ...show, seenByMe: saw(show.id, user.id) } : show))
    // Progress of the running goals, counted by the Goals rules over exactly those shows (lib/goals.ts).
    const today = appDay(now)
    const facts: AttendedFact[] = shows.flatMap((show) => ('seenByMe' in show && show.seenByMe
      ? [{ id: show.id, day: showDay(show.date_time, show.venue_time_zone), startsAt: show.date_time, venue: null, city: null, festival: null, artists: [`artist:${id}`], artistIds: [id] }] : []))
    const goals = goalRows.filter((goal) => periodState(goal, today) === 'active').map((goal) => {
      const { current, reached } = goalProgress(goal, { facts, bucketList: new Map() })
      return { id: goal.id, target: goal.target, period_kind: goal.period_kind, period_start: goal.period_start, period_end: goal.period_end, current, reached }
    })
    return NextResponse.json({
      artist,
      stats,
      billing: billingBreakdown(lineup.filter((entry) => !off.has(entry.show_id))),
      shows,
      goals,
      releases: credited,
      releasesUnavailable: Boolean(releasesError),
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/artists/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })

    // WP-02 (B-91): a Spotify profile is never written here. Linking one to an existing artist is the administrator's
    // linking function (POST /api/artists/[id]/spotify); a new identity from a Spotify profile goes through the identity
    // guard. A request that names the fields is refused, not quietly ignored.
    const body = await request.json().catch(() => null)
    if (body && typeof body === 'object' && ('spotify_id' in body || 'spotify_url' in body)) {
      return NextResponse.json({ error: 'An artist\'s Spotify profile is linked by an administrator, not edited here.' }, { status: 400 })
    }
    const parsed = artistPatchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const patch: Record<string, string | null> = { ...parsed.data }

    const { data, error } = await supabase
      .from('artists')
      .update(patch)
      .eq('id', id)
      .select(ARTIST_IDENTITY_COLUMNS)
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Another artist already uses that Spotify profile.' }, { status: 409 })
      if (error.code === '23514') return NextResponse.json({ error: 'A tracked artist needs a Spotify profile. Stop tracking it first.' }, { status: 400 })
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error updating artist:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
    return NextResponse.json({ artist: data[0] })
  } catch (error) {
    console.error('Error in PATCH /api/artists/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })

    const { error } = await supabase.rpc('delete_unused_artist', { p_artist_id: id })
    if (error) {
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error deleting artist:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    return NextResponse.json({ message: 'Artist deleted' })
  } catch (error) {
    console.error('Error in DELETE /api/artists/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
