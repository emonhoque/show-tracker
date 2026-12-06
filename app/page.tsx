import { redirect } from 'next/navigation'
import { HomeDashboard } from '@/components/home/HomeDashboard'
import { HomeFragmentRedirect } from '@/components/home/HomeFragmentRedirect'
import { PWAFeatures } from '@/components/PWAFeatures'
import {
  countBadges, fetchAttendance, fetchEarnedBadges, fetchPlans, fetchProfile, fetchRecentReleases, fetchSecretBadgeRows,
  recentBadgesFrom, settle, showDay,
} from '@/lib/dashboard/queries'
import { getAuthenticatedUser } from '@/lib/supabase/server'

export default async function HomePage() {
  // The proxy already requires a session for `/`; this resolves the verified identity every read below is scoped to.
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirect('/auth/login')

  const now = new Date()
  // Start every read now so they run in parallel; each section streams in as its own read finishes.
  const profile = settle('profile', fetchProfile(supabase, user.id))
  const plans = settle('plans', fetchPlans(supabase, user.id, now))
  const attendance = settle('attendance', fetchAttendance(supabase, user.id, now))
  const earnedBadges = settle('badges', fetchEarnedBadges(supabase, user.id).then(async (rows) => ({
    counts: countBadges(rows, now),
    recent: recentBadgesFrom(rows, await fetchSecretBadgeRows(supabase, user.id, rows)),
  })))
  const releases = settle('releases', fetchRecentReleases(supabase, now))

  const member = await profile
  return (
    <>
      <HomeFragmentRedirect />
      <HomeDashboard
        displayName={member.ok ? member.value.displayName : null}
        avatarUrl={member.ok ? member.value.avatarUrl : null}
        today={showDay(now)}
        plans={plans}
        attendance={attendance}
        earnedBadges={earnedBadges}
        releases={releases}
      />
      <PWAFeatures />
    </>
  )
}
