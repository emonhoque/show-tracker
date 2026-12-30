'use client'

// Recap 2.0 (Phase 8, refined; All time added in MAINT-14): one shared period selector (All time or an Eastern
// calendar year) over two tabs, Personal (default) and Community. The page loads the period's Recap, the owner's
// spending summary and the owner's badges; switching tabs changes only which already-loaded view is shown. Rapid
// period changes abort prior in-flight requests and ignore any stale response (B-82). Components: components/recap/.
import { RecapLoading } from '@/components/PageLoading'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { ReturningPage } from '@/components/ReturningPage'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, keptAnswer, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { useRememberedIn } from '@/lib/page-memory'
import { useAddressChoices } from '@/lib/hooks/use-address-choices'
import { useStartAddress } from '@/lib/hooks/use-start-address'
import { periodOf, RECAP_BADGES_URL, recapUrl, spendingUrl } from '@/lib/recap-urls'
import { appYear } from '@/lib/show-calendar'
import type { CostsSummary } from '@/lib/costs'
import { isLifetime, type AnyRecap, type RecapPeriod } from '@/lib/recap-stats'
import { accomplishment, artworkKeyOf, secretArtworkOf, yearAwards, type Award } from '@/lib/achievements/present'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { useAvailable, useFeature } from '@/components/features/FeatureVisibility'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { RecapStoryPlayer, generateCopySummary, toStoryRecap } from '@/components/recap/stories'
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
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import './recap.css'

// The Community tab is the second tab and the only user of the charts library (about 130 KB compressed): it loads when first opened.
const CommunityTab = dynamic(() => import('@/components/recap/RecapCommunity').then((module) => module.CommunityTab), {
  loading: () => <Skeleton className="h-64 w-full" />,
})

// The Recap artwork's drawing code comes when the member first opens it.
const RecapArtworkDialog = dynamic(() => import('@/components/recap/RecapArtworkDialog').then((module) => module.RecapArtworkDialog), { ssr: false })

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
const tabOf = (value: string | null): RecapTab => (value === 'community' ? 'community' : 'personal')

type PeriodLoad<T> =
  | { state: 'loading'; period: RecapPeriod }
  | { state: 'error'; period: RecapPeriod }
  | { state: 'ready'; period: RecapPeriod; data: T }

async function getJson<T>(url: string, signal?: AbortSignal): Promise<{ data: T; changed: boolean }> {
  const keep = answerKeeper(url)
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const data = await response.json() as T
  return { data, changed: keep(data) }
}

/** What to show while a period is read: what this tab kept of it, or nothing yet. */
function openingLoad<T>(url: string, period: RecapPeriod): PeriodLoad<T> {
  const data = keptAnswer<T>(url)
  return data ? { state: 'ready', period, data } : { state: 'loading', period }
}
/** The answer read again: the same one leaves the page as it is. */
const settled = <T,>(period: RecapPeriod, { data, changed }: { data: T; changed: boolean }) => (shown: PeriodLoad<T>): PeriodLoad<T> =>
  shown.state === 'ready' && shown.period === period && !changed ? shown : { state: 'ready', period, data }
/** A failure takes nothing away that is on screen for the same period. */
const failed = (period: RecapPeriod) => <T,>(shown: PeriodLoad<T>): PeriodLoad<T> =>
  shown.state === 'ready' && shown.period === period ? shown : { state: 'error', period }

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === 'AbortError')
}

// ---- The page ---------------------------------------------------------------------------------------------------

export default function RecapPage() {
  return <ReturningPage pageKey="recap"><Recap /></ReturningPage>
}

