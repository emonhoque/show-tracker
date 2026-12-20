import type { SupabaseClient } from '@supabase/supabase-js'
import { artistsAtShow, entriesSeen } from '@/lib/artist-attendance'
import { readLineups, lineupsByShow, readOverrides } from '@/lib/statistics-read'
import { isAttended } from '@/lib/attendance'
import type { MemberYear } from '@/lib/member-spending'
import {
  getCategoryLabel,
  getCategoryEmoji,
  minorToDollars,
  spendingTotals,
  type CostCategory,
  type CostsSummary,
} from '@/lib/costs'

/**
 * The spending summary for one period from the member's own history already read by fetchMemberYear (B-43, B-44, MAINT-14,
 * FT-0097). Shared by GET /api/costs/summary and by GET /api/costs/shows?include=summary, so My Shows reads the history once.
 * Only the lineups of attended shows are read here (for the cost per artist).
 */
export async function buildSpendingSummary(
  supabase: SupabaseClient,
  userId: string,
  data: Extract<MemberYear, { ok: true }>,
  year: number | 'all',
  now: Date,
): Promise<CostsSummary> {
  const { shows, statusByShow, costs, festivals } = data
  const user = { id: userId }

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

  return summary
}
