import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { HomeDashboard } from '@/components/home/HomeDashboard'
import { fetchReviewPrompts } from '@/lib/attendance-review/read'
import { HomeFragmentRedirect } from '@/components/home/HomeFragmentRedirect'
import { PWAFeatures } from '@/components/PWAFeatures'
import {
  countBadges, dashboardAwards, fetchAttendance, fetchBadgeWatermark, fetchCommunityPlans, fetchEarnedBadges, fetchGoing, fetchHomeReleases,
  fetchPlans, fetchProfile, fetchSecretBadgeRows, peopleShows, recentBadgesFrom, settle,
} from '@/lib/dashboard/queries'
import { readAccountChecklist } from '@/lib/account-checklist'
import { DEMO_UI } from '@/lib/demo/presentation'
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
  // The community's shows are read only for a member with nothing planned, and the people going only for the shows on the page.
  const community = plans.then((read) => (read.ok && read.value.plans.length === 0 ? settle('community shows', fetchCommunityPlans(supabase, user.id, now)) : null))
  const going = settle('going', Promise.all([plans, community]).then(([mine, others]) => {
    const shown = mine.ok && mine.value.plans.length > 0 ? mine.value.plans : others?.ok ? others.value : []
    return fetchGoing(supabase, user.id, peopleShows(shown, now))
  }))
  const attendance = settle('attendance', fetchAttendance(supabase, user.id, now))
  const earnedBadges = settle('badges', Promise.all([fetchEarnedBadges(supabase, user.id), fetchBadgeWatermark(supabase, user.id)])
    .then(async ([rows, watermark]) => {
      const secrets = await fetchSecretBadgeRows(supabase, user.id, rows)
      const awards = dashboardAwards(rows, await enrichEarnedSecretArtwork(supabase, secrets))
      return { counts: countBadges(awards, now), recent: recentBadgesFrom(awards, watermark) }
    }))
  const releases = settle('releases', fetchHomeReleases(supabase, now, plans.then((read) => (read.ok ? read.value.artists : []))))
  // Getting started reads what the page already has. Never in Demo Mode, whose accounts are not new members.
  const startFacts = DEMO_UI ? undefined : Promise.all([plans, attendance]).then(([mine, history]) => ({
    going: mine.ok ? mine.value.plans.some((plan) => plan.days.some((day) => day.status === 'going')) : null,
    history: history.ok ? history.value.allTime.pastShows > 0 : null,
  }))
  const checklist = settle('checklist', readAccountChecklist(supabase, user.id, startFacts))
  const reviews = settle('reviews', fetchReviewPrompts(supabase, user.id, now))
  const goals = settle('goals', readHomeGoals(supabase, user.id, now))
  const explore = settle('explore', readHomeExplore(supabase, user.id))

  return (
    <>
      <HomeFragmentRedirect />
      <HomeDashboard
        displayName={profile.then((read) => (read.ok ? read.value.displayName : null))}
        now={now.toISOString()}
        plans={plans}
        going={going}
        community={community}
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
