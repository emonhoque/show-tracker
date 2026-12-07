'use client'

// Recap 2.0 (Phase 8, refined): one shared year selector over two tabs, Personal (default) and Community. The page
// loads the year's Recap, the owner's spending summary and the owner's badges once per year; switching tabs only
// changes which already-loaded view is shown. Components: components/recap/ (DESIGN.md §11.4).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarDays } from 'lucide-react'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useIsClient } from '@/lib/hooks/browser-state'
import { showYear } from '@/lib/show-calendar'
import type { CostsSummary } from '@/lib/costs'
import { FIRST_RECAP_YEAR, type RecapData } from '@/lib/recap-stats'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { RecapStoryPlayer, generateCopySummary, toStoryRecap } from '@/components/recap/stories'
import { RecapArtworkDialog } from '@/components/recap/RecapArtworkDialog'
import { BadgeGallery, PersonalTab, RecapHero, SpendingPanel, type Load, type YearBadge } from '@/components/recap/RecapPersonal'
import { CommunityTab } from '@/components/recap/RecapCommunity'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { YearSelector } from '@/components/ui/year-selector'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import './recap.css'

interface Profile {
  id: string
  display_name: string
}

/** The member's own badges as /api/badges returns them (owner-only; secret ones are theirs alone). */
interface OwnBadge { key: string; name: string; description: string; category?: string; unlocked: boolean; image_url: string | null }
interface OwnBadges {
  years?: Array<{ year: number; badges: OwnBadge[] }>
  secretArtists?: Array<OwnBadge & { scope: 'lifetime' | 'year'; scope_year: number | null }>
}

type RecapTab = 'personal' | 'community'

function yearOptions(): number[] {
  const years: number[] = []
  for (let year = showYear(new Date()); year >= FIRST_RECAP_YEAR; year--) years.push(year)
  return years
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json() as Promise<T>
}

// ---- The page ---------------------------------------------------------------------------------------------------

