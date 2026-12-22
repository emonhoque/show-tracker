'use client'

import { ProfileMastheadLoading } from '@/components/PageLoading'
import { Fragment, useState, useEffect, useCallback, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { ProfileSections } from '@/components/profile/ProfileSections'
import { DollarSign, ChevronDown, ChevronRight, CalendarDays, Settings } from 'lucide-react'
import {
  type CostsSummary,
  type FestivalWithCosts,
  type ShowWithCosts,
  hasRecordedSpending,
} from '@/lib/costs'
import { ShowCostsCard } from '@/components/CostsComponents'
import { FestivalCostsCard } from '@/components/FestivalExpenses'
import { memberPath } from '@/lib/entities'
import type { ProfileOverview } from '@/lib/profile-overview'
import { settingsPath } from '@/lib/settings-sections'
import { showYear } from '@/lib/show-calendar'
import {
  FinancialPrivacyProvider,
  NothingToConceal,
  PrivacyToggle,
  PrivateBarFill,
  PrivateValue,
} from '@/components/FinancialPrivacy'
import { Skeleton } from '@/components/ui/skeleton'
import { YearSelector } from '@/components/ui/year-selector'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { FigureGroup } from '@/components/ui/figure-group'
import { EntityHeader } from '@/components/detail/EntityHeader'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useIsClient, useMediaQuery } from '@/lib/hooks/browser-state'
import { cameBackHere, listState, restoreScroll, useSaveOnLeave } from '@/lib/navigation-history'
import '@/components/detail/detail.css'
import './my-shows.css'

interface Profile {
  id: string
  username: string | null
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

const fmtUSD = (value: number) =>
  '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** The month a past show is listed under: its name within one year, name and year across All time (so March 2025 and March 2026 stay apart). */
const easternMonth = (iso: string, withYear: boolean) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'long', ...(withYear ? { year: 'numeric' as const } : {}), timeZone: 'America/New_York' })

/** From here the sections are tabs above the page; below it they are the list on it (profile-shell.css, profile-sections.css). */
const TABS_QUERY = '(min-width: 760px)'

/**
 * The member's Profile page (FT-0374): who they are with their lifetime figures, the list of their sections on phones, then My
 * Shows, whose year chooses the past shows and the spending. What is still to come is always listed whole.
 */
export default function ProfilePage() {
  // Spending is concealed by default on every visit; the provider's state
  // is created fresh with the page and never persisted.
  return (
    <FinancialPrivacyProvider followPreference>
      <MyShowsContent />
    </FinancialPrivacyProvider>
  )
}

