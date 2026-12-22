import { ReturnScroll } from '@/components/ReturnScroll'
import { HomeInstallInvitation } from '@/components/install/HomeInstallInvitation'
import { Suspense } from 'react'
import type { ChecklistItem } from '@/lib/account-checklist'
import type {
  AttendanceStats, BadgeCounts, DashboardBadge, DashboardPlans, Loaded,
} from '@/lib/dashboard/types'
import { firstName } from '@/lib/dashboard/format'
import type { Release } from '@/lib/types'
import type { GoalView } from '@/lib/goals'
import type { ReviewPrompt } from '@/lib/attendance-review/trigger'
import { AccountChecklist } from './AccountChecklist'
import { ActivityStats } from './ActivityStats'
import { ComingUp } from './ComingUp'
import { FeaturedShow } from './FeaturedShow'
import { FeaturedSkeleton, ReleasesSkeleton, RowsSkeleton, StatsSkeleton } from './HomeSkeletons'
import { HomeGoals } from './HomeGoals'
import { HomeExplore } from './HomeExplore'
import type { HomeExplore as HomeExploreData } from '@/lib/explore/read.server'
import { HomeShortcuts } from './HomeShortcuts'
import { NewMusic } from './NewMusic'
import { RecentBadges } from './RecentBadges'
import { ReviewCard } from './ReviewCard'
import { SectionError } from './SectionError'
import { SectionHeader } from './SectionHeader'
import './home.css'

interface HomeDashboardProps {
  displayName: string | null
  today: string
  /** Each read starts before render and never rejects: a failure arrives as `{ ok: false }`. */
  plans: Promise<Loaded<DashboardPlans>>
  attendance: Promise<Loaded<AttendanceStats>>
  earnedBadges: Promise<Loaded<{ counts: BadgeCounts; recent: DashboardBadge[] }>>
  releases: Promise<Loaded<Release[]>>
  /** FT-0018: the optional account checklist. A failed read shows nothing; absent in older callers. */
  checklist?: Promise<Loaded<ChecklistItem[]>>
  /** V2.1 Task 6: shows the member could review now (optional post-show review). A failed read shows nothing. */
  reviews?: Promise<Loaded<ReviewPrompt[]>>
  /** V2.2 WS-J: the running goals closest to done, only for a member who has goals. A failed read shows nothing. */
  goals?: Promise<Loaded<GoalView[]>>
  /** V2.2 WS-K: the quiet Explore Show Tracker line; nothing unless a guide is published and not closed. A failed read shows nothing. */
  explore?: Promise<Loaded<HomeExploreData | null>>
}

/**
 * Personalized Home (Concept B, Editorial). The markup is in desktop reading order (greeting,
 * featured show, activity, Coming up, Recent badges, New music) so keyboard focus follows what a
 * desktop viewer sees; below 1024px home.css reorders the cells to the mobile order.
 * Below 1024px only, a shortcut row follows the greeting; it is display:none from 1024px, so
 * desktop markup, order and focus are unchanged. Global branding, search and account controls
 * live in the shared application shell header across every width.
 * Headings render at once and each body streams in behind its own skeleton.
 */
