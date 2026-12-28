'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarDays, ChevronDown, ChevronRight, Settings } from 'lucide-react'
import { AddMerchModal } from '@/components/AddMerchModal'
import { EntityHeader } from '@/components/detail/EntityHeader'
import { useFeature } from '@/components/features/FeatureVisibility'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { ChosenNight, Night } from '@/components/my-shows/Night'
import { ProfileMastheadLoading } from '@/components/PageLoading'
import Link from '@/components/PressLink'
import { ProfileSections } from '@/components/profile/ProfileSections'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { FigureGroup } from '@/components/ui/figure-group'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { YearSelector } from '@/components/ui/year-selector'
import { memberPath } from '@/lib/entities'
import { useIsClient, useMediaQuery } from '@/lib/hooks/browser-state'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useProfileOverview, yearsToOffer } from '@/lib/hooks/use-profile-overview'
import { useGradualCount } from '@/lib/hooks/use-progressive-reveal'
import { myShowsUrl, type MyShow, type MyShows } from '@/lib/my-shows'
import { restoreScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, keptAnswer, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { PageMemoryContext, useRememberedIn } from '@/lib/page-memory'
import { TABS_QUERY } from '@/lib/profile-overview'
import { remembered } from '@/lib/remembered'
import { settingsPath } from '@/lib/settings-sections'
import { SHOW_TIME_ZONE, appYear } from '@/lib/show-calendar'
import '@/components/detail/detail.css'
import './my-shows.css'

interface Profile {
  id: string
  username: string | null
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

// Made once: a formatter costs far more than the date it writes, and a long history has hundreds of rows.
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: SHOW_TIME_ZONE })
const MONTH_AND_YEAR = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: SHOW_TIME_ZONE })
const monthOf = remembered((iso) => MONTH.format(new Date(iso)))
const monthAndYearOf = remembered((iso) => MONTH_AND_YEAR.format(new Date(iso)))

/** Past shows under their months, in the order they come: the month's name within one year, name and year across All time (so March 2025 and March 2026 stay apart). */
function byMonth(shows: readonly MyShow[], withYear: boolean): Array<[string, MyShow[]]> {
  const months = new Map<string, MyShow[]>()
  for (const show of shows) {
    const label = (withYear ? monthAndYearOf : monthOf)(show.date_time)
    const month = months.get(label)
    if (month) month.push(show)
    else months.set(label, [show])
  }
  return [...months]
}

/** One answer, kept with the year it is for, so its shows never stand under another year. */
interface YearOfShows extends MyShows { year: number | 'all' }
const NONE: never[] = []
/** Rows drawn with the page itself, more than a screen holds, and how many follow at a time (use-progressive-reveal.ts). */
const FIRST_ROWS = 10
const MORE_ROWS = 12
const showsOf = (year: number | 'all', data: Partial<MyShows>): YearOfShows => ({ year, upcoming: data.upcoming || NONE, past: data.past || NONE, pending: data.pending || NONE })
/** From here a show opens beside the list; below it, in place (my-shows.css). */
const BESIDE_QUERY = '(min-width: 1024px)'

/**
 * The member's Profile page (FT-0374): who they are with their lifetime figures, the list of their sections on phones, then My Shows
 * (FT-0385), their own concert history. Every show still ahead that they answered Going or Maybe comes first, and can be folded away; under
 * it are the nights they went to, for the year chosen there. The page knows no amounts: with Spending shown, an opened show has its
 * expenses, and everything else about money is on the Spending page.
 */
export default function ProfilePage() {
  const spending = useFeature('spending')
  // Amounts are concealed on every visit unless the member chose otherwise; nothing about that is kept. Without Spending there are none.
  return <FinancialPrivacyProvider followPreference={spending}><MyShowsContent /></FinancialPrivacyProvider>
}

