import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { logStatisticsError } from '@/lib/statistics-read'
import {
  getUserBadgesGrouped,
  evaluateAndUnlockBadges,
  BADGE_DEFINITIONS,
  LIFETIME_BADGES,
  YEAR_BADGES,
  getBadgeImageUrl,
} from '@/lib/badges'

/**
 * GET /api/badges
 * Returns the signed-in member's own badges, grouped by scope (lifetime +
 * per-year). Also triggers a fresh evaluation so the response is always
 * up-to-date.
 */
export async function GET() {
  try {
    const { user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Evaluate first so the response includes any newly unlocked badges
    const newBadges = await evaluateAndUnlockBadges(user.id)

    // Fetch grouped badge data
    const grouped = await getUserBadgesGrouped(user.id)

    // Attach image URLs
    const lifetime = grouped.lifetime.map((b) => ({
      ...b,
      image_url: getBadgeImageUrl(b.key),
    }))
    const years = grouped.years.map((y) => ({
      year: y.year,
      badges: y.badges.map((b) => ({
        ...b,
        image_url: getBadgeImageUrl(b.key),
      })),
    }))

    // Total / unlocked counts across all scopes
    const totalLifetime = LIFETIME_BADGES.length
    const totalYearPerYear = YEAR_BADGES.length
    const unlockedLifetime = lifetime.filter((b) => b.unlocked).length
    const unlockedByYear = years.map((y) => ({
      year: y.year,
      unlocked: y.badges.filter((b) => b.unlocked).length,
      total: totalYearPerYear,
    }))

    // Secret badges: only unlocked ones are named; locked ones are anonymous counts (MAINT-07.2, DEC-161).
    const lockedSecretTotal = grouped.lockedSecrets.lifetime + grouped.lockedSecrets.years.reduce((sum, y) => sum + y.count, 0)
    const response = NextResponse.json({
      lifetime,
      years,
      secretArtists: grouped.secretArtists,
      lockedSecrets: grouped.lockedSecrets,
      attendedYears: grouped.attendedYears,
      newlyUnlocked: newBadges,
      summary: {
        totalDefinitions: BADGE_DEFINITIONS.length,
        totalSecretArtists: grouped.secretArtists.length + lockedSecretTotal,
        lifetimeUnlocked: unlockedLifetime,
        lifetimeTotal: totalLifetime,
        unlockedByYear,
      },
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logStatisticsError('Badges API', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    )
  }
}