export default function RecapPage() {
  const mounted = useIsClient()
  const router = useRouter()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [selectedYear, setSelectedYear] = useState(() => showYear(new Date()))
  const [recapData, setRecapData] = useState<RecapData | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [spending, setSpending] = useState<Load<CostsSummary>>({ state: 'loading' })
  const [badges, setBadges] = useState<Load<OwnBadges>>({ state: 'loading' })
  const [copySuccess, setCopySuccess] = useState(false)
  const [showStoryPlayer, setShowStoryPlayer] = useState(false)
  const [showArtwork, setShowArtwork] = useState(false)
  // The tab survives a year change: switching years keeps the member on the view they were reading.
  const [tab, setTab] = useState<RecapTab>('personal')

  const fetchRecapData = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      setRecapData(await getJson<RecapData>(`/api/recap?year=${selectedYear}`))
    } catch (error) {
      // Never leave the previous year's numbers under the new year's heading.
      console.error('Error fetching recap data:', error)
      setRecapData(null)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [selectedYear])

  const fetchSpending = useCallback(async () => {
    setSpending({ state: 'loading' })
    try {
      const data = await getJson<CostsSummary>(`/api/costs/summary?year=${selectedYear}`)
      setSpending(typeof data?.total_shows_with_costs === 'number' ? { state: 'ready', data } : { state: 'error' })
    } catch {
      setSpending({ state: 'error' })
    }
  }, [selectedYear])

  // Badges cover every year in one response, so they load once per visit rather than once per year.
  const fetchBadges = useCallback(async () => {
    setBadges({ state: 'loading' })
    try {
      setBadges({ state: 'ready', data: await getJson<OwnBadges>('/api/badges') })
    } catch {
      setBadges({ state: 'error' })
    }
  }, [])

  useEffect(() => {
    if (!profile) return
    queueMicrotask(() => { void fetchRecapData(); void fetchSpending() })
  }, [profile, fetchRecapData, fetchSpending])

  useEffect(() => {
    if (!profile) return
    queueMicrotask(() => void fetchBadges())
  }, [profile, fetchBadges])

  const yearBadges: Load<YearBadge[]> = useMemo(() => {
    if (badges.state !== 'ready') return badges
    const standard = (badges.data.years ?? []).find((entry) => entry.year === selectedYear)?.badges ?? []
    const secret = (badges.data.secretArtists ?? []).filter((badge) => badge.scope === 'year' && badge.scope_year === selectedYear)
    return {
      state: 'ready',
      data: [
        ...standard.filter((badge) => badge.unlocked).map((badge) => ({
          key: badge.key, name: badge.name, description: badge.description, category: badge.category ?? null, imageUrl: badge.image_url, secret: false,
        })),
        ...secret.filter((badge) => badge.unlocked).map((badge) => ({
          key: `${badge.key}:${selectedYear}`, name: badge.name, description: badge.description, category: null, imageUrl: badge.image_url, secret: true,
        })),
      ],
    }
  }, [badges, selectedYear])

  const storyRecap = useMemo(() => {
    if (!recapData || !profile || recapData.year !== selectedYear) return null
    return toStoryRecap(recapData, { id: profile.id, displayName: profile.display_name }, yearBadges.state === 'ready' ? yearBadges.data : [])
  }, [recapData, profile, selectedYear, yearBadges])

  const handleCopySummary = async () => {
    if (!storyRecap) return
    try {
      await navigator.clipboard.writeText(generateCopySummary(storyRecap))
      setCopySuccess(true)
      setTimeout(() => setCopySuccess(false), 2000)
    } catch (error) {
      console.error('Failed to copy text:', error)
    }
  }

  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  if (!mounted || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <Spinner size="lg" className="mx-auto" />
          <p className="mt-2 text-muted-foreground">Loading…</p>
        </div>
      </div>
    )
  }

  const spendingPanel = <SpendingPanel year={selectedYear} load={spending} onRetry={() => void fetchSpending()} />
  const badgePanel = <BadgeGallery key={selectedYear} year={selectedYear} load={yearBadges} onRetry={() => void fetchBadges()} />
  const isCurrentYear = selectedYear === showYear(new Date())

  return (
    <>
      <ProfileShell title="Recap">
        <FinancialPrivacyProvider followPreference>
          <div className="recap">
            <Tabs value={tab} onValueChange={(value) => setTab(value as RecapTab)} className="recap-tabs">
              <div className="recap-toolbar">
                <YearSelector label="Recap year" years={yearOptions()} value={selectedYear} onValueChange={setSelectedYear} className="recap-years" />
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
                <ErrorState title="Your recap could not be loaded" description="Check your connection and try again." onRetry={() => void fetchRecapData()} />
              ) : !recapData ? null : (
                <>
                  <TabsContent value="personal">
                    {recapData.community.showsHeld === 0 ? (
                      <div className="recap-tab">
                        <EmptyState
                          icon={CalendarDays}
                          title={`No shows in ${selectedYear}${isCurrentYear ? ' yet' : ''}`}
                          description={`There are no shows to recap for ${selectedYear}.`}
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
                    <CommunityTab data={recapData} viewerId={profile.id} />
                  </TabsContent>
                </>
              )}
            </Tabs>

            <details className="recap-method">
              <summary>How Recap counts</summary>
              <ul>
                <li>A show counts as attended once it has started and the member’s response is Went. Maybe, Didn’t go and upcoming shows never count.</li>
                <li>Years are Eastern calendar years. Every show counts on its own, including each date of a series.</li>
                <li>Artists counts each distinct artist once across your attended shows. Rankings count each artist once per attended show.</li>
                <li>Venues: every recorded venue counts. Placeholder venues such as TBA are excluded.</li>
                <li>Per month divides your shows by the months the year covers: 12 for a finished year, January through the current month for the year so far.</li>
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
