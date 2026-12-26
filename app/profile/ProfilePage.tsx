'use client'

import { ProfileMastheadLoading } from '@/components/PageLoading'
import { Fragment, useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react'
import Link from '@/components/PressLink'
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
  yearHistoryUrl,
} from '@/lib/costs'
import { ShowCostsCard } from '@/components/CostsComponents'
import { memberPath } from '@/lib/entities'
import { profileOverviewUrl, TABS_QUERY, type ProfileOverview } from '@/lib/profile-overview'
import { settingsPath } from '@/lib/settings-sections'
import { SHOW_TIME_ZONE, showYear } from '@/lib/show-calendar'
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
import { useGradualCount } from '@/lib/hooks/use-progressive-reveal'
import { remembered } from '@/lib/remembered'
import { restoreScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, keptAnswer, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { PageMemoryContext, useRememberedIn } from '@/lib/page-memory'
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

// Made once: a formatter costs far more than the date it writes, and a long history has hundreds of rows.
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: SHOW_TIME_ZONE })
const MONTH_AND_YEAR = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: SHOW_TIME_ZONE })

const monthOf = remembered((iso) => MONTH.format(new Date(iso)))
const monthAndYearOf = remembered((iso) => MONTH_AND_YEAR.format(new Date(iso)))

/** Past shows under their months, in the order they come: the month's name within one year, name and year across All time (so March 2025 and March 2026 stay apart). */
function byMonth(shows: readonly ShowWithCosts[], withYear: boolean): Array<[string, ShowWithCosts[]]> {
  const months = new Map<string, ShowWithCosts[]>()
  for (const show of shows) {
    const label = (withYear ? monthAndYearOf : monthOf)(show.date_time)
    const month = months.get(label)
    if (month) month.push(show)
    else months.set(label, [show])
  }
  return [...months]
}

/** One answer, kept with the year it is for, so its figures and shows never stand under another year. */
interface YearHistory {
  year: number | 'all'
  summary: CostsSummary
  upcoming: ShowWithCosts[]
  past: ShowWithCosts[]
  festivals: FestivalWithCosts[]
}
const NONE: never[] = []
/** Rows drawn with the page itself, more than a screen holds, and how many follow at a time (use-progressive-reveal.ts). */
const FIRST_ROWS = 10
const MORE_ROWS = 12
type YearAnswer = Partial<Omit<YearHistory, 'year'>>
const historyOf = (year: number | 'all', data: YearAnswer): YearHistory =>
  ({ year, summary: data.summary!, upcoming: data.upcoming || NONE, past: data.past || NONE, festivals: data.festivals || NONE })