export function HomeDashboard({ displayName, today, plans, attendance, earnedBadges, releases, checklist, reviews, goals, explore }: HomeDashboardProps) {
  return (
    <main id="main-content" tabIndex={-1} className="home-page">
      <ReturnScroll pageKey="home" />
      <h1 className="sr-only">Home</h1>
      <div className="home-grid">
        <div className="home-intro">
          <p className="home-welcome">Welcome back{firstName(displayName) && <>, <strong>{firstName(displayName)}</strong></>}</p>
          <HomeInstallInvitation />
          {reviews && <Suspense fallback={null}><ReviewBody reviews={reviews} /></Suspense>}
          {checklist && <Suspense fallback={null}><ChecklistBody checklist={checklist} /></Suspense>}
          {goals && <Suspense fallback={null}><GoalsBody goals={goals} /></Suspense>}
          {explore && <Suspense fallback={null}><ExploreBody explore={explore} /></Suspense>}
          <HomeShortcuts />
        </div>

        <div className="home-area-featured">
          <Suspense fallback={<FeaturedSkeleton />}><FeaturedBody plans={plans} today={today} /></Suspense>
        </div>

        <div className="home-area-stats">
          <Suspense fallback={<StatsSkeleton />}><ActivityBody attendance={attendance} earnedBadges={earnedBadges} /></Suspense>
        </div>

        <section aria-labelledby="home-coming-up-title" className="home-area-coming">
          <SectionHeader id="home-coming-up-title" title="Coming up" href="/shows" linkLabel="All shows" secondaryHref="/shows?view=calendar" secondaryLabel="Calendar" />
          <Suspense fallback={<RowsSkeleton label="Loading upcoming shows" rows={3} rowHeight={80} />}>
            <ComingUpBody plans={plans} today={today} />
          </Suspense>
        </section>

        <section aria-labelledby="home-badges-title" className="home-area-badges">
          <SectionHeader id="home-badges-title" title="Recent badges" href="/profile/badges" linkLabel="All badges" />
          <Suspense fallback={<RowsSkeleton label="Loading recent badges" rows={3} rowHeight={68} />}>
            <BadgesBody earnedBadges={earnedBadges} />
          </Suspense>
        </section>

        <section aria-labelledby="home-music-title" className="home-area-music">
          <SectionHeader id="home-music-title" title="New music" href="/music" linkLabel="All releases" />
          <Suspense fallback={<ReleasesSkeleton />}><MusicBody releases={releases} /></Suspense>
        </section>
      </div>
    </main>
  )
}

/** A checklist is never worth an error panel: a failed read, a closed checklist and nothing left all render nothing. */
async function ChecklistBody({ checklist }: { checklist: Promise<Loaded<ChecklistItem[]>> }) {
  const result = await checklist
  return result.ok ? <AccountChecklist items={result.value} /> : null
}

async function ExploreBody({ explore }: { explore: Promise<Loaded<HomeExploreData | null>> }) {
  const result = await explore
  return result.ok && result.value ? <HomeExplore explore={result.value} /> : null
}

async function GoalsBody({ goals }: { goals: Promise<Loaded<GoalView[]>> }) {
  const result = await goals
  return result.ok ? <HomeGoals goals={result.value} /> : null
}

async function ReviewBody({ reviews }: { reviews: Promise<Loaded<ReviewPrompt[]>> }) {
  const result = await reviews
  return result.ok && result.value.length > 0 ? <ReviewCard prompts={result.value} /> : null
}

async function FeaturedBody({ plans, today }: Pick<HomeDashboardProps, 'plans' | 'today'>) {
  const result = await plans
  if (!result.ok) {
    return <SectionError title="Could not load your next show" description="Your plans could not be loaded. Check your connection and try again." />
  }
  return <FeaturedShow show={result.value.featured} today={today} />
}

async function ComingUpBody({ plans, today }: Pick<HomeDashboardProps, 'plans' | 'today'>) {
  const result = await plans
  if (!result.ok) {
    return <SectionError title="Could not load upcoming shows" description="Your upcoming shows could not be loaded." />
  }
  return <ComingUp shows={result.value.comingUp} today={today} />
}

async function ActivityBody({ attendance, earnedBadges }: Pick<HomeDashboardProps, 'attendance' | 'earnedBadges'>) {
  const [shows, badges] = await Promise.all([attendance, earnedBadges])
  if (!shows.ok || !badges.ok) {
    return (
      <section aria-labelledby="home-activity-title">
        <SectionHeader id="home-activity-title" title="Your activity" />
        <SectionError title="Could not load your activity" description="Your statistics could not be loaded, so none are shown rather than partial figures." />
      </section>
    )
  }
  const { year, thisYear, allTime } = shows.value
  const { counts } = badges.value
  return (
    <ActivityStats
      year={year}
      thisYear={{ ...thisYear, badgesUnlocked: counts.thisYear }}
      allTime={{ ...allTime, badgesUnlocked: counts.allTime }}
    />
  )
}

async function BadgesBody({ earnedBadges }: Pick<HomeDashboardProps, 'earnedBadges'>) {
  const result = await earnedBadges
  if (!result.ok) return <SectionError title="Could not load your badges" description="Your recent badges could not be loaded." />
  return <RecentBadges badges={result.value.recent} />
}

async function MusicBody({ releases }: Pick<HomeDashboardProps, 'releases'>) {
  const result = await releases
  if (!result.ok) return <SectionError title="Could not load new music" description="Recent releases could not be loaded." />
  return <NewMusic releases={result.value} />
}