function MyShowsContent() {
  const mounted = useIsClient()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  // A return with Back puts back the year and the scroll position (FC-048, QA-011).
  const [restored] = useState(() => typeof window === 'undefined' ? null : listState.take<{ year: number | 'all'; open: boolean; scrollY: number }>('my-shows', cameBackHere()))
  const restoreScrollY = useRef(restored?.scrollY ?? null)
  // The latest year opens first; All time is one chip away (the same lists and summary, every show recorded).
  const [selectedYear, setSelectedYear] = useState<number | 'all'>(() => restored?.year ?? showYear(new Date()))
  const [summary, setSummary] = useState<CostsSummary | null>(null)
  const [upcoming, setUpcoming] = useState<ShowWithCosts[]>([])
  const [past, setPast] = useState<ShowWithCosts[]>([])
  const [festivals, setFestivals] = useState<FestivalWithCosts[]>([])
  // The first paint already shows the loading state: starting from false drew an empty page and then the skeleton (a layout shift).
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [spendingOpen, setSpendingOpen] = useState(restored?.open ?? false)

  const router = useRouter()

  // The lifetime figures and, for the phone list, one fact per section: one request beside the shows, and never needed by them. The tabs
  // need no facts, so a wide screen asks for the figures alone.
  const wide = useMediaQuery(TABS_QUERY)
  const [overview, setOverview] = useState<ProfileOverview | null>(null)
  const [overviewFailed, setOverviewFailed] = useState(false)
  const needsOverview = mounted && (overview === null || (!wide && overview.sections === null))
  useEffect(() => {
    if (!needsOverview) return
    const controller = new AbortController()
    fetch(`/api/profile/overview${wide ? '' : '?sections=1'}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load your profile figures')
        const data = await response.json() as ProfileOverview
        if (!controller.signal.aborted) { setOverview(data); setOverviewFailed(false) }
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.error('Error fetching profile overview:', error)
        setOverviewFailed(true)
      })
    return () => controller.abort()
  }, [needsOverview, wide])

  // Load the signed-in member's own profile (replaces the old localStorage
  // identity gate, P1-APP-10).
  const fetchData = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      // One request: the lists and the spending summary come from the same history read.
      const showsRes = await fetch(`/api/costs/shows?year=${selectedYear}&include=summary`)
      // A failed load is an error, never an empty history.
      if (!showsRes.ok) throw new Error('Could not load your shows')

      const data = await showsRes.json()
      if (!data.summary) throw new Error('Could not load your spending summary')
      setSummary(data.summary)
      setUpcoming(data.upcoming || [])
      setPast(data.past || [])
      setFestivals(data.festivals || [])
    } catch (error) {
      console.error('Error fetching data:', error)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [selectedYear])

  const snapshot = useCallback((scrollY: number) => ({ year: selectedYear, open: spendingOpen, scrollY }), [selectedYear, spendingOpen])
  useSaveOnLeave('my-shows', snapshot)
  const listReady = mounted && Boolean(profile) && Boolean(summary) && !loading
  // The section list is there before the shows are, so a return to it does not wait for them.
  const sectionsReady = mounted && Boolean(profile)
  useEffect(() => {
    if (!sectionsReady || restoreScrollY.current === null) return
    if (!listReady && document.documentElement.scrollHeight - window.innerHeight < restoreScrollY.current) return
    restoreScroll(restoreScrollY.current)
    restoreScrollY.current = null
  }, [sectionsReady, listReady])

  // Loaded alongside the profile, not after it: the routes verify the session themselves (P9-27).
  useEffect(() => {
    queueMicrotask(() => fetchData())
  }, [selectedYear, fetchData])

  // The figures hold their place while they load; when they cannot be read there are none to show.
  const figures = overview?.figures ?? null
  const figuresLoading = !overview && !overviewFailed
  const allTime = selectedYear === 'all'
  const pastTitle = allTime ? 'Past' : `Past in ${selectedYear}`
  const spendingTitle = allTime ? 'All-time spending' : `${selectedYear} Spending`
  const thisYear = showYear(new Date())

  const generateYearOptions = () => {
    const currentYear = showYear(new Date())
    const years = []
    for (let year = currentYear; year >= 2023; year--) {
      years.push(year)
    }
    return years
  }

  if (profileFailed) return <ProfileLoadError page="Profile" onRetry={retryProfile} />

  return (
    <ProfileShell title="Profile" kind="root">
      <div className="my-shows-layout">
        {/* The member's masthead, the same one the community pages use (EntityHeader): their photo tints it, with their lifetime
            figures along its foot, the way to their community profile beside their username and the way to Settings at the end.
            The Profile shell already carries the page's h1, so this heading is an h2. */}
        <div className="my-shows-masthead">
          {!mounted || !profile ? <ProfileMastheadLoading /> : (<>
          <EntityHeader
            headingLevel={2}
            variant="mine"
            art={<Avatar name={profile.display_name} url={profile.avatar_url} size={128} />}
            title={profile.display_name}
            accentSrc={profile.avatar_url}
            accentSeed={profile.id}
            meta={(
              <>
                {profile.username && <span>@{profile.username}</span>}
                <Link className="my-shows-profile-link" href={memberPath({ userId: profile.id, username: profile.username })}>
                  Community profile<ChevronRight aria-hidden="true" />
                </Link>
              </>
            )}
            figures={figures || figuresLoading ? (
              <FigureGroup
                title="Attended, all time"
                figures={[
                  { label: 'Shows', value: figures?.shows ?? '–' },
                  { label: 'Artists', value: figures?.artists ?? '–' },
                  { label: 'Venues', value: figures?.venues ?? '–' },
                ]}
              />
            ) : null}
          />
          <Button asChild variant="ghost" size="icon" className="my-shows-settings" aria-label="Settings">
            <Link href={settingsPath}><Settings aria-hidden="true" /></Link>
          </Button>
          </>)}
        </div>

        {!wide && <ProfileSections summaries={overview?.sections ?? null} loading={!overview?.sections && !overviewFailed} />}

        <div className="my-shows-head">
          <h2>My Shows</h2>
          <YearSelector years={generateYearOptions()} value={selectedYear} onValueChange={setSelectedYear} allTime="All time" />
        </div>

        {/* Spending summary -- redesigned hierarchy (hero total, then
            secondary stats, highlights, category breakdown). On mobile this
            sits right under the year selector, not buried below the list;
            on desktop it's the 35% sidebar alongside concert history. */}
        {/* Until the summary arrives its collapsed panel's height is held (phones only: on wide screens the panel sits beside the list),
            so the list below does not jump down when the panel appears. */}
        {!summary && !loadError && <div className="my-shows-reserve" aria-hidden="true" />}
        {summary && (summary.total_attended_shows > 0 || summary.total_spend > 0) && (
          <SpendingPrivacyScope empty={!hasRecordedSpending(summary)}>
          <div className="my-shows-sidebar">
            <div className="spending-panel">
              <div className="spending-panel-header">
                {/* Under lg the title doubles as the collapse control; from lg
                    the summary is always open, so it is a plain heading. */}
                <button
                  type="button"
                  onClick={() => setSpendingOpen(o => !o)}
                  aria-expanded={spendingOpen}
                  aria-controls="spending-panel-body"
                  className="spending-panel-collapse"
                >
                  <span className="spending-panel-title">
                    <DollarSign aria-hidden="true" className="w-4 h-4" />
                    {spendingTitle}
                  </span>
                  <ChevronDown aria-hidden="true" className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${spendingOpen ? 'rotate-180' : ''}`} />
                </button>
                <h3 className="spending-panel-title spending-panel-heading">
                  <DollarSign aria-hidden="true" className="w-4 h-4" />
                  {spendingTitle}
                </h3>
              </div>

              {/* Reveal / Hide lives inside the collapsible summary (FC-048, QA-003), so it no longer takes a row
                  of its own above the collapsed panel on mobile; it is absent when the member's preference is
                  "always shown" or the year has no expenses (QA-017). */}
              <div id="spending-panel-body" className={`spending-panel-body lg:flex ${spendingOpen ? 'flex' : 'hidden'}`}>
                <div className="spending-panel-privacy">
                  <p className="text-xs text-muted-foreground">Only you can see your spending.</p>
                  <PrivacyToggle subject="spending amounts" />
                </div>
                <div>
                  <div className="spending-hero-value">
                    <PrivateValue size="hero">{fmtUSD(summary.total_spend)}</PrivateValue>
                  </div>
                  <div className="spending-hero-label">Total recorded spend</div>
                  <div className="spending-stat-label mt-1">
                    <PrivateValue size="sm">{fmtUSD(summary.attended_spend)}</PrivateValue> on attended shows
                  </div>
                </div>

                <div className="spending-stats-row">
                  <div>
                    <div className="spending-stat-label">Avg / attended</div>
                    <div className="spending-stat-value">
                      <PrivateValue>{fmtUSD(summary.average_per_show)}</PrivateValue>
                    </div>
                  </div>
                  <div>
                    <div className="spending-stat-label">Attended</div>
                    <div className="spending-stat-value">{summary.total_attended_shows}</div>
                  </div>
                  <div>
                    <div className="spending-stat-label">Tracked</div>
                    <div className="spending-stat-value">
                      {summary.attended_shows_with_costs}/{summary.total_attended_shows}
                    </div>
                  </div>
                </div>

                {(summary.most_expensive_show || summary.cheapest_show || summary.cost_per_artist !== null) && (
                  <div className="spending-highlights">
                    {summary.most_expensive_show && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Priciest</span>
                        <span className="spending-highlight-title">
                          <PrivateValue size="text">{summary.most_expensive_show.title}</PrivateValue>
                        </span>
                        <span className="spending-highlight-value">
                          <PrivateValue size="sm">{fmtUSD(summary.most_expensive_show.total)}</PrivateValue>
                        </span>
                      </div>
                    )}
                    {summary.cheapest_show && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Cheapest</span>
                        <span className="spending-highlight-title">
                          <PrivateValue size="text">{summary.cheapest_show.title}</PrivateValue>
                        </span>
                        <span className="spending-highlight-value">
                          <PrivateValue size="sm">{fmtUSD(summary.cheapest_show.total)}</PrivateValue>
                        </span>
                      </div>
                    )}
                    {summary.cost_per_artist !== null && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Per artist attendance</span>
                        <span className="spending-highlight-value">
                          <PrivateValue size="sm">{fmtUSD(summary.cost_per_artist)}</PrivateValue>
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {summary.cost_per_artist !== null && (
                  <p className="mt-2 text-xs text-muted-foreground">Counts the artists at each attended show, estimating one for a show with no lineup.</p>
                )}

                {summary.spend_by_category.length > 0 && (
                  <div className="spending-categories">
                    <h4 className="mb-3 text-sm font-semibold text-foreground">Spend by category</h4>
                    <ul className="spending-category-list">
                      {summary.spend_by_category.map(cat => {
                        const maxTotal = summary.spend_by_category[0]?.total || 1
                        const percentage = (cat.total / maxTotal) * 100
                        return (
                          <li key={cat.category} className="spending-category-row">
                            <CostCategoryIcon category={cat.category} className="size-4 shrink-0 text-muted-foreground" />
                            <span className="spending-category-name">{cat.label}</span>
                            <span className="spending-category-amount">
                              <PrivateValue size="sm">{fmtUSD(cat.total)}</PrivateValue>
                            </span>
                            <div className="spending-category-track">
                              <PrivateBarFill
                                percent={Math.max(percentage, 2)}
                                className="h-full rounded-full bg-primary/70 transition-all duration-300"
                              />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
          </SpendingPrivacyScope>
        )}

        {/* Concert history -- the primary area on desktop */}
        <div className="my-shows-shows">
          {loading ? (
            <div className="space-y-3" aria-hidden="true">
              <Skeleton className="h-20 rounded-card" />
              <Skeleton className="h-20 rounded-card" />
              <Skeleton className="h-20 rounded-card" />
            </div>
          ) : loadError ? (
            <ErrorState title="Your shows could not be loaded" description="Check your connection and try again." onRetry={() => void fetchData()} />
          ) : upcoming.length === 0 && past.length === 0 && festivals.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No shows yet"
              description="Shows you are going to, or have recorded an expense for, appear here."
              actionLabel="Go to Shows"
              onAction={() => router.push('/shows')}
            />
          ) : (
            <>
              {/* Whole-festival expenses (FT-0097): by festival, apart from the days' own expenses and counted once. */}
              {festivals.length > 0 && (
                <section className="detail-section" aria-labelledby="my-shows-festivals">
                  <div className="detail-section-head">
                    <h2 id="my-shows-festivals">Festival-wide expenses</h2>
                    <span className="detail-count">{festivals.length}</span>
                  </div>
                  <div className="grid gap-3">
                    {festivals.map(festival => (
                      <FestivalCostsCard key={festival.series_id} festival={festival} onCostsChanged={fetchData} />
                    ))}
                  </div>
                </section>
              )}

              {/* Every upcoming show, whatever year is chosen */}
              {upcoming.length > 0 && (
                <section className="detail-section" aria-labelledby="my-shows-upcoming">
                  <div className="detail-section-head">
                    <h2 id="my-shows-upcoming">Upcoming</h2>
                    <span className="detail-count">{upcoming.length}</span>
                  </div>
                  <div className="detail-ledger">
                    {upcoming.map(show => (
                      <ShowCostsCard
                        key={show.id}
                        show={show}
                        isPast={false}
                        onCostsChanged={fetchData}
                      />
                    ))}
                  </div>
                </section>
              )}

              {/* The past shows of the chosen year. An earlier year without any says so, under the upcoming ones it does not choose. */}
              {past.length === 0 && !allTime && selectedYear !== thisYear && (
                <p className="my-shows-none">No shows in {selectedYear}.</p>
              )}
              {past.length > 0 && (
                <section className="detail-section" aria-labelledby="my-shows-past">
                  <div className="detail-section-head">
                    <h2 id="my-shows-past">{pastTitle}</h2>
                    <span className="detail-count">{past.length}</span>
                  </div>
                  <div className="detail-ledger">
                    {[...new Set(past.map(show => easternMonth(show.date_time, allTime)))].map(monthLabel => {
                      const monthShows = past.filter(show => easternMonth(show.date_time, allTime) === monthLabel)
                      return (
                        <Fragment key={monthLabel}>
                          <h3 className="detail-ledger-month">{monthLabel}</h3>
                          {monthShows.map(show => (
                            <ShowCostsCard
                              key={show.id}
                              show={show}
                              isPast={true}
                              onCostsChanged={fetchData}
                            />
                          ))}
                        </Fragment>
                      )
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </ProfileShell>
  )
}

/** A year without recorded expenses has nothing to conceal: its zero figures show and no Reveal / Hide is offered. */
function SpendingPrivacyScope({ empty, children }: { empty: boolean; children: ReactNode }) {
  return empty ? <NothingToConceal>{children}</NothingToConceal> : <>{children}</>
}