function MyShowsContent() {
  const mounted = useIsClient()
  const drawn = useOpensDrawn()
  const router = useRouter()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  // A return with Back puts back the year, the opened shows, the folded list and the scroll position (FC-048, QA-011).
  const memory = useReturnMemory('my-shows')
  const [returnTo] = useState(() => memory.get('scrollY') as number | undefined)
  const restoreScrollY = useRef(returnTo ?? null)
  // The latest year opens first; All time is one chip away.
  const [selectedYear, setSelectedYear] = useRememberedIn<number | 'all'>(memory, 'year', () => appYear(new Date()))
  const [openedYear] = useState(selectedYear)
  const [folded, setFolded] = useRememberedIn(memory, 'folded', false)
  const [chosenId, setChosenId] = useRememberedIn<string | null>(memory, 'chosen', null)
  const first = useFirstAnswer<Partial<MyShows>>(myShowsUrl(selectedYear))
  const [history, setHistory] = useState<YearOfShows | null>(() => first && showsOf(selectedYear, first.data))
  // The first paint already shows the loading state: starting from false drew an empty page and then the skeleton (a layout shift).
  const [loading, setLoading] = useState(!first)
  const [loadError, setLoadError] = useState(false)
  const [merchFor, setMerchFor] = useState<MyShow | null>(null)
  const merchMounted = useOnceOpen(merchFor !== null)

  // The tabs need no facts, so a wide screen asks for the figures alone.
  const wide = useMediaQuery(TABS_QUERY)
  const beside = useMediaQuery(BESIDE_QUERY)
  const { overview, failed: overviewFailed, figures, loading: figuresLoading } = useProfileOverview(!wide)

  // Only the newest request counts: another year chosen meanwhile takes its place. A quiet one leaves what is on the page.
  const request = useRef<AbortController | null>(null)
  const fetchData = useCallback(async (quiet = false) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (!quiet) {
      setLoading(true)
      setLoadError(false)
    }
    try {
      const keep = answerKeeper(myShowsUrl(selectedYear))
      const response = await fetch(myShowsUrl(selectedYear), { signal: controller.signal })
      // A failed load is an error, never an empty history.
      if (!response.ok) throw new Error('Could not load your shows')
      const data = await response.json() as MyShows
      if (controller.signal.aborted) return
      const changed = keep(data)
      setHistory((shown) => (shown?.year === selectedYear && !changed ? shown : showsOf(selectedYear, data)))
    } catch (error) {
      if (controller.signal.aborted) return
      console.error('Error fetching data:', error)
      if (!quiet) setLoadError(true)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [selectedYear])

  const current = history?.year === selectedYear ? history : null
  // What is ahead does not depend on the year: it stays where it is while another year loads.
  const upcoming = (current ?? history)?.upcoming ?? NONE
  const past = current?.past ?? NONE
  const pending = (current ?? history)?.pending ?? NONE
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
    queueMicrotask(() => {
      if (!active || given) return
      // A year seen a moment ago is there at once and is read again behind it.
      const kept = keptAnswer<Partial<MyShows>>(myShowsUrl(selectedYear))
      if (kept) {
        setHistory((shown) => (shown?.year === selectedYear ? shown : showsOf(selectedYear, kept)))
        setLoading(false)
        setLoadError(false)
      }
      void fetchData(kept !== null)
    })
    return () => {
      active = false
      request.current?.abort()
    }
  }, [selectedYear, fetchData, given])

  const allTime = selectedYear === 'all'
  const thisYear = appYear(new Date())
  const years = yearsToOffer(selectedYear, figures, figuresLoading)
  // Beside the list: the show that was chosen, or the next one, or the latest night.
  const chosen = useMemo(() => [...upcoming, ...pending, ...past].find(({ id }) => id === chosenId) ?? upcoming[0] ?? past[0] ?? pending[0] ?? null, [upcoming, pending, past, chosenId])
  const nothing = Boolean(current) && upcoming.length === 0 && past.length === 0 && pending.length === 0 && (allTime || (selectedYear === thisYear && (figures?.shows ?? 0) === 0))
  const lead = merchFor?.show_artists.find((artist) => artist.position === 'Headliner') ?? merchFor?.show_artists[0]

  if (profileFailed) return <ProfileLoadError page="Profile" onRetry={retryProfile} />

  const night = (show: MyShow, isPast: boolean) => (
    <Night key={show.id} show={show} isPast={isPast} memberId={profile?.id ?? ''} chosen={beside && chosen?.id === show.id} onChoose={beside ? setChosenId : null} onAddMerch={setMerchFor} />
  )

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

        <h2 className="my-shows-title">My Shows</h2>

        <PageMemoryContext value={memory}>
          <div className="my-shows-columns">
            <div className="my-shows-list">
              {!history && loading ? <RowsLoading /> : nothing ? (
                <EmptyState
                  icon={CalendarDays}
                  title="No shows yet"
                  description="Answer Going to a show and it appears here, before and after the night."
                  actionLabel="Go to Shows"
                  onAction={() => router.push('/shows')}
                />
              ) : (
                <GradualRows total={(folded ? 0 : upcoming.length) + past.length} list={String(selectedYear)} whole={returnTo !== undefined && selectedYear === openedYear}>{(rows) => (<>
                  {/* Every show ahead, whatever year is chosen. Folding it brings the nights below it up (DEC-943). */}
                  {upcoming.length > 0 && (
                    <section className="my-shows-section" aria-labelledby="my-shows-upcoming">
                      <h3 className="my-shows-fold" id="my-shows-upcoming">
                        <button type="button" aria-expanded={!folded} aria-controls={folded ? undefined : 'my-shows-upcoming-list'} onClick={() => setFolded(!folded)}>
                          Coming up<span className="detail-count">{upcoming.length}</span>
                          <span className="my-shows-fold-word" aria-hidden="true">{folded ? 'Show' : 'Hide'}</span><ChevronDown aria-hidden="true" data-open={folded ? undefined : ''} />
                        </button>
                      </h3>
                      {!folded && <ul id="my-shows-upcoming-list" className="nights">{upcoming.slice(0, rows).map((show) => night(show, false))}</ul>}
                    </section>
                  )}
                  {pending.length > 0 && (
                    <section className="my-shows-section" aria-labelledby="my-shows-pending">
                      <h3 id="my-shows-pending">Postponed and cancelled<span className="detail-count">{pending.length}</span></h3>
                      <ul className="nights">{pending.map((show) => night(show, false))}</ul>
                    </section>
                  )}

                  <section className="my-shows-section" aria-labelledby="my-shows-past" aria-busy={loading || undefined}>
                    <div className="my-shows-head">
                      <h3 id="my-shows-past">{allTime ? 'Went' : `Went in ${selectedYear}`}{current && past.length > 0 && <span className="detail-count">{past.length}</span>}</h3>
                      <YearSelector years={years} value={selectedYear} onValueChange={setSelectedYear} allTime="All time" />
                    </div>
                    {loadError ? <ErrorState title="Your shows could not be loaded" description="Check your connection and try again." onRetry={() => void fetchData()} />
                      : !current || loading ? <RowsLoading />
                      : past.length === 0 ? <p className="my-shows-none">{allTime ? 'No nights yet.' : selectedYear === thisYear ? `No nights in ${selectedYear} yet.` : `No nights in ${selectedYear}.`}</p>
                      : byMonth(past.slice(0, Math.max(0, rows - (folded ? 0 : upcoming.length))), allTime).map(([label, shows]) => (
                        <Fragment key={label}>
                          <h4 className="my-shows-month">{label}</h4>
                          <ul className="nights">{shows.map((show) => night(show, true))}</ul>
                        </Fragment>
                      ))}
                  </section>
                </>)}</GradualRows>
              )}
            </div>
            {/* Its room is there from the start, so the list does not change its width when it fills. */}
            {!nothing && <aside className="my-shows-beside" aria-label={chosen ? `Chosen show: ${chosen.title}` : undefined}>
              {beside && chosen && <div className="my-shows-chosen"><ChosenNight show={chosen} isPast={past.includes(chosen)} onAddMerch={setMerchFor} /></div>}
            </aside>}
          </div>
        </PageMemoryContext>

        {merchMounted && (
          <AddMerchModal open={merchFor !== null} onOpenChange={(open) => { if (!open) setMerchFor(null) }} onItemAdded={() => setMerchFor(null)}
            prefillShowId={merchFor?.id} prefillShowTitle={merchFor?.title} prefillArtist={lead?.artist || undefined} prefillArtistSpotifyId={lead?.spotify_id || undefined} />
        )}
      </div>
    </ProfileShell>
  )
}

const RowsLoading = () => (
  <div className="space-y-3" aria-hidden="true">
    <Skeleton className="h-20 rounded-card" />
    <Skeleton className="h-20 rounded-card" />
    <Skeleton className="h-20 rounded-card" />
  </div>
)

/**
 * The first rows are drawn at once and the others right after them, so a long year does not hold back the page. A page returned to is
 * whole at once, so the saved position exists. The count lives here: each step draws the lists again, not the page around them.
 */
function GradualRows({ total, list, whole, children }: { total: number; list: string; whole: boolean; children: (rows: number) => ReactNode }) {
  const { count } = useGradualCount(total, { list, first: FIRST_ROWS, step: MORE_ROWS, restored: whole ? Number.POSITIVE_INFINITY : null })
  return children(count)
}