/** From here the sections are tabs above the page; below it they are the list on it (profile-shell.css, profile-sections.css). */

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
  const drawn = useOpensDrawn()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  // A return with Back puts back the year, the spending panel, the opened rows and the scroll position (FC-048, QA-011).
  const memory = useReturnMemory('my-shows')
  const [returnTo] = useState(() => memory.get('scrollY') as number | undefined)
  const restoreScrollY = useRef(returnTo ?? null)
  // The latest year opens first; All time is one chip away (the same lists and summary, every show recorded).
  const [selectedYear, setSelectedYear] = useRememberedIn<number | 'all'>(memory, 'year', () => showYear(new Date()))
  const [openedYear] = useState(selectedYear)
  const first = useFirstAnswer<YearAnswer>(yearHistoryUrl(selectedYear))
  const [history, setHistory] = useState<YearHistory | null>(() => first && historyOf(selectedYear, first.data))
  // The first paint already shows the loading state: starting from false drew an empty page and then the skeleton (a layout shift).
  const [loading, setLoading] = useState(!first)
  const [loadError, setLoadError] = useState(false)
  const [spendingOpen, setSpendingOpen] = useRememberedIn(memory, 'open', false)

  const router = useRouter()

  // The lifetime figures and, for the phone list, one fact per section: one request beside the shows, and never needed by them. The tabs
  // need no facts, so a wide screen asks for the figures alone.
  const wide = useMediaQuery(TABS_QUERY)
  const overviewUrl = profileOverviewUrl(!wide)
  const firstOverview = useFirstAnswer<ProfileOverview>(overviewUrl)
  const [overview, setOverview] = useState<ProfileOverview | null>(firstOverview?.data ?? null)
  const [overviewFailed, setOverviewFailed] = useState(false)
  // Figures kept from an earlier visit are shown and read again once.
  const [overviewStale, setOverviewStale] = useState(firstOverview?.current === false)
  const needsOverview = mounted && (overviewStale || overview === null || (!wide && overview.sections === null))
  useEffect(() => {
    if (!needsOverview) return
    const controller = new AbortController()
    const keep = answerKeeper(overviewUrl)
    fetch(overviewUrl, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load your profile figures')
        const data = await response.json() as ProfileOverview
        if (controller.signal.aborted) return
        keep(data)
        setOverview(data)
        setOverviewStale(false)
        setOverviewFailed(false)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.error('Error fetching profile overview:', error)
        setOverviewFailed(true)
      })
    return () => controller.abort()
  }, [needsOverview, overviewUrl])

  // Load the signed-in member's own profile (replaces the old localStorage
  // identity gate, P1-APP-10).
  // Only the newest request counts: another year chosen meanwhile, or another save, takes its place. A quiet one (after an expense is
  // saved) leaves what is on the page, so the opened row, the focus and the place stay.
  const request = useRef<AbortController | null>(null)
  const wanted = useRef<number | 'all' | null>(null)
  const fetchData = useCallback(async (quiet = false) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (!quiet) {
      setLoading(true)
      setLoadError(false)
    }
    try {
      // One request: the lists and the spending summary come from the same history read.
      const keep = answerKeeper(yearHistoryUrl(selectedYear))
      const showsRes = await fetch(yearHistoryUrl(selectedYear), { signal: controller.signal })
      // A failed load is an error, never an empty history.
      if (!showsRes.ok) throw new Error('Could not load your shows')

      const data = await showsRes.json()
      if (controller.signal.aborted) return
      if (!data.summary) throw new Error('Could not load your spending summary')
      const changed = keep(data)
      setHistory((shown) => (shown?.year === selectedYear && !changed ? shown : historyOf(selectedYear, data)))
    } catch (error) {
      if (controller.signal.aborted) return
      console.error('Error fetching data:', error)
      // The saved expense is already on its row; only the totals around it wait for the next load.
      if (!quiet) setLoadError(true)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [selectedYear])

  const current = history?.year === selectedYear ? history : null
  const { upcoming, past, festivals } = current ?? { upcoming: NONE, past: NONE, festivals: NONE }
  // Whole-festival expenses (FT-0097) stand inside the opened row of each of the festival's days, never as entries of their own.
  const festivalOf = useMemo(() => new Map(festivals.flatMap((festival) => festival.show_ids.map((day) => [day, festival] as const))), [festivals])
  // While another year loads, the panel keeps its size with its figures covered; after a failure there is no panel.
  const summary = (current ?? (loading ? history : null))?.summary ?? null
  const listReady = mounted && Boolean(profile) && Boolean(current) && !loading
  // The section list is there before the shows are, so a return to it does not wait for them.
  const sectionsReady = mounted && Boolean(profile)
  useEffect(() => {
    if (!sectionsReady || restoreScrollY.current === null) return
    if (!listReady && document.documentElement.scrollHeight - window.innerHeight < restoreScrollY.current) return
    restoreScroll(restoreScrollY.current)
    restoreScrollY.current = null
  }, [sectionsReady, listReady])

  // Loaded alongside the profile, not after it: the routes verify the session themselves (P9-27).
  const given = first?.current === true
  useEffect(() => {
    let active = true
    wanted.current = selectedYear
    queueMicrotask(() => {
      if (!active || given) return
      // A year seen a moment ago is there at once and is read again behind it.
      const kept = keptAnswer<YearAnswer>(yearHistoryUrl(selectedYear))
      if (kept) {
        setHistory((shown) => (shown?.year === selectedYear ? shown : historyOf(selectedYear, kept)))
        setLoading(false)
        setLoadError(false)
      }
      void fetchData(kept !== null)
    })
    return () => {
      active = false
      wanted.current = null
      request.current?.abort()
    }
  }, [selectedYear, fetchData, given])
  // A row may still be saving when the member chooses another year or leaves: it then asks for nothing.
  const reloadQuietly = useCallback(() => { if (wanted.current === selectedYear) void fetchData(true) }, [selectedYear, fetchData])

  // The figures hold their place while they load; when they cannot be read there are none to show.
  const figures = overview?.figures ?? null
  const figuresLoading = !overview && !overviewFailed
  const allTime = selectedYear === 'all'
  const pastTitle = allTime ? 'Past' : `Past in ${selectedYear}`
  const spendingTitle = allTime ? 'All-time spending' : `${selectedYear} Spending`
  const thisYear = showYear(new Date())

  // From this year back to the member's first show. Without the figures, the latest few years.
  const firstYear = figures ? figures.since ?? thisYear : figuresLoading ? thisYear : thisYear - 3
  const earliest = Math.min(firstYear, allTime ? thisYear : selectedYear)
  const years = Array.from({ length: Math.max(1, thisYear - earliest + 1) }, (_, i) => thisYear - i)

  const hasPanel = summary !== null && (summary.total_attended_shows > 0 || summary.total_spend > 0)
  // The way to show the amounts is in the spending panel (FC-048); a year without the panel offers it on the first list that has amounts.
  const hasAmounts = (list: ReadonlyArray<{ total_cents: number }>) => list.some((entry) => entry.total_cents > 0)
  const revealOn = hasPanel ? null : hasAmounts(upcoming) ? 'upcoming' : hasAmounts(past) ? 'past' : null
  const countAnd = (list: 'upcoming' | 'past', count: number) => (revealOn === list
    ? <div className="my-shows-reveal"><PrivacyToggle subject="spending amounts" /><span className="detail-count">{count}</span></div>
    : <span className="detail-count">{count}</span>)

  if (profileFailed) return <ProfileLoadError page="Profile" onRetry={retryProfile} />

  return (
    <ProfileShell title="Profile" kind="root">
      <div className="my-shows-layout">
        {/* The member's masthead, the same one the community pages use (EntityHeader): their photo tints it, with their lifetime
            figures along its foot, the way to their community profile beside their username and the way to Settings at the end.
            The Profile shell already carries the page's h1, so this heading is an h2. */}
        <div className="my-shows-masthead">
          {!drawn || !profile ? <ProfileMastheadLoading /> : (<>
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
                  { label: 'Sets', value: figures?.sets ?? '–' },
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
          <YearSelector years={years} value={selectedYear} onValueChange={setSelectedYear} allTime="All time" />
        </div>

        {/* Spending summary -- redesigned hierarchy (hero total, then
            secondary stats, highlights, category breakdown). On mobile this
            sits right under the year selector, not buried below the list;
            on desktop it's the 35% sidebar alongside concert history. */}
        {/* Until the summary arrives its collapsed panel's height is held (phones only: on wide screens the panel sits beside the list),
            so the list below does not jump down when the panel appears. */}
        {!summary && !loadError && <div className="my-shows-reserve" aria-hidden="true" />}
        {summary && hasPanel && (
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
                  <ChevronDown aria-hidden="true" className={`w-4 h-4 text-muted-foreground transition-transform duration-(--motion-base) motion-reduce:transition-none ${spendingOpen ? 'rotate-180' : ''}`} />
                </button>
                <h3 className="spending-panel-title spending-panel-heading">
                  <DollarSign aria-hidden="true" className="w-4 h-4" />
                  {spendingTitle}
                </h3>
              </div>

              {/* Reveal / Hide lives inside the collapsible summary (FC-048, QA-003), so it no longer takes a row
                  of its own above the collapsed panel on mobile; it is absent when the member's preference is
                  "always shown" or the year has no expenses (QA-017). */}
              <div id="spending-panel-body" data-waiting={current ? undefined : ''} aria-busy={!current || undefined} className={`spending-panel-body lg:flex ${spendingOpen ? 'flex' : 'hidden'}`}>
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
                                className="h-full rounded-full bg-primary/70"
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
          ) : upcoming.length === 0 && past.length === 0 ? (
            !allTime && (selectedYear !== thisYear || (figures?.shows ?? 0) > 0) ? <p className="my-shows-none">No shows in {selectedYear}.</p> : <EmptyState
              icon={CalendarDays}
              title="No shows yet"
              description="Shows you are going to, or have recorded an expense for, appear here."
              actionLabel="Go to Shows"
              onAction={() => router.push('/shows')}
            />
          ) : (
            <PageMemoryContext value={memory}>
              <GradualRows total={upcoming.length + past.length} list={String(selectedYear)} whole={returnTo !== undefined && selectedYear === openedYear}>{(rows) => (<>
              {/* Every upcoming show, whatever year is chosen */}
              {upcoming.length > 0 && (
                <section className="detail-section" aria-labelledby="my-shows-upcoming">
                  <div className="detail-section-head">
                    <h2 id="my-shows-upcoming">Upcoming</h2>
                    {countAnd('upcoming', upcoming.length)}
                  </div>
                  <div className="detail-ledger">
                    {upcoming.slice(0, rows).map(show => (
                      <ShowCostsCard
                        key={show.id}
                        show={show}
                        festival={festivalOf.get(show.id)}
                        isPast={false}
                        onCostsChanged={reloadQuietly}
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
                    {countAnd('past', past.length)}
                  </div>
                  <div className="detail-ledger">
                    {byMonth(past.slice(0, Math.max(0, rows - upcoming.length)), allTime).map(([label, shows]) => (
                      <Fragment key={label}>
                        <h3 className="detail-ledger-month">{label}</h3>
                        {shows.map(show => (
                          <ShowCostsCard key={show.id} show={show} festival={festivalOf.get(show.id)} isPast={true} onCostsChanged={reloadQuietly} />
                        ))}
                      </Fragment>
                    ))}
                  </div>
                </section>
              )}
              </>)}</GradualRows>
            </PageMemoryContext>
          )}
        </div>
      </div>
    </ProfileShell>
  )
}

/**
 * The first rows are drawn at once and the others right after them, so a long year does not hold back the page. A page returned to is
 * whole at once, so the saved position exists. The count lives here: each step draws the lists again, not the page around them.
 */
function GradualRows({ total, list, whole, children }: { total: number; list: string; whole: boolean; children: (rows: number) => ReactNode }) {
  const { count } = useGradualCount(total, { list, first: FIRST_ROWS, step: MORE_ROWS, restored: whole ? Number.POSITIVE_INFINITY : null })
  return children(count)
}

/** A year without recorded expenses has nothing to conceal: its zero figures show and no Reveal / Hide is offered. */
function SpendingPrivacyScope({ empty, children }: { empty: boolean; children: ReactNode }) {
  return empty ? <NothingToConceal>{children}</NothingToConceal> : <>{children}</>
}
