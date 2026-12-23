'use client'

// Recap 2.0 (Phase 8, refined; All time added in MAINT-14): one shared period selector (All time or an Eastern
// calendar year) over two tabs, Personal (default) and Community. The page loads the period's Recap, the owner's
// spending summary and the owner's badges; switching tabs changes only which already-loaded view is shown. Rapid
// period changes abort prior in-flight requests and ignore any stale response (B-82). Components: components/recap/.
import { RecapLoading } from '@/components/PageLoading'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { showYear } from '@/lib/show-calendar'
import type { CostsSummary } from '@/lib/costs'
import { isLifetime, type AnyRecap, type RecapPeriod } from '@/lib/recap-stats'
import { accomplishment, artworkKeyOf, secretArtworkOf, yearAwards, type Award } from '@/lib/achievements/present'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { RecapStoryPlayer, generateCopySummary, toStoryRecap } from '@/components/recap/stories'
import { RecapArtworkDialog } from '@/components/recap/RecapArtworkDialog'
import type { StoryBadge } from '@/components/recap/stories/types'
import { PersonalTab, RecapHero } from '@/components/recap/RecapPersonal'
import { RecapDrawer } from '@/components/recap/RecapDrawer'
import { RecapRecords } from '@/components/recap/RecapRecords'
import type { Load } from '@/components/recap/RecapParts'
import { LifetimePersonalTab } from '@/components/recap/RecapAllTime'
import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/ui/skeleton'
import { NativeSelect } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ErrorState } from '@/components/ui/state-panel'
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

function storyBadge(award: Award): StoryBadge {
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
  // Coming back with Back finds the period, the tab and the place as they were.
  const memory = useReturnMemory('recap')
  const [selectedPeriod, setSelectedPeriod] = useRememberedIn<RecapPeriod>(memory, 'period', currentYear)
  const [availableYears, setAvailableYears] = useState<number[]>(() => [currentYear])
  const [recapLoad, setRecapLoad] = useState<PeriodLoad<AnyRecap>>({ state: 'loading', period: selectedPeriod })
  const [spendingLoad, setSpendingLoad] = useState<PeriodLoad<CostsSummary>>({ state: 'loading', period: selectedPeriod })
  const [badges, setBadges] = useState<Load<OwnBadges>>({ state: 'loading' })
  const copy = useCopy()
  const [showStoryPlayer, setShowStoryPlayer] = useState(false)
  const [showArtwork, setShowArtwork] = useState(false)
  // The tab survives a period change: switching periods keeps the member on the view they were reading.
  const [tab, setTab] = useRememberedIn<RecapTab>(memory, 'tab', 'personal')

  const periodRef = useRef<RecapPeriod>(selectedPeriod)
  const communityTab = useRef<HTMLButtonElement>(null)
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
    setSelectedPeriod(next)
  }, [setSelectedPeriod])

  const awardsList: Load<Award[]> = useMemo(() => {
    if (badges.state !== 'ready') return badges
    return { state: 'ready', data: badges.data.awards ?? [] }
  }, [badges])

  const recapData = recapLoad.state === 'ready' && recapLoad.period === selectedPeriod && recapLoad.data.year === selectedPeriod
    ? recapLoad.data
    : null
  useReturnedScroll(memory, mounted && Boolean(profile) && recapData !== null)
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
    const awards = badges.state === 'ready' ? yearAwards(badges.data.awards ?? [], recapData.year) : []
    return toStoryRecap(recapData, { id: profile.id, displayName: profile.display_name }, awards.map(storyBadge))
  }, [recapData, profile, selectedPeriod, badges])

  const handleCopySummary = async () => {
    if (!storyRecap) return
    await copy(generateCopySummary(storyRecap), 'Summary')
  }

  if (profileFailed) return <ProfileLoadError page="Recap" onRetry={retryProfile} />

  if (!mounted || !profile) {
    return (
      <ProfileShell title="Recap">
        <RecapLoading />
      </ProfileShell>
    )
  }

  const quiet = recapData !== null && recapData.personal.totalShows === 0
  const records = <RecapRecords year={selectedPeriod} load={spending} onRetry={() => void fetchSpending(selectedPeriod)} quiet={quiet} />
  // That year's editions, lifetime awards achieved that year and the year's earned secrets (MAINT-12 §8), or the whole
  // collection. A lifetime award is never placed in a year by its recorded date.
  const drawer = <RecapDrawer key={selectedPeriod} period={selectedPeriod} load={awardsList} onRetry={() => void fetchBadges()} quiet={quiet} />
  const openCommunity = () => {
    setTab('community')
    // The button that was pressed goes away with the Personal view: keep the keyboard on the view that replaced it.
    communityTab.current?.focus()
  }
  const isAllTime = selectedPeriod === 'all'
  // The chosen year is offered before the answer that lists the others arrives.
  const years = [...new Set([currentYear, ...(selectedPeriod === 'all' ? [] : [selectedPeriod]), ...availableYears])].sort((a, b) => b - a)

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
                  <TabsTrigger ref={communityTab} value="community">Community</TabsTrigger>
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
                        badges={drawer}
                        records={records}
                        onPlay={() => setShowStoryPlayer(true)}
                        onCopy={handleCopySummary}
                        onDownload={() => setShowArtwork(true)}
                        onPickYear={(year) => changePeriod(year)}
                        onShows={() => router.push('/shows')}
                      />
                    ) : (
                      <PersonalTab
                        key={recapData.year}
                        data={recapData}
                        hero={(
                          <RecapHero
                            data={recapData}
                            onPlay={() => setShowStoryPlayer(true)}
                            onCopy={handleCopySummary}
                            onDownload={() => setShowArtwork(true)}
                            onCommunity={openCommunity}
                            onPickPeriod={changePeriod}
                            onShows={() => router.push('/shows')}
                          />
                        )}
                        badges={drawer}
                        records={records}
                      />
                    )}
                  </TabsContent>
                  <TabsContent value="community">
                    <CommunityTab data={recapData} viewerId={profile.id} onPickYear={(year) => changePeriod(year)} />
                  </TabsContent>
                </>
              )}
            </Tabs>

            {!loading && <details className="recap-method">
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
                <li>Artist and venue lists go by count, and equal counts stand together. Within a count, artists are listed by headlining, then support, then most recent, then name; venues by most recent visit, then name.</li>
                <li>The leaderboard gives equal totals the same rank (marked =).</li>
                <li>Imported history not yet claimed by an account appears under its original name, without a profile link.</li>
                <li>Spending is yours alone and comes from the expenses you recorded; it is never part of the community figures, your story or the copied summary.</li>
                <li>Per artist attendance divides attended spending by the artists recorded at each attended show, estimating one artist for a show with no lineup. That estimate affects spending only.</li>
              </ul>
            </details>}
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
