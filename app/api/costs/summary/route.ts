import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { artistsAtShow, entriesSeen } from '@/lib/artist-attendance'
import { readLineups, lineupsByShow, readOverrides, logStatisticsError } from '@/lib/statistics-read'
import { isAttended } from '@/lib/attendance'
import { fetchMemberYear, requestedYear } from '@/lib/member-spending'
import {
  getCategoryLabel,
  getCategoryEmoji,
  minorToDollars,
  spendingTotals,
  type CostCategory,
  type CostsSummary,
} from '@/lib/costs'

/**
 * The member's spending for one Eastern calendar year, by the show's date (B-43, B-44), or `year=all` for every show
 * recorded (MAINT-14; the same rules, ratios from the lifetime totals):
 * `total_spend` is every recorded expense (attended, missed, upcoming, no RSVP); the average and
 * the attended count use only past shows with a Going RSVP, and `attended_spend` is their spending.
 * Category and ranking breakdowns describe the recorded spending.
 *
 * Festival-wide expenses (FT-0097) are added once each through the same `spendingTotals` and the category breakdown: never
 * to a day, so the most and least expensive show stay day-level and no amount is counted twice. `festival_spend` says how much
 * of the total they are.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const now = new Date()
    const param = new URL(request.url).searchParams.get('year')
    const year = param === 'all' ? param : requestedYear(param, now)
    if (year === null) {
      return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
    }

    const data = await fetchMemberYear(supabase, user.id, year)
    if (!data.ok) {
      return NextResponse.json({ error: data.message }, { status: 500 })
    }
    const { shows, statusByShow, costs, festivals } = data

    const totals = spendingTotals(shows, statusByShow, costs, now, festivals)

    const categoryTotalsCents: Record<string, number> = {}
    const showTotalsCents: Record<string, number> = {}
    for (const cost of costs) {
      categoryTotalsCents[cost.category] = (categoryTotalsCents[cost.category] ?? 0) + cost.amount_minor
      showTotalsCents[cost.show_id] = (showTotalsCents[cost.show_id] ?? 0) + cost.amount_minor
    }
    // A festival-wide expense is a category amount, not a show's: it is never in showTotalsCents.
    for (const festival of festivals) {
      for (const cost of festival.costs) categoryTotalsCents[cost.category] = (categoryTotalsCents[cost.category] ?? 0) + cost.amount_minor
    }

    const spendByCategory = Object.entries(categoryTotalsCents)
      .map(([category, cents]) => ({
        category: category as CostCategory,
        label: getCategoryLabel(category),
        emoji: getCategoryEmoji(category),
        total: minorToDollars(cents),
      }))
      .sort((a, b) => b.total - a.total)

    let mostExpensiveShow: CostsSummary['most_expensive_show'] = null
    let cheapestShow: CostsSummary['cheapest_show'] = null
    if (Object.keys(showTotalsCents).length > 0) {
      const sorted = Object.entries(showTotalsCents).sort(([, a], [, b]) => b - a)
      const [maxShowId, maxCents] = sorted[0]
      const maxShow = shows.find(s => s.id === maxShowId)
      if (maxShow) {
        mostExpensiveShow = { show_id: maxShowId, title: maxShow.title, total: minorToDollars(maxCents) }
      }
      const [minShowId, minCents] = sorted[sorted.length - 1]
      const minShow = shows.find(s => s.id === minShowId)
      if (minShow) {
        cheapestShow = { show_id: minShowId, title: minShow.title, total: minorToDollars(minCents) }
      }
    }

    // Spending per artist is attendance-dependent: attended spending over the artists at attended shows.
    const attended = shows.filter((show) => isAttended(show.date_time, statusByShow.get(show.id), now))
    const attendedIds = attended.map((show) => show.id)
    const [entries, overrides] = await Promise.all([readLineups(supabase, attendedIds), readOverrides(supabase, attendedIds)])
    const lineup = lineupsByShow(entries)
    // Credits are the artists the member saw. One credit is estimated only for a show with no recorded lineup; a show
    // where the member chose to have seen nobody contributes none. Artist statistics are never estimated.
    const totalArtists = attended.reduce((sum, show) => {
      const billed = lineup.get(show.id) ?? []
      if (artistsAtShow(billed).length === 0) return sum + 1
      return sum + artistsAtShow(entriesSeen(billed, overrides.get(show.id)?.get(user.id))).length
    }, 0)
    const attendedSpend = minorToDollars(totals.attendedSpendCents)
    const costPerArtist = totalArtists > 0 && attendedSpend > 0
      ? Math.round((attendedSpend / totalArtists) * 100) / 100
      : null

    const summary: CostsSummary = {
      year,
      total_spend: minorToDollars(totals.totalCents),
      festival_spend: minorToDollars(totals.festivalCents),
      total_shows_with_costs: totals.showsWithCosts,
      total_attended_shows: totals.attendedShows,
      attended_shows_with_costs: totals.attendedShowsWithCosts,
      attended_spend: attendedSpend,
      average_per_show: minorToDollars(totals.averageCents),
      spend_by_category: spendByCategory,
      most_expensive_show: mostExpensiveShow,
      cheapest_show: cheapestShow,
      cost_per_artist: costPerArtist,
    }

    const response = NextResponse.json(summary)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('cost summary', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
