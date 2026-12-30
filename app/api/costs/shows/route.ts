import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { rsvpDisplayName } from '@/lib/rsvp-display'
import { hasShowStarted } from '@/lib/attendance'
import { isPending } from '@/lib/show-lifecycle'
import { fetchMemberYear, requestedYear } from '@/lib/member-spending'
import { withCurrentLineupArtists } from '@/lib/show-read'
import { buildSpendingSummary } from '@/lib/spending-summary'
import { memberDirectory, readAttendanceMembers } from '@/lib/statistics-read'
import { type FestivalWithCosts, type MyShowStatus, type ShowCost, type ShowMemberRef, type ShowWithCosts } from '@/lib/costs'
import { whileOn } from '@/lib/feature-gate.server'

export const GET = whileOn('spending', memberGet(async ({ supabase, user }, request: NextRequest) => {
  try {
    const now = new Date()
    // `year=all` is every show of the member's, whatever its date (the same rule as the spending summary, MAINT-14).
    const searchParams = new URL(request.url).searchParams
    const param = searchParams.get('year')
    // `include=summary` adds the spending summary to this answer, built from the same history (My Shows asks for both, so the
    // member's RSVPs, expenses and shows are read once, not twice).
    const withSummary = searchParams.get('include') === 'summary'
    const year = param === 'all' ? param : requestedYear(param, now)
    if (year === null) {
      return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
    }

    // The member's shows for the Eastern year: a Going RSVP or any recorded expense of theirs (B-43), so a
    // show with expenses stays listed, editable, after attendance or the RSVP is removed. Maybe, Not Going
    // or no RSVP without an expense is not listed. The year chooses the past shows, the festival-wide expenses and the summary;
    // what is still to come is listed whole, whatever the year (FT-0374).
    void memberDirectory(supabase)
    const data = await fetchMemberYear(supabase, user.id, year, { upcomingFrom: now, people: true, lineups: withSummary })
    if (!data.ok) {
      return NextResponse.json({ error: data.message }, { status: 500 })
    }
    const { statusByShow } = data
    const costs = [...data.costs, ...data.beyond.costs]
    // The member's festival-wide expenses (FT-0097), one entry per festival whose first day is in the period. They are kept
    // beside the shows, never in a day's own expenses or total, and a festival never adds a show to the list.
    const festivals: FestivalWithCosts[] = data.festivals.map((festival) => ({
      series_id: festival.series.id,
      slug: festival.series.slug,
      name: festival.series.name,
      first_day: festival.days.length ? festival.days.reduce((first, day) => (Date.parse(day.date_time) < Date.parse(first) ? day.date_time : first), festival.days[0].date_time) : null,
      day_count: festival.days.length,
      show_ids: festival.days.map((day) => day.id),
      costs: festival.costs,
      total_cents: festival.costs.reduce((sum, cost) => sum + cost.amount_minor, 0),
    }))
    // Show each linked artist's current artwork without rewriting any saved lineup (MAINT-18). By start, so a future year asked for
    // by hand still lists its shows among the others in order.
    const shows = withCurrentLineupArtists([...data.shows, ...data.beyond.shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id)))
    // People are listed in the order they answered (the id only breaks a tie). The timestamps are one format, so text order is time order.
    const allRsvps = shows.flatMap((show) => (show.people ?? []).map((rsvp) => ({ ...rsvp, show_id: show.id })))
      .sort((a, b) => (a.updated_at === b.updated_at ? (a.id < b.id ? -1 : 1) : a.updated_at < b.updated_at ? -1 : 1))
    // Names and usernames only, so each member name can open their community profile (UX-B); nothing else about a member reaches this response.
    const [summary, profiles] = await Promise.all([
      withSummary ? buildSpendingSummary(supabase, user.id, data, year, now) : undefined,
      readAttendanceMembers(supabase, allRsvps),
    ])
    if (shows.length === 0) {
      const empty = NextResponse.json({ upcoming: [], past: [], festivals, ...(summary ? { summary } : {}) })
      empty.headers.set('Cache-Control', 'private, no-store')
      return empty
    }

    const costsByShow: Record<string, ShowCost[]> = {}
    for (const cost of costs) {
      if (!costsByShow[cost.show_id]) {
        costsByShow[cost.show_id] = []
      }
      costsByShow[cost.show_id].push(cost)
    }

    const profileNames = new Map(Array.from(profiles, ([id, profile]) => [id, profile.display_name]))

    const rsvpsByShow: Record<string, { going: ShowMemberRef[]; maybe: ShowMemberRef[]; not_going: ShowMemberRef[] }> = {}
    for (const rsvp of allRsvps) {
      if (!rsvpsByShow[rsvp.show_id]) {
        rsvpsByShow[rsvp.show_id] = { going: [], maybe: [], not_going: [] }
      }
      const member: ShowMemberRef = {
        userId: rsvp.user_id,
        displayName: rsvpDisplayName(rsvp, profileNames),
        ...(rsvp.user_id ? { username: profiles.get(rsvp.user_id)?.username ?? null } : {}),
      }
      if (rsvp.status === 'going') rsvpsByShow[rsvp.show_id].going.push(member)
      else if (rsvp.status === 'maybe') rsvpsByShow[rsvp.show_id].maybe.push(member)
      else if (rsvp.status === 'not_going') rsvpsByShow[rsvp.show_id].not_going.push(member)
    }

    const allShows: ShowWithCosts[] = shows.map(show => {
      const showCosts = costsByShow[show.id] || []
      const totalCents = showCosts.reduce((sum, c) => sum + c.amount_minor, 0)

      return {
        id: show.id,
        title: show.title,
        date_time: show.date_time,
        lifecycle_status: show.lifecycle_status,
        rescheduled_from: show.rescheduled_from,
        venue_time_zone: show.venue_time_zone,
        time_local: show.time_local,
        venue: show.venue,
        city: show.city,
        venue_place: show.venue_place,
        poster_url: show.poster_url,
        show_artists: show.show_artists || [],
        costs: showCosts,
        total_cents: totalCents,
        my_status: (statusByShow.get(show.id) ?? null) as MyShowStatus,
        rsvps: rsvpsByShow[show.id] || { going: [], maybe: [], not_going: [] },
      }
    })

    // A postponed show is still to come whatever its old date; a cancelled one stays where its date puts it. Both keep their expenses.
    const isStillAhead = (show: ShowWithCosts) => !hasShowStarted(show.date_time, now) || isPending(show, now)
    const upcoming = allShows.filter(isStillAhead)
    const past = allShows.filter(show => !isStillAhead(show)).reverse()

    const response = NextResponse.json({ upcoming, past, festivals, ...(summary ? { summary } : {}) })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}))
