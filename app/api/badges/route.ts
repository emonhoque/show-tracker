import { NextResponse, type NextRequest } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { logStatisticsError } from '@/lib/statistics-read'
import { evaluateAndUnlockBadges, getOwnAchievements } from '@/lib/badges'
import { collectionTotals, conceptViews, recentAwards, toAwards } from '@/lib/achievements/present'
import { claimNotifications } from '@/lib/achievements/notify'
import { resolveEvidence } from '@/lib/achievements/evidence'

/**
 * GET /api/badges — the signed-in member's own achievements (MAINT-12 §6, §8).
 *
 * Evaluates first, so the response includes anything newly earned, then returns the overview totals, the recently
 * earned list, every concept card (tracks with tiers, standalone achievements with editions and progress), the earned
 * secrets, the anonymous count of secrets still hidden, every visible award (Recap reads these) and the names of the
 * records their evidence references. Viewing the page acknowledges unseen awards: they are claimed here, marked New
 * in `newIds`, and never celebrated again in another tab or device; `?acknowledge=false` (Recap) reads without
 * acknowledging. Retired and financial keys never appear.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const acknowledge = request.nextUrl.searchParams.get('acknowledge') !== 'false'
    await evaluateAndUnlockBadges(user.id, undefined, new Date(), acknowledge ? 'badges' : 'recap')
    const own = await getOwnAchievements(user.id)
    const awards = toAwards(own.rows, own.secrets)
    const [claim, evidence] = await Promise.all([
      acknowledge ? claimNotifications(supabase) : Promise.resolve({ items: [], ids: [] }),
      resolveEvidence(supabase, awards),
    ])

    const response = NextResponse.json({
      totals: collectionTotals(awards),
      recent: recentAwards(awards, 8),
      concepts: conceptViews(awards, own.figures),
      secrets: {
        earned: awards.filter((award) => award.secret),
        hidden: own.secretsHidden,
      },
      awards,
      evidence,
      newIds: claim.ids,
      currentYear: own.figures.year.year,
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('Badges API', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
