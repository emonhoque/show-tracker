import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities, rsvpDisplayName } from '@/lib/rsvp-display'
import { hasShowStarted } from '@/lib/attendance'
import { fetchMemberYear, requestedYear } from '@/lib/member-spending'
import { withCurrentLineupArtists } from '@/lib/show-read'
import { buildSpendingSummary } from '@/lib/spending-summary'
import { idChunks, readAll } from '@/lib/statistics-read'
import { type FestivalWithCosts, type MyShowStatus, type ShowCost, type ShowMemberRef, type ShowWithCosts } from '@/lib/costs'

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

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
    const data = await fetchMemberYear(supabase, user.id, year, now)
    if (!data.ok) {
      return NextResponse.json({ error: data.message }, { status: 500 })
    }
    const { statusByShow } = data
    const costs = [...data.costs, ...data.beyond.costs]
    // The member's festival-wide expenses (FT-0097), one entry per festival whose first day is in the period. They are listed
    // beside the shows, never inside a day, and a festival never adds a show to the list.
    const festivals: FestivalWithCosts[] = data.festivals.map((festival) => ({
      series_id: festival.series.id,
      slug: festival.series.slug,
      name: festival.series.name,
      first_day: festival.days.length ? festival.days.reduce((first, day) => (Date.parse(day.date_time) < Date.parse(first) ? day.date_time : first), festival.days[0].date_time) : null,
      day_count: festival.days.length,
      costs: festival.costs,
      total_cents: festival.costs.reduce((sum, cost) => sum + cost.amount_minor, 0),
    }))
    // Show each linked artist's current artwork without rewriting any saved lineup (MAINT-18).
    const [shows, summary] = await Promise.all([
      // By start, so a future year asked for by hand still lists its shows among the others in order.
      withCurrentLineupArtists(supabase, [...data.shows, ...data.beyond.shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))),
      withSummary ? buildSpendingSummary(supabase, user.id, data, year, now) : Promise.resolve(undefined),
    ])
    if (shows.length === 0) {
      const empty = NextResponse.json({ upcoming: [], past: [], festivals, ...(summary ? { summary } : {}) })
      empty.headers.set('Cache-Control', 'private, no-store')
      return empty
    }

    // Read in pages and in chunks of show ids: a whole history is more shows than one query string or one response can carry.
    // People are listed in the order they answered (the id only breaks a tie, so the pages are stable).
    type RsvpRow = { id: string; show_id: string; name: string | null; status: 'going' | 'maybe' | 'not_going'; user_id: string | null }
    let allRsvps: RsvpRow[] = []
    let rsvpsFailed = false
    try {
      for (const ids of idChunks(shows.map(s => s.id))) {
        allRsvps = allRsvps.concat(await readAll<RsvpRow>(
          (from, to) => supabase.from('rsvps').select('id, show_id, name, status, user_id', { count: 'exact' }).in('show_id', ids).order('updated_at').order('id').range(from, to),
          (row) => row.id,
        ))
      }
    } catch (error) {
      console.error('Error fetching show RSVPs:', error)
      rsvpsFailed = true
    }

    const costsByShow: Record<string, ShowCost[]> = {}
    for (const cost of costs) {
      if (!costsByShow[cost.show_id]) {
        costsByShow[cost.show_id] = []
      }
      costsByShow[cost.show_id].push(cost)
    }

    if (rsvpsFailed) {
      return NextResponse.json({ error: 'Could not load RSVPs' }, { status: 500 })
    }
    // The same profile read as before, now with the username, so each member name can open their community profile (UX-B).
    // Names and usernames only; nothing else about a member reaches this response.
    const profiles = await fetchRsvpMemberIdentities(supabase, allRsvps)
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

    const upcoming = allShows.filter(s => !hasShowStarted(s.date_time, now))
    const past = allShows.filter(s => hasShowStarted(s.date_time, now)).reverse()

    const response = NextResponse.json({ upcoming, past, festivals, ...(summary ? { summary } : {}) })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
