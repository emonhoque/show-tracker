'use client'

// Recap 2.0 (Phase 8, refined; All time added in MAINT-14): one shared period selector (All time or an Eastern
// calendar year) over two tabs, Personal (default) and Community. The page loads the period's Recap, the owner's
// spending summary and the owner's badges; switching tabs changes only which already-loaded view is shown. Rapid
// period changes abort prior in-flight requests and ignore any stale response (B-82). Components: components/recap/.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarDays } from 'lucide-react'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useIsClient } from '@/lib/hooks/browser-state'
import { showYear } from '@/lib/show-calendar'
import type { CostsSummary } from '@/lib/costs'
import { isLifetime, type AnyRecap, type RecapPeriod } from '@/lib/recap-stats'
import { accomplishment, artworkKeyOf, awardsAchievedIn, recapAwards, secretArtworkOf, type Award } from '@/lib/achievements/present'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { RecapStoryPlayer, generateCopySummary, toStoryRecap } from '@/components/recap/stories'
import { RecapArtworkDialog } from '@/components/recap/RecapArtworkDialog'
import { BadgeGallery, PersonalTab, RecapHero, SpendingPanel, type Load, type YearBadge } from '@/components/recap/RecapPersonal'
import { LifetimePersonalTab } from '@/components/recap/RecapAllTime'
import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { NativeSelect } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useCopy } from '@/lib/hooks/use-copy'
import './recap.css'

// The Community tab is the second tab and the only user of the charts library (about 130 KB compressed): it loads when first opened.
const CommunityTab = dynamic(() => import('@/components/recap/RecapCommunity').then((module) => module.CommunityTab), {
  loading: () => <Skeleton className="h-64 w-full" />,
})

interface Profile {
  id: string
  display_name: string
}

/** The member's own awards as /api/badges returns them (owner-only; secret ones are theirs alone). */
interface OwnBadges { awards?: Award[] }

function yearBadge(award: Award): YearBadge {
  return { key: award.id, name: award.name, description: accomplishment(award), artworkKey: artworkKeyOf(award),
    secret: !!award.secret, secretArtwork: secretArtworkOf(award) }
}

type RecapTab = 'personal' | 'community'

type PeriodLoad<T> =
  | { state: 'loading'; period: RecapPeriod }
  | { state: 'error'; period: RecapPeriod }
  | { state: 'ready'; period: RecapPeriod; data: T }

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json() as Promise<T>
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === 'AbortError')
}

// ---- The page ---------------------------------------------------------------------------------------------------