function Recap() {
  const drawn = useOpensDrawn()
  const router = useRouter()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [currentYear] = useState(() => appYear(new Date()))
  const address = useStartAddress()
  // Coming back with Back finds the period, the tab and the place as they were; a reload or a link finds them in the address.
  const memory = useReturnMemory('recap')
  const [selectedPeriod, setSelectedPeriod] = useRememberedIn<RecapPeriod>(memory, 'period', () => periodOf(address().get('year'), currentYear))
  const firstRecap = useFirstAnswer<AnyRecap>(recapUrl(selectedPeriod))
  const firstSpending = useFirstAnswer<CostsSummary>(spendingUrl(selectedPeriod))
  const firstBadges = useFirstAnswer<OwnBadges>(RECAP_BADGES_URL)
  const [availableYears, setAvailableYears] = useState<number[]>(() => (firstRecap?.data.availableYears?.length ? firstRecap.data.availableYears : [currentYear]))
  const [recapLoad, setRecapLoad] = useState<PeriodLoad<AnyRecap>>(firstRecap ? { state: 'ready', period: selectedPeriod, data: firstRecap.data } : { state: 'loading', period: selectedPeriod })
  const [spendingLoad, setSpendingLoad] = useState<PeriodLoad<CostsSummary>>(firstSpending ? { state: 'ready', period: selectedPeriod, data: firstSpending.data } : { state: 'loading', period: selectedPeriod })
  const [badges, setBadges] = useState<Load<OwnBadges>>(firstBadges ? { state: 'ready', data: firstBadges.data } : { state: 'loading' })
  // Spending and merch counts stand in "Your records"; with both hidden they are not read either (FT-0384).
  const spendingShown = useFeature('spending'), merchShown = useFeature('merch'), hasRecords = useAvailable('spending') && (spendingShown || merchShown), badgesOn = useAvailable('badges')
  const copy = useCopy()
  const [showStoryPlayer, setShowStoryPlayer] = useState(false)
  const [showArtwork, setShowArtwork] = useState(false)
  const artworkMounted = useOnceOpen(showArtwork)
  // The tab survives a period change: switching periods keeps the member on the view they were reading.
  const [tab, setTab] = useRememberedIn<RecapTab>(memory, 'tab', () => tabOf(address().get('tab')))

  const periodRef = useRef<RecapPeriod>(selectedPeriod)
  const communityTab = useRef<HTMLButtonElement>(null)
  const recapAbortRef = useRef<AbortController | null>(null)
  const spendingAbortRef = useRef<AbortController | null>(null)

  const fetchRecapData = useCallback(async (targetPeriod: RecapPeriod) => {
    recapAbortRef.current?.abort()
    const controller = new AbortController()
    recapAbortRef.current = controller
    setRecapLoad(openingLoad(recapUrl(targetPeriod), targetPeriod))
    try {
      const { data, changed } = await getJson<AnyRecap>(recapUrl(targetPeriod), controller.signal)
      if (controller.signal.aborted || periodRef.current !== targetPeriod) return
      if (Array.isArray(data.availableYears) && data.availableYears.length > 0) {
        setAvailableYears(data.availableYears)
      }
      setRecapLoad(settled(targetPeriod, { data, changed }))
    } catch (error) {
      if (isAbort(error, controller.signal) || periodRef.current !== targetPeriod) return
      console.error('Error fetching recap data:', error)
      setRecapLoad(failed(targetPeriod))
    }
  }, [])

  const fetchSpending = useCallback(async (targetPeriod: RecapPeriod) => {
    spendingAbortRef.current?.abort()
    const controller = new AbortController()
    spendingAbortRef.current = controller
    setSpendingLoad(openingLoad(spendingUrl(targetPeriod), targetPeriod))
    try {
      const { data, changed } = await getJson<CostsSummary>(spendingUrl(targetPeriod), controller.signal)
      if (controller.signal.aborted || periodRef.current !== targetPeriod) return
      setSpendingLoad(typeof data?.total_shows_with_costs === 'number'
        ? settled(targetPeriod, { data, changed })
        : { state: 'error', period: targetPeriod })
    } catch (error) {
      if (isAbort(error, controller.signal) || periodRef.current !== targetPeriod) return
      setSpendingLoad(failed(targetPeriod))
    }
  }, [])

  // Badges cover every year in one response, so they load once per visit rather than once per period.
  const fetchBadges = useCallback(async (quiet = false) => {
    if (!quiet) setBadges({ state: 'loading' })
    try {
      // Recap reads the collection without acknowledging new awards: they are still celebrated elsewhere.
      const { data, changed } = await getJson<OwnBadges>(RECAP_BADGES_URL)
      setBadges((shown) => (shown.state === 'ready' && !changed ? shown : { state: 'ready', data }))
    } catch {
      if (!quiet) setBadges({ state: 'error' })
    }
  }, [])

  const recapGiven = firstRecap?.current === true
  const spendingGiven = firstSpending?.current === true || !hasRecords
  // Loaded alongside the profile, not after it: the routes verify the session themselves (P9-27).
  useEffect(() => {
    periodRef.current = selectedPeriod
    let active = true
    queueMicrotask(() => {
      if (!active) return
      // What came with the page is not read again.
      if (!recapGiven) void fetchRecapData(selectedPeriod)
      if (!spendingGiven) void fetchSpending(selectedPeriod)
    })
    return () => {
      active = false
      recapAbortRef.current?.abort()
      spendingAbortRef.current?.abort()
    }
  }, [selectedPeriod, fetchRecapData, fetchSpending, recapGiven, spendingGiven])

  const badgesGiven = firstBadges?.current === true
  const badgesKept = firstBadges !== null
  useEffect(() => {
    if (badgesOn && !badgesGiven) queueMicrotask(() => void fetchBadges(badgesKept))
  }, [fetchBadges, badgesOn, badgesGiven, badgesKept])

  const changePeriod = useCallback((next: RecapPeriod) => {
    periodRef.current = next
    setShowStoryPlayer(false)
    setShowArtwork(false)
    setSelectedPeriod(next)
  }, [setSelectedPeriod])

  useAddressChoices({ year: selectedPeriod === currentYear ? null : String(selectedPeriod), tab: tab === 'personal' ? null : tab }, (now) => {
    const period = periodOf(now.get('year'), currentYear)
    if (period !== selectedPeriod) changePeriod(period)
    setTab(tabOf(now.get('tab')))
  })

  const awardsList: Load<Award[]> = useMemo(() => {
    if (badges.state !== 'ready') return badges
    return { state: 'ready', data: badges.data.awards ?? [] }
  }, [badges])

  const recapData = recapLoad.state === 'ready' && recapLoad.period === selectedPeriod && recapLoad.data.year === selectedPeriod
    ? recapLoad.data
    : null
  useReturnedScroll(memory, drawn && Boolean(profile) && recapData !== null)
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

  if (!drawn || !profile) {
    return (
      <ProfileShell title="Recap">
        <RecapLoading />
      </ProfileShell>
    )
  }

  const quiet = recapData !== null && recapData.personal.totalShows === 0
  const records = hasRecords && <RecapRecords year={selectedPeriod} load={spending} onRetry={() => void fetchSpending(selectedPeriod)} quiet={quiet} />
  // That year's editions, lifetime awards achieved that year and the year's earned secrets (MAINT-12 §8), or the whole
  // collection. A lifetime award is never placed in a year by its recorded date.
  const drawer = badgesOn && <RecapDrawer key={selectedPeriod} period={selectedPeriod} load={awardsList} onRetry={() => void fetchBadges()} quiet={quiet} />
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
                {spendingShown && <><li>Spending is yours alone and comes from the expenses you recorded; it is never part of the community figures, your story or the copied summary.</li>
                <li>Per artist attendance divides attended spending by the artists you saw at each attended show, estimating one artist for a show with no lineup. That estimate affects spending only.</li></>}
              </ul>
            </details>}
          </div>
        </FinancialPrivacyProvider>
      </ProfileShell>

      {recapData && recapData.personal.totalShows > 0 && artworkMounted && (
        <RecapArtworkDialog open={showArtwork} onOpenChange={setShowArtwork} recap={recapData} displayName={profile.display_name} />
      )}

      {showStoryPlayer && storyRecap && (
        <RecapStoryPlayer recap={storyRecap} onClose={() => setShowStoryPlayer(false)} />
      )}
    </>
  )
}
