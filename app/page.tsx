import type { Metadata } from 'next'
import { HomeDashboard } from '@/components/home/HomeDashboard'
import { fetchReviewPrompts } from '@/lib/attendance-review/read'
import { HomeFragmentRedirect } from '@/components/home/HomeFragmentRedirect'
import { PWAFeatures } from '@/components/PWAFeatures'
import {
  countBadges, dashboardAwards, fetchAttendance, fetchBadgeWatermark, fetchCommunityPlans, fetchEarnedBadges, fetchGoing, fetchHomeReleases, fetchMemories,
  fetchPlans, fetchProfile, fetchSecretBadgeRows, hasAnyGoing, peopleShows, recentBadgesFrom, settle,
} from '@/lib/dashboard/queries'
import { readAccountChecklist } from '@/lib/account-checklist'
import { readOwnAccountOnce } from '@/lib/auth/account'
import { readCalendarSubscribed } from '@/lib/calendar-status.server'
import { DEMO_UI } from '@/lib/demo/presentation'
import { readMyFeatures } from '@/lib/feature-access.server'
import { readHomeGoals } from '@/lib/goals.server'
import { readHomeExplore } from '@/lib/explore/read.server'
import { HomeAchievementCheck } from '@/components/achievements/HomeAchievementCheck'
import { fromTap, within } from '@/lib/page-answers.server'
import { getAuthenticatedUser, readAsMember, type MemberSession } from '@/lib/supabase/server'
import { enrichEarnedSecretArtwork } from '@/lib/badges'
import { rootPageTitle } from '@/lib/page-title'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

export const metadata: Metadata = { title: rootPageTitle('Home') }

// The router keeps Home for a while, so its tab shows it at once; KeptPage has it read again behind what is shown.
export const unstable_dynamicStaleTime = 1800

/** How long a tap waits for Home itself. In that time it comes whole; after it, as it is, each part following behind its skeleton. */
const TAP_PATIENCE_MS = 400

export default async function HomePage() {
  const now = new Date()
  // The proxy already requires a session for `/`. The reads start beside the check of the session, and nothing is sent before it has passed.
  const answer = await readAsMember(async (session) => startReads(session, now))
  if (!answer.user) redirectSignedOut(answer.supabase)

  // What stands beside Home is sent at once, and with it the names of the page's scripts: they load while Home itself is waited for.
  return (
    <>
      <HomeFragmentRedirect />
      <HomeWhole reads={answer.value} now={now} />
      <PWAFeatures />
      <HomeAchievementCheck />
    </>
  )
}

async function HomeWhole({ reads, now }: { reads: ReturnType<typeof startReads>; now: Date }) {
  const { community, going, earnedBadges, releases, plans, attendance, goals, checklist, reviews, memories } = reads
  const whole = await fromTap() && await within(Promise.all([plans, community, going, attendance, earnedBadges, goals, releases, checklist, reviews, memories]), TAP_PATIENCE_MS) !== null
  return <HomeDashboard {...reads} now={now.toISOString()} whole={whole} />
}

/** Every read of Home, all through the member's own session. */
function startReads({ supabase, user }: MemberSession, now: Date) {
  // They run in parallel; each section streams in as its own read finishes.
  // The member's own profile and preferences rows: the shell reads them in the same render, and one answer serves both.
  const own = readOwnAccountOnce(user.id)
  const profile = settle('profile', fetchProfile(own))
  const plans = settle('plans', fetchPlans(supabase, user.id, now))
  // The community's shows are read only for a member with nothing planned, and the people going only for the shows on the page.
  const community = plans.then((read) => (read.ok && read.value.plans.length === 0 ? settle('community shows', fetchCommunityPlans(supabase, user.id, now)) : null))
  const going = settle('going', Promise.all([plans, community]).then(([mine, others]) => {
    const shown = mine.ok && mine.value.plans.length > 0 ? mine.value.plans : others?.ok ? others.value : []
    return fetchGoing(supabase, user.id, peopleShows(shown, now))
  }))
  const attendance = settle('attendance', fetchAttendance(supabase, user.id, now))
  // What is off for the member is not read (Access Management); Home has no line for it then.
  const on = readMyFeatures(supabase)
  const earnedBadges = settle('badges', on.then(({ badges }) => badges === 'off' ? { counts: { thisYear: 0, allTime: 0 }, recent: [] } : Promise.all([fetchEarnedBadges(supabase, user.id), fetchBadgeWatermark(own)])
    .then(async ([rows, watermark]) => {
      const secrets = await fetchSecretBadgeRows(supabase, user.id, rows)
      // The artwork of secret badges is read with the application's own key, so that alone waits for the check.
      if (!(await getAuthenticatedUser()).user) throw new Error('No verified session')
      const awards = dashboardAwards(rows, await enrichEarnedSecretArtwork(supabase, secrets))
      return { counts: countBadges(awards, now), recent: recentBadgesFrom(awards, watermark) }
    })))
  const releases = settle('releases', fetchHomeReleases(supabase, now, plans.then((read) => (read.ok ? read.value.artists : []))))
  // Getting started reads what the page already has. Never in Demo Mode, whose accounts are not new members.
  const startFacts = DEMO_UI ? undefined : Promise.all([plans, attendance]).then(([mine, history]) => ({
    going: mine.ok ? mine.value.plans.some((plan) => plan.days.some((day) => day.status === 'going')) : null,
    history: history.ok ? history.value.allTime.pastShows > 0 : null,
  }))
  const checklist = settle('checklist', readAccountChecklist(own, hasAnyGoing(supabase, user.id), startFacts, () => readCalendarSubscribed(supabase)))
  const reviews = settle('reviews', fetchReviewPrompts(supabase, user.id, now))
  const goals = settle('goals', on.then((states) => (states.goals === 'off' ? [] : readHomeGoals(supabase, user.id, now))))
  const memories = settle('on this day', fetchMemories(supabase, user.id, now))
  const explore = settle('explore', readHomeExplore(supabase, user.id))
  const displayName = profile.then((read) => (read.ok ? read.value.displayName : null))
  return { displayName, plans, going, community, attendance, earnedBadges, releases, checklist, reviews, memories, goals, explore }
}
