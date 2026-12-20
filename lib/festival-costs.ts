import type { FestivalCost } from '@/lib/costs'
import { showYear } from '@/lib/show-calendar'

/**
 * Festival-wide expenses (FT-0097, DEC-573): one expense recorded for a whole festival (a pass, lodging, travel) next to the
 * expenses of single days.
 *
 * The rule that keeps every figure honest: a festival-wide amount is counted ONCE, at festival level. It is never divided
 * or copied into the festival's days, so a day's own total never contains it and no summary can count it twice. The
 * shared aggregation is `spendingTotals` (lib/costs.ts); this module only decides which period a festival belongs to.
 *
 * Period: a festival belongs to the Eastern calendar year of its first day (its earliest show that is not in the recycling
 * bin). It is therefore in exactly one year's figures and in All time, whatever year its later days fall in. A festival with no
 * day left (all removed from the group or recycled) has no year: it is counted in All time only, and shows again in its
 * year when a day returns.
 */
export interface FestivalGroup {
  series: { id: string; slug: string | null; name: string }
  /** Every live day of the festival, whoever attended: the member's own attendance is read against these. */
  days: Array<{ id: string; date_time: string }>
  costs: FestivalCost[]
}

/** The Eastern year the festival belongs to, or null when it has no day. */
export function festivalYear(days: ReadonlyArray<{ date_time: string }>): number | null {
  if (days.length === 0) return null
  const first = days.reduce((earliest, day) => (Date.parse(day.date_time) < Date.parse(earliest) ? day.date_time : earliest), days[0].date_time)
  return showYear(first)
}

/** The festivals that count in a period: the ones whose year it is, or every one for All time. Each festival appears once. */
export function festivalsInPeriod<T extends { days: ReadonlyArray<{ date_time: string }> }>(festivals: readonly T[], year: number | 'all'): T[] {
  return year === 'all' ? [...festivals] : festivals.filter((festival) => festivalYear(festival.days) === year)
}

/** Groups a member's festival-wide expenses by festival, with the festival's live days. Rows of an unknown group are dropped. */
export function groupFestivalCosts(
  costs: readonly FestivalCost[],
  series: ReadonlyMap<string, { id: string; slug: string | null; name: string }>,
  days: ReadonlyMap<string, Array<{ id: string; date_time: string }>>,
): FestivalGroup[] {
  const bySeries = new Map<string, FestivalCost[]>()
  for (const cost of costs) {
    const rows = bySeries.get(cost.series_id)
    if (rows) rows.push(cost)
    else bySeries.set(cost.series_id, [cost])
  }
  const groups: FestivalGroup[] = []
  for (const [seriesId, rows] of bySeries) {
    const known = series.get(seriesId)
    if (!known) continue
    groups.push({ series: known, days: days.get(seriesId) ?? [], costs: rows })
  }
  return groups.sort((a, b) => {
    const left = a.days.length ? Math.min(...a.days.map((day) => Date.parse(day.date_time))) : Infinity
    const right = b.days.length ? Math.min(...b.days.map((day) => Date.parse(day.date_time))) : Infinity
    return left - right || a.series.name.localeCompare(b.series.name) || a.series.id.localeCompare(b.series.id)
  })
}
