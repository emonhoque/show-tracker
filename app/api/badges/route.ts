import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { normalizeNameForStorage } from '@/lib/validation'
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
 *
 * lib/badges.ts still keys evaluation by legacy display name, not user_id —
 * bridge via the member's own profile name until it's converted (tracked in
 * docs/v2/PROGRESS.md), same as app/api/rsvp/route.ts.
 */
export async function GET() {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', user.id)
      .single()

    if (profileError || !profile?.display_name) {
      console.error('Database error:', profileError)
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }

    const userId = normalizeNameForStorage(profile.display_name)

    // Evaluate first so the response includes any newly unlocked badges
    const newBadges = await evaluateAndUnlockBadges(userId)

    // Fetch grouped badge data
    const grouped = await getUserBadgesGrouped(userId)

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

    const response = NextResponse.json({
      lifetime,
      years,
      secretArtists: grouped.secretArtists,
      attendedYears: grouped.attendedYears,
      newlyUnlocked: newBadges,
      summary: {
        totalDefinitions: BADGE_DEFINITIONS.length,
        totalSecretArtists: grouped.secretArtists.length,
        lifetimeUnlocked: unlockedLifetime,
        lifetimeTotal: totalLifetime,
        unlockedByYear,
      },
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('Badges API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    )
  }
}
