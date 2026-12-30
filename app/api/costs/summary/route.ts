import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { logStatisticsError } from '@/lib/statistics-read'
import { buildSpendingSummary } from '@/lib/spending-summary'
import { fetchMemberYear, requestedYear } from '@/lib/member-spending'
import { readMerchFigures } from '@/lib/merch-figures.server'
import { hasFeature } from '@/lib/feature-access.server'
import { whileOn } from '@/lib/feature-gate.server'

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
export const GET = whileOn('spending', memberGet(async ({ supabase, user }, request: NextRequest) => {
  try {
    const now = new Date()
    const param = new URL(request.url).searchParams.get('year')
    const year = param === 'all' ? param : requestedYear(param, now)
    if (year === null) {
      return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
    }

    const [data, merch] = await Promise.all([fetchMemberYear(supabase, user.id, year, { lineups: true }),
      hasFeature(supabase, 'merch').then((has) => (has ? readMerchFigures(supabase, user.id, year) : null))])
    if (!data.ok) {
      return NextResponse.json({ error: data.message }, { status: 500 })
    }
    const summary = await buildSpendingSummary(supabase, user.id, data, year, now)

    // The member's own merchandise counts ride in the same response (no extra request); owner-only, see lib/merch-figures.ts.
    const response = NextResponse.json({ ...summary, merch })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('cost summary', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}))
