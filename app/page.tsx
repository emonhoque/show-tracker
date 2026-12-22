import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { HomeDashboard } from '@/components/home/HomeDashboard'
import { fetchReviewPrompts } from '@/lib/attendance-review/read'
import { HomeFragmentRedirect } from '@/components/home/HomeFragmentRedirect'
import { PWAFeatures } from '@/components/PWAFeatures'
import {
  countBadges, dashboardAwards, fetchAttendance, fetchBadgeWatermark, fetchEarnedBadges, fetchPlans, fetchProfile,
  fetchRecentReleases, fetchSecretBadgeRows, recentBadgesFrom, settle, showDay,
} from '@/lib/dashboard/queries'
import { readAccountChecklist } from '@/lib/account-checklist'
import { readHomeGoals } from '@/lib/goals.server'
import { readHomeExplore } from '@/lib/explore/read.server'
import { HomeAchievementCheck } from '@/components/achievements/HomeAchievementCheck'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { enrichEarnedSecretArtwork } from '@/lib/badges'
import { rootPageTitle } from '@/lib/page-title'

export const metadata: Metadata = { title: rootPageTitle('Home') }

export default async function HomePage() {
  // The proxy already requires a session for `/`; this resolves the verified identity every read below is scoped to.
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')

  const now = new Date()
  // Start every read now so they run in parallel; each section streams in as its own read finishes.
  const profile = settle('profile', fetchProfile(supabase, user.id))
  const plans = settle('plans', fetchPlans(supabase, user.id, now))
  const attendance = settle('attendance', fetchAttendance(supabase, user.id, now))
  const earnedBadges = settle('badges', Promise.all([fetchEarnedBadges(supabase, user.id), fetchBadgeWatermark(supabase, user.id)])
    .then(async ([rows, watermark]) => {
      const secrets = await fetchSecretBadgeRows(supabase, user.id, rows)
      const awards = dashboardAwards(rows, await enrichEarnedSecretArtwork(supabase, secrets))
      return { counts: countBadges(awards, now), recent: recentBadgesFrom(awards, watermark) }
    }))
  const releases = settle('releases', fetchRecentReleases(supabase, now))
  const checklist = settle('checklist', readAccountChecklist(supabase, user.id))
  const reviews = settle('reviews', fetchReviewPrompts(supabase, user.id, now))
  const goals = settle('goals', readHomeGoals(supabase, user.id, now))
  const explore = settle('explore', readHomeExplore(supabase, user.id))

  const member = await profile
  return (
    <>
      <HomeFragmentRedirect />
      <HomeDashboard
        displayName={member.ok ? member.value.displayName : null}
        today={showDay(now)}
        plans={plans}
        attendance={attendance}
        earnedBadges={earnedBadges}
        releases={releases}
        checklist={checklist}
        reviews={reviews}
        goals={goals}
        explore={explore}
      />
      <PWAFeatures />
      <HomeAchievementCheck />
    </>
  )
}