export default function RecapPage() {
  const mounted = useIsClient()
  const router = useRouter()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [currentYear] = useState(() => showYear(new Date()))
  const [selectedPeriod, setSelectedPeriod] = useState<RecapPeriod>(currentYear)
  const [availableYears, setAvailableYears] = useState<number[]>(() => [currentYear])
  const [recapLoad, setRecapLoad] = useState<PeriodLoad<AnyRecap>>({ state: 'loading', period: currentYear })
  const [spendingLoad, setSpendingLoad] = useState<PeriodLoad<CostsSummary>>({ state: 'loading', period: currentYear })
  const [badges, setBadges] = useState<Load<OwnBadges>>({ state: 'loading' })
  const copy = useCopy()
  const [copySuccess, setCopySuccess] = useState(false)
  const [showStoryPlayer, setShowStoryPlayer] = useState(false)
  const [showArtwork, setShowArtwork] = useState(false)
  // The tab survives a period change: switching periods keeps the member on the view they were reading.
  const [tab, setTab] = useState<RecapTab>('personal')

  const periodRef = useRef<RecapPeriod>(selectedPeriod)
  const recapAbortRef = useRef<AbortController | null>(null)
  const spendingAbortRef = useRef<AbortController | null>(null)

  const fetchRecapData = useCallback(async (targetPeriod: RecapPeriod) => {
    recapAbortRef.current?.abort()
    const controller = new AbortController()
    recapAbortRef.current = controller
    setRecapLoad({ state: 'loading', period: targetPeriod })
    try {
      const data = await getJson<AnyRecap>(`/api/recap?year=${targetPeriod}`, controller.signal)
      if (controller.signal.aborted || periodRef.current !== targetPeriod) return
      if (Array.isArray(data.availableYears) && data.availableYears.length > 0) {
        setAvailableYears(data.availableYears)
      }
      setRecapLoad({ state: 'ready', period: targetPeriod, data })
    } catch (error) {
      if (isAbort(error, controller.signal) || periodRef.current !== targetPeriod) return
      console.error('Error fetching recap data:', error)
      setRecapLoad({ state: 'error', period: targetPeriod })
    }
  }, [])

  const fetchSpending = useCallback(async (targetPeriod: RecapPeriod) => {
    spendingAbortRef.current?.abort()
    const controller = new AbortController()
    spendingAbortRef.current = controller
    setSpendingLoad({ state: 'loading', period: targetPeriod })
    try {
      const data = await getJson<CostsSummary>(`/api/costs/summary?year=${targetPeriod}`, controller.signal)
      if (controller.signal.aborted || periodRef.current !== targetPeriod) return
      setSpendingLoad(typeof data?.total_shows_with_costs === 'number'
        ? { state: 'ready', period: targetPeriod, data }
        : { state: 'error', period: targetPeriod })
    } catch (error) {
      if (isAbort(error, controller.signal) || periodRef.current !== targetPeriod) return
      setSpendingLoad({ state: 'error', period: targetPeriod })
    }
  }, [])

  // Badges cover every year in one response, so they load once per visit rather than once per period.
  const fetchBadges = useCallback(async () => {
    setBadges({ state: 'loading' })
    try {
      // Recap reads the collection without acknowledging new awards: they are still celebrated elsewhere.
      setBadges({ state: 'ready', data: await getJson<OwnBadges>('/api/badges?acknowledge=false') })
    } catch {
      setBadges({ state: 'error' })
    }
  }, [])

  // Loaded alongside the profile, not after it: the routes verify the session themselves (P9-27).
  useEffect(() => {
    periodRef.current = selectedPeriod
    let active = true
    queueMicrotask(() => {
      if (!active) return
      void fetchRecapData(selectedPeriod)
      void fetchSpending(selectedPeriod)
    })
    return () => {
      active = false
      recapAbortRef.current?.abort()
      spendingAbortRef.current?.abort()
    }
  }, [selectedPeriod, fetchRecapData, fetchSpending])

  useEffect(() => {
    queueMicrotask(() => void fetchBadges())
  }, [fetchBadges])

  const changePeriod = useCallback((next: RecapPeriod) => {
    periodRef.current = next
    setShowStoryPlayer(false)
    setShowArtwork(false)
    setCopySuccess(false)
    setSelectedPeriod(next)
  }, [])

  const yearBadges: Load<YearBadge[]> = useMemo(() => {
    if (badges.state !== 'ready' || selectedPeriod === 'all') return badges.state === 'ready' ? { state: 'ready', data: [] } : badges
    // That year's editions, lifetime awards achieved that year and the year's earned secrets, highest tiers first
    // (MAINT-12 §8). A lifetime award is never placed in a year by its recorded date.
    return {
      state: 'ready',
      data: recapAwards(badges.data.awards ?? [], selectedPeriod).map(yearBadge),
    }
  }, [badges, selectedPeriod])

  const awardsList: Load<Award[]> = useMemo(() => {
    if (badges.state !== 'ready') return badges
    return { state: 'ready', data: badges.data.awards ?? [] }
  }, [badges])

  const recapData = recapLoad.state === 'ready' && recapLoad.period === selectedPeriod && recapLoad.data.year === selectedPeriod
    ? recapLoad.data
    : null
  const loading = recapLoad.period !== selectedPeriod || recapLoad.state === 'loading'
  const loadError = recapLoad.period === selectedPeriod && recapLoad.state === 'error'
  const spending: Load<CostsSummary> = spendingLoad.period !== selectedPeriod
    ? { state: 'loading' }
    : spendingLoad.state === 'ready'
      ? { state: 'ready', data: spendingLoad.data }
      : { state: spendingLoad.state }

  const storyRecap = useMemo(() => {
    if (!recapData || !profile || recapData.year !== selectedPeriod) return null
    if (isLifetime(recapData)) {
      return toStoryRecap(recapData, { id: profile.id, displayName: profile.display_name }, badges.state === 'ready' ? (badges.data.awards ?? []) : [])
    }
    const awards = badges.state === 'ready' ? awardsAchievedIn(badges.data.awards ?? [], recapData.year) : []
    return toStoryRecap(recapData, { id: profile.id, displayName: profile.display_name }, awards.map(yearBadge))
  }, [recapData, profile, selectedPeriod, badges])

  const handleCopySummary = async () => {
    if (!storyRecap) return
    if (!(await copy(generateCopySummary(storyRecap), 'Summary'))) return
    setCopySuccess(true)
    setTimeout(() => setCopySuccess(false), 2000)
  }

  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  if (!mounted || !profile) {
    return (
      <ProfileShell title="Recap">
        <div className="grid min-h-[50dvh] place-items-center py-8" role="status">
          <div className="text-center">
            <Spinner size="lg" className="mx-auto" />
            <p className="mt-2 text-muted-foreground">Loading…</p>
          </div>
        </div>
      </ProfileShell>
    )
  }

  const spendingPanel = <SpendingPanel year={selectedPeriod} load={spending} onRetry={() => void fetchSpending(selectedPeriod)} />
  const badgePanel = selectedPeriod === 'all' ? null : (
    <BadgeGallery key={selectedPeriod} year={selectedPeriod} load={yearBadges} onRetry={() => void fetchBadges()} />
  )
  const isAllTime = selectedPeriod === 'all'
  const isCurrentYear = selectedPeriod === currentYear
  const years = availableYears.includes(currentYear) ? availableYears : [currentYear, ...availableYears]

  return (
    <>
      <ProfileShell title="Recap">
        <FinancialPrivacyProvider followPreference>
          <div className="recap">
            <Tabs value={tab} onValueChange={(value) => setTab(value as RecapTab)} className="recap-tabs">
              <div className="recap-toolbar">
                <NativeSelect
                  aria-label="Recap period"
                  wrapperClassName="recap-period"
                  value={String(selectedPeriod)}
                  onChange={(event) => changePeriod(event.target.value === 'all' ? 'all' : Number(event.target.value))}
                >
                  <option value="all">All time</option>
                  {years.map((year) => <option key={year} value={year}>{year}</option>)}
                </NativeSelect>
                <TabsList className="recap-tablist" aria-label="Recap view">
                  <TabsTrigger value="personal">Personal</TabsTrigger>
                  <TabsTrigger value="community">Community</TabsTrigger>
                </TabsList>
              </div>

              {loading ? (
                <div className="recap-tab" aria-hidden="true">
                  <Skeleton className="h-64 rounded-card" />
                  <Skeleton className="h-48 rounded-card" />
                </div>
              ) : loadError ? (
                <ErrorState title="Your recap could not be loaded" description="Check your connection and try again." onRetry={() => void fetchRecapData(selectedPeriod)} />
              ) : !recapData ? null : (
                <>
                  <TabsContent value="personal">
                    {isLifetime(recapData) ? (
                      <LifetimePersonalTab
                        data={recapData}
                        copied={copySuccess}
                        awards={awardsList}
                        onRetryAwards={() => void fetchBadges()}
                        spending={spendingPanel}
                        onPlay={() => setShowStoryPlayer(true)}
                        onCopy={handleCopySummary}
                        onDownload={() => setShowArtwork(true)}
                        onPickYear={(year) => changePeriod(year)}
                        onShows={() => router.push('/shows')}
                      />
                    ) : recapData.community.showsHeld === 0 ? (
                      <div className="recap-tab">
                        <EmptyState
                          icon={CalendarDays}
                          title={`No shows in ${recapData.year}${isCurrentYear ? ' yet' : ''}`}
                          description={`There are no shows to recap for ${recapData.year}.`}
                          actionLabel="Go to Shows"
                          onAction={() => router.push('/shows')}
                        />
                        {badgePanel}
                        {spendingPanel}
                      </div>
                    ) : (
                      <PersonalTab
                        data={recapData}
                        hero={<RecapHero data={recapData} copied={copySuccess} onPlay={() => setShowStoryPlayer(true)} onCopy={handleCopySummary} onDownload={() => setShowArtwork(true)} />}
                        badges={badgePanel}
                        spending={spendingPanel}
                      />
                    )}
                  </TabsContent>
                  <TabsContent value="community">
                    <CommunityTab data={recapData} viewerId={profile.id} onPickYear={(year) => changePeriod(year)} />
                  </TabsContent>
                </>
              )}
            </Tabs>

            <details className="recap-method">
              <summary>How Recap counts</summary>
              <ul>
                <li>A show counts as attended once it has started and the member’s response is Went. Maybe, Didn’t go and upcoming shows never count.</li>
                {isAllTime && (
                  <li>All time covers every show recorded in Show Tracker, not every concert you have ever been to. The current year is still in progress.</li>
                )}
                <li>Years are Eastern calendar years. Every show counts on its own, including shows in a group.</li>
                <li>Artists counts each distinct artist once across your attended shows. Rankings count each artist once per attended show.</li>
                {isAllTime && (
                  <li>An artist or venue seen in several years counts once; each show still counts as a visit.</li>
                )}
                <li>Venues: every recorded venue counts. Placeholder venues such as TBA are excluded.</li>
                {!isAllTime && (
                  <li>Per month divides your shows by the months the year covers: 12 for a finished year, January through the current month for the year so far.</li>
                )}
                {isAllTime && (
                  <li>Busiest month is one particular month of one year. Streaks and breaks carry across New Year.</li>
                )}
                <li>Your artist and venue lists show counts. Equal counts are equal: artists are listed by headlining, then support, then most recent, then name; venues by most recent visit, then name.</li>
                <li>Community lists and the leaderboard add a shared rank: equal totals share it (marked =).</li>
                <li>Imported history not yet claimed by an account appears under its original name, without a profile link.</li>
                <li>Spending is yours alone and comes from the expenses you recorded; it is never part of the community figures, your story or the copied summary.</li>
                <li>Per artist attendance divides attended spending by the artists recorded at each attended show, estimating one artist for a show with no lineup. That estimate affects spending only.</li>
              </ul>
            </details>
          </div>
        </FinancialPrivacyProvider>
      </ProfileShell>

      {recapData && recapData.personal.totalShows > 0 && (
        <RecapArtworkDialog open={showArtwork} onOpenChange={setShowArtwork} recap={recapData} displayName={profile.display_name} />
      )}

      {showStoryPlayer && storyRecap && (
        <RecapStoryPlayer recap={storyRecap} onClose={() => setShowStoryPlayer(false)} />
      )}
    </>
  )
}
