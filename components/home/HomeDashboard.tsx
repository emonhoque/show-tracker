import { Suspense, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { ArrowRight } from 'lucide-react'
import { HomeInstallInvitation } from '@/components/install/HomeInstallInvitation'
import { ReturnScroll } from '@/components/ReturnScroll'
import type { HomeChecklist } from '@/lib/account-checklist'
import type { ReviewPrompt } from '@/lib/attendance-review/trigger'
import { firstName } from '@/lib/dashboard/format'
import type { AttendanceStats, BadgeCounts, DashboardBadge, DashboardPlans, GoingByShow, HomeRelease, Loaded, Plan } from '@/lib/dashboard/types'
import type { HomeExplore as HomeExploreData } from '@/lib/explore/read.server'
import type { GoalView } from '@/lib/goals'
import type { Memory } from '@/lib/on-this-day'
import { appDay } from '@/lib/show-calendar'
import { AccountChecklist } from './AccountChecklist'
import { CommunityShows } from './CommunityShows'
import { HomeExplore } from './HomeExplore'
import { KeptPage } from '@/components/KeptPage'
import { HomePlans } from './HomePlans'
import { CommunitySkeleton, PlansSkeleton, ReleasesSkeleton, YearSkeleton } from './HomeSkeletons'
import { HomeYear } from './HomeYear'
import { NewMemberStart } from './NewMemberStart'
import { NewMusic } from './NewMusic'
import { OnThisDay } from './OnThisDay'
import { PendingShows } from './PendingShows'
import { ReviewCard } from './ReviewCard'
import { SectionError } from './SectionError'
import { SectionHeader } from './SectionHeader'
import './home.css'

/** Each read starts before render and never rejects: a failure arrives as `{ ok: false }` and costs its own section only. */
export interface HomeDashboardProps {
  /** Used in the new member's welcome only, so nothing waits for it. */
  displayName: Promise<string | null>
  /** The server's time for this page. */
  now: string
  plans: Promise<Loaded<DashboardPlans>>
  /** The other members going to the shows on the page. A failed read leaves their line out. */
  going: Promise<Loaded<GoingByShow>>
  /** The community's next shows, read only for a member with no plans; null for everyone else. */
  community: Promise<Loaded<Plan[]> | null>
  attendance: Promise<Loaded<AttendanceStats>>
  earnedBadges: Promise<Loaded<{ counts: BadgeCounts; recent: DashboardBadge[] }>>
  /** The running goals closest to done, only for a member who has goals. A failed read shows nothing. */
  goals: Promise<Loaded<GoalView[]>>
  releases: Promise<Loaded<HomeRelease[]>>
  /** FT-0018: the optional account checklist, or a new member's Getting started (FT-0380). A failed read shows nothing. */
  checklist: Promise<Loaded<HomeChecklist>>
  /** V2.1 Task 6: shows the member could review now (optional post-show review). A failed read shows nothing. */
  reviews: Promise<Loaded<ReviewPrompt[]>>
  /** FT-0392: the member's shows on this date in earlier years; most days none. A failed read shows nothing. */
  memories: Promise<Loaded<Memory[]>>
  /** V2.2 WS-K: Explore Show Tracker; nothing unless a guide is published and not closed. A failed read shows nothing. */
  explore: Promise<Loaded<HomeExploreData | null>>
  /** Everything above has been read already: the page is sent in one piece. */
  whole?: boolean
}

/**
 * Home: the next show and what this moment calls for, the plans after it, the member's year, then new music. The markup is in the order it
 * is seen at every width, so nothing is reordered for the keyboard or a screen reader. Each part streams in behind its own skeleton.
 */
export async function HomeDashboard(props: HomeDashboardProps) {
  // Waiting for a part here puts it into the page itself. A part that follows, however closely, is first shown as its skeleton, and React
  // then leaves that on screen for 0.3 seconds. The boundaries stay in both cases, so a Home that is read again keeps its place and focus.
  const ready = async (part: (props: HomeDashboardProps) => Promise<ReactNode>) => (props.whole ? await part(props) : null)
  const [start, review, plans, year, music] = await Promise.all([ready(Start), ready(Review), ready(Plans), ready(Year), ready(Music)])
  return (
    <main id="main-content" tabIndex={-1} className="home-page">
      <ReturnScroll pageKey="home" />
      <h1 className="sr-only">Home</h1>
      <KeptPage page="home" drawnAt={props.now} waiting={<HomeWaiting />}>
      {/* Together, so neither card above the next show ever pushes it once it is on screen; it does not wait long for them. */}
      <Suspense fallback={<PlansSkeleton />}>
        {props.whole ? start : <Start {...props} />}
        {props.whole ? review : <Review {...props} />}
        {props.whole ? plans : <Plans {...props} />}
      </Suspense>
      <HomeInstallInvitation />
      <Suspense fallback={<YearSkeleton />}>{props.whole ? year : <Year {...props} />}</Suspense>
      <section aria-labelledby="home-music-title" className="home-music">
        <SectionHeader id="home-music-title" title="New music" href="/music" linkLabel="All releases" />
        <Suspense fallback={<ReleasesSkeleton />}>{props.whole ? music : <Music {...props} />}</Suspense>
      </section>
      <Suspense fallback={null}><Foot {...props} /></Suspense>
      </KeptPage>
    </main>
  )
}

/** Home while a new one is on its way and the old one must not be shown any more. */
function HomeWaiting() {
  return <><PlansSkeleton /><YearSkeleton /></>
}

/** How long the next show waits for a card above it once it is ready itself; a slower card is left for the next visit. */
const CARD_PATIENCE_MS = 400

const lateAfter = (plans: Promise<unknown>) => plans.then(() => new Promise<null>((resolve) => { setTimeout(resolve, CARD_PATIENCE_MS, null) }))

/** For a new member only: Getting started, and the installed app's one offer of notifications. */
async function Start({ checklist, plans }: Pick<HomeDashboardProps, 'checklist' | 'plans'>) {
  const result = await Promise.race([checklist, lateAfter(plans)])
  return result?.ok && result.value.start ? <NewMemberStart items={result.value.start} /> : null
}

async function Review({ reviews, plans }: Pick<HomeDashboardProps, 'reviews' | 'plans'>) {
  const result = await Promise.race([reviews, lateAfter(plans)])
  return result?.ok && result.value.length > 0 ? <ReviewCard prompts={result.value} /> : null
}

async function Plans({ plans, now, going, memories, ...rest }: HomeDashboardProps) {
  const [result, past] = await Promise.all([plans, Promise.race([memories, lateAfter(plans)])])
  if (!result.ok) return <SectionError title="Could not load your next show" description="Your plans could not be loaded. Check your connection and try again." />
  return (
    <>
    <HomePlans plans={result.value.plans} later={result.value.later} now={now} going={going}
      memories={past?.ok && past.value.length > 0 ? <OnThisDay memories={past.value} day={appDay(now)} /> : null}
      empty={result.value.plans.length > 0
        ? <NoPlans title="Nothing planned" />
        : <Suspense fallback={<CommunitySkeleton />}><NothingPlanned {...rest} now={now} going={going} /></Suspense>} />
    <PendingShows shows={result.value.pending} />
    </>
  )
}

function NoPlans({ title, children, text }: { title: string; text?: string; children?: React.ReactNode }) {
  return (
    <section className="home-open" aria-labelledby="home-open-title">
      <h2 id="home-open-title" className="home-timing">{title}</h2>
      {text && <p className="home-open-text">{text}</p>}
      {children}
      <Link href="/shows" className="home-more-link">All shows<ArrowRight aria-hidden="true" /></Link>
    </section>
  )
}

/** Without plans: a welcome for a member who has not been to a show yet, and the community's next three for everyone. */
async function NothingPlanned({ community, attendance, displayName, now, going }: Omit<HomeDashboardProps, 'plans' | 'memories'>) {
  const [next, history, fullName] = await Promise.all([community, attendance, displayName])
  const isNew = history.ok && history.value.allTime.pastShows === 0
  const name = firstName(fullName)
  const title = isNew ? `Welcome${name ? `, ${name}` : ''}` : 'Nothing planned'
  const lead = isNew ? 'Say which shows you’re going to and Home fills in around them. ' : ''
  if (!next || !next.ok) {
    return <NoPlans title={title} text={lead || undefined}><SectionError title="Could not load the next shows" description="The community’s next shows could not be loaded." /></NoPlans>
  }
  if (next.value.length === 0) return <NoPlans title={title} text="No shows are on the community’s calendar yet. Shows you mark Going or Maybe will appear here." />
  return (
    <NoPlans title={title} text={`${lead}The next shows on the community’s calendar:`}>
      <CommunityShows plans={next.value} now={now} going={going} />
    </NoPlans>
  )
}

/** A member with no history, badges or goals has no year to show yet. */
async function Year({ attendance, earnedBadges, goals }: Pick<HomeDashboardProps, 'attendance' | 'earnedBadges' | 'goals'>) {
  const [shows, badges, running] = await Promise.all([attendance, earnedBadges, goals])
  if (!shows.ok) {
    return (
      <section aria-labelledby="home-year-title">
        <SectionHeader id="home-year-title" title="Your activity" href="/profile" linkLabel="My Shows" />
        <SectionError title="Could not load your activity" description="Your statistics could not be loaded, so none are shown rather than partial figures." />
      </section>
    )
  }
  const { year, thisYear, allTime } = shows.value
  const targets = running.ok ? running.value : []
  if (allTime.pastShows === 0 && targets.length === 0 && badges.ok && badges.value.counts.allTime === 0) return null
  return (
    <HomeYear year={year} goals={targets} badges={badges.ok ? badges.value.recent : null}
      thisYear={{ ...thisYear, badges: badges.ok ? badges.value.counts.thisYear : null }}
      allTime={{ ...allTime, badges: badges.ok ? badges.value.counts.allTime : null }} />
  )
}

async function Music({ releases }: Pick<HomeDashboardProps, 'releases'>) {
  const result = await releases
  if (!result.ok) return <SectionError title="Could not load new music" description="Recent releases could not be loaded." />
  return <NewMusic releases={result.value} />
}

/** One quiet line at the foot, never two: finishing the profile first, then Explore. A new member has Getting started instead of the first. */
async function Foot({ checklist, explore }: Pick<HomeDashboardProps, 'checklist' | 'explore'>) {
  const [list, guide] = await Promise.all([checklist, explore])
  if (list.ok && list.value.items.length > 0) return <AccountChecklist items={list.value.items} />
  return guide.ok && guide.value ? <HomeExplore explore={guide.value} /> : null
}
