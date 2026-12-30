import { NextResponse, type NextRequest } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { afterAnswer } from '@/lib/after-answer'
import { logStatisticsError } from '@/lib/statistics-read'
import { evaluateAllForOwnAchievements, getOwnAchievements } from '@/lib/badges'
import { reconcileHistoricalAchievements } from '@/lib/achievements/reconcile'
import { collectionTotals, conceptViews, recentAwards } from '@/lib/achievements/present'
import { exploreAvailable } from '@/lib/explore/load'
import { readExploreEnabled } from '@/lib/explore/enabled.server'
import { claimNotifications } from '@/lib/achievements/notify'
import { resolveEvidence } from '@/lib/achievements/evidence'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

/**
 * GET /api/badges — the signed-in member's own achievements (MAINT-12 §6, §8).
 *
 * Evaluates first, so the response includes anything newly earned, then returns the overview totals, the award earned
 * last, every concept (tracks with tiers, standalone achievements with editions and progress), the earned secrets, the
 * anonymous count of secrets still hidden, and owner-only qualifying details. `newIds` names the awards whose reveal the
 * member has not seen yet, wherever they were first announced; the page takes them off with POST /api/badges/reveals.
 * Recap uses `?acknowledge=false` for the awards alone.
 */
export const GET = whileOn('badges', async function (request: NextRequest) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const acknowledge = request.nextUrl.searchParams.get('acknowledge') !== 'false'
    const now = new Date()
    // Completes any historical reconciliation still pending for this member (a failed or interrupted sign-in step). It never
    // throws and costs one read when nothing is pending.
    // The evaluation reads meanwhile and writes nothing before it is over; what it changed makes the evaluation read again.
    const reconciled = reconcileHistoricalAchievements(user.id, now).then(({ status }) => status !== 'nothing' && status !== 'unavailable')
    // An evaluation that fails early, or joins one already running, does not wait for it: it is then finished after the answer.
    afterAnswer('Historical reconciliation', () => reconciled)
    const { inputs } = await evaluateAllForOwnAchievements(user.id, now, acknowledge ? 'badges' : 'recap', reconciled)
    // The rest needs the evaluation to be over, and nothing of each other. A claim that fails is logged and delivers nothing.
    // The progress details describe the same moment the evaluation read, so its records are reused, not read again.
    // Show Tracker Expert is listed only while Explore is on and a published guide makes it possible to earn (an earned one is always listed).
    const [{ awards, secretsHidden, details }, claim, noGuidePublished] = await Promise.all([
      getOwnAchievements(supabase, user.id, acknowledge ? now : undefined, inputs),
      acknowledge ? claimNotifications(supabase, { includeArtwork: false, userId: user.id }) : null,
      acknowledge && exploreAvailable(false) ? readExploreEnabled(supabase).then((on) => !on) : true,
    ])
    if (!details || !claim) {
      return NextResponse.json({ awards: awards.map((award) => ({ ...award, evidence: null })) },
        { headers: { 'Cache-Control': 'private, no-store' } })
    }
    const evidence = await resolveEvidence(supabase, awards, details.current)
    const response = NextResponse.json({
      totals: collectionTotals(awards, noGuidePublished),
      recent: recentAwards(awards, 1),
      concepts: conceptViews(awards, details.figures, noGuidePublished),
      secrets: {
        earned: awards.filter((award) => award.secret),
        hidden: secretsHidden,
      },
      awards,
      evidence,
      qualifying: Object.fromEntries(Object.entries(details.current).map(([id, records]) =>
        [id, records.filter((record) => !('id' in record) || evidence[record.id])])),
      newIds: claim.toReveal.filter((id) => awards.some((award) => award.id === id)),
      currentYear: details.figures.year.year,
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('Badges API', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
