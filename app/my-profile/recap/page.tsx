'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import { formatInTimeZone } from 'date-fns-tz'
import {
  Award, Building2, CalendarDays, Check, Copy, Flame, Handshake, Info, MapPin, Mic, Music, Play, RefreshCw, ShoppingBag,
  Sparkles, Ticket, Users, Wallet, type LucideIcon,
} from 'lucide-react'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useIsClient } from '@/lib/hooks/browser-state'
import { showYear, SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { artistPath, memberPath, venuePath } from '@/lib/entities'
import { showPath } from '@/lib/show-share'
import { formatMinorUnits, type CostsSummary } from '@/lib/costs'
import { FIRST_RECAP_YEAR, type ArtistStat, type MemberRef, type RecapData, type ShowRef, type VenueStat } from '@/lib/recap-stats'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { RecapChart } from '@/components/RecapChart'
import { BadgeMedal } from '@/components/BadgeMedal'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { FinancialPrivacyProvider, PrivacyToggle, PrivateValue } from '@/components/FinancialPrivacy'
import { RecapStoryPlayer, generateCopySummary, ordinal, toStoryRecap } from '@/components/recap/stories'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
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
interface YearBadge { key: string; name: string; description: string; category: string | null; imageUrl: string | null; secret: boolean }

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  attendance: Ticket, streaks: Flame, venues: Building2, artists: Mic, social: Handshake, merch: ShoppingBag,
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
const day = (iso: string, withYear = false) => formatInTimeZone(iso, SHOW_TIME_ZONE, withYear ? 'MMM d, yyyy' : 'MMM d')
const calendarDay = (yyyyMmDd: string) => day(`${yyyyMmDd}T12:00:00Z`)
const dollars = (amount: number) => formatMinorUnits(Math.round(amount * 100))
const tied = (n: number) => (n > 0 ? ` · tied with ${plural(n, 'other')}` : '')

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

// ---- Links (only to identities and pages that exist) ------------------------------------------------------------

function ShowLink({ show, withYear = false }: { show: ShowRef; withYear?: boolean }) {
  return (
    <>
      <Link href={showPath(show.id)} className="recap-link">{show.title}</Link>
      <span className="recap-fact-sub">{day(show.dateTime, withYear)}</span>
    </>
  )
}

function ArtistName({ artist }: { artist: ArtistStat }) {
  const label = artist.disambiguation ? `${artist.name} (${artist.disambiguation})` : artist.name
  return artist.artistId
    ? <Link href={artistPath(artist.artistId)} className="recap-link">{label}</Link>
    : <span>{label} <span className="recap-unlinked">not linked</span></span>
}

function VenueName({ venue }: { venue: VenueStat }) {
  return venue.venueId
    ? <Link href={venuePath(venue.venueId)} className="recap-link">{venue.name}</Link>
    : <span>{venue.name}</span>
}

function MemberName({ member }: { member: MemberRef }) {
  if (member.userId) return <Link href={memberPath({ userId: member.userId, username: member.username })} className="recap-link">{member.displayName}</Link>
  return <span>{member.displayName}{member.historical && <span className="recap-unlinked">imported history</span>}</span>
}

// ---- Building blocks ------------------------------------------------------------------------------------------------

/** One fact row: an icon, a label, the value and an optional supporting line. */
function Fact({ icon: Icon, label, children, note }: { icon: LucideIcon; label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="recap-fact">
      <dt className="recap-fact-label"><Icon aria-hidden="true" />{label}</dt>
      <dd className="recap-fact-value">{children}</dd>
      {note && <dd className="recap-fact-note">{note}</dd>}
    </div>
  )
}

function SectionHeading({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <header className="recap-section-head">
      <p className="recap-eyebrow">{eyebrow}</p>
      <h2 id={id} className="recap-section-title">{title}</h2>
      {children && <p className="recap-section-note">{children}</p>}
    </header>
  )
}

/** Ranked artists with All, Headliners, Support and Local views (personal: shows; community: times seen). */
function ArtistTabs({ heading, stats, unit, note }: {
  heading: string
  stats: RecapData['personal']['artists']
  unit: (count: number) => string
  note?: ReactNode
}) {
  const views = [
    { value: 'all', label: 'All', list: stats.top, empty: 'No artists this year' },
    { value: 'headliner', label: 'Headliners', list: stats.byPosition.Headliner, empty: 'No headliners this year' },
    { value: 'support', label: 'Support', list: stats.byPosition.Support, empty: 'No support acts this year' },
    { value: 'local', label: 'Local', list: stats.byPosition.Local, empty: 'No local acts this year' },
  ]
  return (
    <section className="recap-panel" aria-label={heading}>
      <h3 className="recap-panel-title">{heading}</h3>
      <Tabs defaultValue="all" className="w-full">
        <TabsList className="grid w-full grid-cols-4">
          {views.map((view) => <TabsTrigger key={view.value} value={view.value}>{view.label}</TabsTrigger>)}
        </TabsList>
        {views.map((view) => (
          <TabsContent key={view.value} value={view.value}>
            {view.list.length === 0 ? <p className="recap-empty">{view.empty}</p> : (
              <ol className="recap-ranked">
                {view.list.slice(0, 8).map((artist, index) => (
                  <li key={artist.key} className="recap-ranked-row">
                    <span className="recap-ranked-pos">{index + 1}</span>
                    <span className="recap-art">
                      <Thumb key={artist.imageUrl} src={artist.imageUrl} size={36} fallback={<Music aria-hidden="true" />} />
                    </span>
                    <span className="recap-ranked-name"><ArtistName artist={artist} /></span>
                    <span className="recap-ranked-count">{unit(artist.count)}</span>
                  </li>
                ))}
              </ol>
            )}
          </TabsContent>
        ))}
      </Tabs>
      {note && <p className="recap-footnote">{note}</p>}
    </section>
  )
}

/** Artwork thumbnail; an image that fails to load (removed upstream, blocked) falls back to the icon instead of a broken image. Decorative. */
function Thumb({ src, size, fallback }: { src: string | null; size: number; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) return <>{fallback}</>
  return <Image src={src} alt="" width={size} height={size} onError={() => setFailed(true)} />
}

function VenueList({ heading, stats, unit }: { heading: string; stats: RecapData['personal']['venues']; unit: (count: number) => string }) {
  return (
    <section className="recap-panel" aria-label={heading}>
      <h3 className="recap-panel-title">{heading}</h3>
      {stats.top.length === 0 ? <p className="recap-empty">No venues this year</p> : (
        <ol className="recap-ranked">
          {stats.top.map((venue, index) => (
            <li key={venue.key} className="recap-ranked-row">
              <span className="recap-ranked-pos">{index + 1}</span>
              <span className="recap-art recap-art-square">
                <Thumb key={venue.imageUrl} src={venue.imageUrl} size={36} fallback={<MapPin aria-hidden="true" />} />
              </span>
              <span className="recap-ranked-name">
                <VenueName venue={venue} />
                {venue.city && <span className="recap-fact-sub">{venue.city}</span>}
              </span>
              <span className="recap-ranked-count">{unit(venue.count)}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="recap-footnote">
        {plural(stats.unique.confirmed, 'venue')} with a venue page
        {stats.unique.unresolvedNames > 0 && ` · ${plural(stats.unique.unresolvedNames, 'venue name')} not yet linked`}
        {stats.showsWithoutVenue > 0 && ` · ${plural(stats.showsWithoutVenue, 'show')} without a venue page`}
      </p>
    </section>
  )
}

function MonthStrip({ counts, year }: { counts: number[]; year: number }) {
  const max = Math.max(1, ...counts)
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return (
    <figure className="recap-panel recap-months">
      <figcaption className="recap-panel-title">Month by month</figcaption>
      <ol className="recap-month-bars" aria-label={`Shows you attended each month of ${year}`}>
        {counts.map((count, index) => (
          <li key={names[index]} className="recap-month" data-empty={count === 0 ? '' : undefined}>
            <span className="recap-month-count">{count > 0 ? count : ''}</span>
            <span className="recap-month-bar" aria-hidden="true"><span style={{ height: `${(count / max) * 100}%` }} /></span>
            <span className="recap-month-name">{names[index]}</span>
            <span className="sr-only">: {plural(count, 'show')}</span>
          </li>
        ))}
      </ol>
    </figure>
  )
}

// ---- Owner-only panels -------------------------------------------------------------------------------------------

/** The member's own spending for the year, from the owner-only costs summary, concealed until revealed. */
function SpendingPanel({ year, load, onRetry }: { year: number; load: Load<CostsSummary>; onRetry: () => void }) {
  return (
    <section className="recap-panel" aria-labelledby="recap-spending">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-spending" className="recap-panel-title">Your spending</h3>
          <p className="recap-panel-sub">Only you can see this</p>
        </div>
        {load.state === 'ready' && load.data.total_shows_with_costs > 0 && <PrivacyToggle subject="spending" />}
      </div>
      {load.state === 'loading' ? <Skeleton className="h-28 rounded-control" /> : load.state === 'error' ? (
        <div className="recap-inline-error" role="alert">
          <span>Your spending could not be loaded.</span>
          <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw aria-hidden="true" />Retry</Button>
        </div>
      ) : load.data.total_shows_with_costs === 0 ? (
        <p className="recap-empty">No expenses recorded on {year} shows. <Link href="/my-profile" className="recap-link">Add them in My Shows</Link></p>
      ) : (
        <SpendingFacts summary={load.data} year={year} />
      )}
    </section>
  )
}

function SpendingFacts({ summary, year }: { summary: CostsSummary; year: number }) {
  const merch = summary.spend_by_category.find((category) => category.category === 'merch')
  return (
    <>
      <dl className="recap-facts">
        <Fact icon={Wallet} label={`Recorded for ${year} shows`} note={`${plural(summary.total_shows_with_costs, 'show')} with expenses, including upcoming or missed ones`}>
          <PrivateValue size="lg">{dollars(summary.total_spend)}</PrivateValue>
        </Fact>
        <Fact icon={Ticket} label="Spent on attended shows" note={`${summary.attended_shows_with_costs} of ${plural(summary.total_attended_shows, 'attended show')} had expenses`}>
          <PrivateValue size="lg">{dollars(summary.attended_spend)}</PrivateValue>
        </Fact>
        <Fact icon={CalendarDays} label="Average per attended show">
          <PrivateValue>{summary.total_attended_shows > 0 ? dollars(summary.average_per_show) : '—'}</PrivateValue>
        </Fact>
        {merch && (
          <Fact icon={ShoppingBag} label="Merch at shows">
            <PrivateValue>{dollars(merch.total)}</PrivateValue>
          </Fact>
        )}
        {summary.most_expensive_show && (
          <Fact icon={Flame} label="Priciest show">
            <PrivateValue size="text">{summary.most_expensive_show.title} · {dollars(summary.most_expensive_show.total)}</PrivateValue>
          </Fact>
        )}
      </dl>
      {summary.spend_by_category.length > 0 && (
        <ul className="recap-categories" aria-label="Spending by category">
          {summary.spend_by_category.map((category) => (
            <li key={category.category}>
              <CostCategoryIcon category={category.category} className="size-4" />
              <span className="recap-category-name">{category.label}</span>
              <PrivateValue size="sm">{dollars(category.total)}</PrivateValue>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function BadgesPanel({ year, load, onRetry }: { year: number; load: Load<YearBadge[]>; onRetry: () => void }) {
  return (
    <section className="recap-panel" aria-labelledby="recap-badges">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-badges" className="recap-panel-title">Badges earned in {year}</h3>
          <p className="recap-panel-sub">Your own badges for this year</p>
        </div>
        <Link href="/my-profile/badges" className="recap-link recap-panel-link">All badges</Link>
      </div>
      {load.state === 'loading' ? <Skeleton className="h-28 rounded-control" /> : load.state === 'error' ? (
        <div className="recap-inline-error" role="alert">
          <span>Your badges could not be loaded.</span>
          <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw aria-hidden="true" />Retry</Button>
        </div>
      ) : load.data.length === 0 ? (
        <p className="recap-empty">No badges earned for {year}.</p>
      ) : (
        <ul className="recap-badges">
          {load.data.map((badge) => {
            const Icon = badge.secret ? Sparkles : CATEGORY_ICONS[badge.category ?? ''] ?? Award
            return (
              <li key={badge.key} className="recap-badge">
                <BadgeMedal state="unlocked" compact secret={badge.secret} imageUrl={badge.imageUrl} proxy={badge.secret}
                  fallback={<Icon className="size-6" />} />
                <span className="recap-badge-text">
                  <span className="recap-badge-name">{badge.name}{badge.secret && <span className="recap-unlinked">secret</span>}</span>
                  <span className="recap-fact-sub">{badge.description}</span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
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
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  const isCurrentYear = selectedYear === showYear(new Date())

  return (
    <>
      <ProfileShell title="Recap">
        <FinancialPrivacyProvider>
          <div className="recap">
            <div className="recap-yearbar">
              <YearSelector label="Recap year" years={yearOptions()} value={selectedYear} onValueChange={setSelectedYear} />
            </div>

            {loading ? (
              <div className="recap" aria-hidden="true">
                <Skeleton className="h-56 rounded-card" />
                <Skeleton className="h-72 rounded-card" />
              </div>
            ) : loadError ? (
              <ErrorState title="Your recap could not be loaded" description="Check your connection and try again." onRetry={() => void fetchRecapData()} />
            ) : !recapData ? null : recapData.community.showsHeld === 0 ? (
              <>
                <EmptyState
                  icon={CalendarDays}
                  title={`No shows in ${selectedYear}${isCurrentYear ? ' yet' : ''}`}
                  description={`There are no shows to recap for ${selectedYear}.`}
                  actionLabel="Go to Shows"
                  onAction={() => router.push('/shows')}
                />
                <div className="recap-grid">
                  <SpendingPanel year={selectedYear} load={spending} onRetry={() => void fetchSpending()} />
                  <BadgesPanel year={selectedYear} load={yearBadges} onRetry={() => void fetchBadges()} />
                </div>
              </>
            ) : (
              <RecapBody
                data={recapData}
                viewerId={profile.id}
                isCurrentYear={isCurrentYear}
                copySuccess={copySuccess}
                onPlay={() => setShowStoryPlayer(true)}
                onCopy={handleCopySummary}
                spending={<SpendingPanel year={selectedYear} load={spending} onRetry={() => void fetchSpending()} />}
                badges={<BadgesPanel year={selectedYear} load={yearBadges} onRetry={() => void fetchBadges()} />}
              />
            )}
          </div>
        </FinancialPrivacyProvider>
      </ProfileShell>

      {showStoryPlayer && storyRecap && (
        <RecapStoryPlayer recap={storyRecap} onClose={() => setShowStoryPlayer(false)} />
      )}
    </>
  )
}

function RecapBody({ data, viewerId, isCurrentYear, copySuccess, onPlay, onCopy, spending, badges }: {
  data: RecapData
  viewerId: string
  isCurrentYear: boolean
  copySuccess: boolean
  onPlay: () => void
  onCopy: () => void
  spending: ReactNode
  badges: ReactNode
}) {
  const { personal: me, community: group, year } = data
  const artwork = me.artists.top.filter((artist) => artist.imageUrl).slice(0, 4)
  const timesSeen = (count: number) => plural(count, 'time seen', 'times seen')
  const showCount = (count: number) => plural(count, 'show')
  const visits = (count: number) => plural(count, 'visit')
  const maxShows = Math.max(1, ...group.leaderboard.map((entry) => entry.totalShows))
  const artistNote = (stats: RecapData['personal']['artists']) => (
    <>
      {plural(stats.unique.confirmed, 'artist')} with an artist page
      {stats.unique.unresolvedNames > 0 && ` · ${plural(stats.unique.unresolvedNames, 'billed name')} not yet linked, listed separately`}
    </>
  )

  return (
    <>
      {/* ---- Hero ---- */}
      <section className="recap-hero" aria-labelledby="recap-hero-title">
        <div className="recap-hero-copy">
          <p className="recap-eyebrow">Your {year} in live music{isCurrentYear ? ' so far' : ''}</p>
          <h2 id="recap-hero-title" className="recap-hero-title">
            <span className="recap-hero-number">{me.totalShows}</span> {me.totalShows === 1 ? 'show' : 'shows'}
          </h2>
          <p className="recap-hero-note">
            {me.totalShows === 0
              ? `You haven't attended a show in ${year}${isCurrentYear ? ' yet' : ''}. The community's year is below.`
              : `${plural(me.artists.unique.confirmed, 'artist')} and ${plural(me.venues.unique.total, 'venue')}${me.rank ? `, ranked ${ordinal(me.rank.position)} of ${plural(me.rank.total, 'attendee')}` : ''}.`}
          </p>
          <div className="recap-actions">
            {me.totalShows > 0 && (
              <Button onClick={onPlay}><Play aria-hidden="true" />Play your story</Button>
            )}
            <Button variant="outline" onClick={onCopy}>
              {copySuccess ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copySuccess ? 'Copied!' : 'Copy summary'}
            </Button>
          </div>
        </div>
        {artwork.length > 0 && (
          <div className="recap-hero-art" aria-hidden="true">
            {artwork.map((artist) => <Thumb key={`${artist.key}:${artist.imageUrl}`} src={artist.imageUrl} size={96} fallback={<span className="recap-hero-art-missing"><Music /></span>} />)}
          </div>
        )}
        {me.totalShows > 0 && (
          <dl className="recap-hero-figures">
            <div><dt>Artists</dt><dd>{me.artists.unique.confirmed}</dd></div>
            <div><dt>Venues</dt><dd>{me.venues.unique.total}</dd></div>
            <div><dt>Per month</dt><dd>{me.avgPerMonth.toFixed(1)}</dd></div>
            <div><dt>Rank</dt><dd>{me.rank ? `#${me.rank.position}` : '—'}</dd></div>
          </dl>
        )}
      </section>

      {/* ---- Personal ---- */}
      <section className="recap-section" aria-labelledby="recap-you">
        <SectionHeading id="recap-you" eyebrow="Personal" title="Your year" />
        {me.totalShows === 0 ? (
          <EmptyState icon={Ticket} title={`No attended shows in ${year}`}
            description="A show counts once it has started and you are Going. Mark past shows you went to as Going to see them here." />
        ) : (
          <>
            <div className="recap-grid">
              <section className="recap-panel" aria-label="Your highlights">
                <h3 className="recap-panel-title">Highlights</h3>
                <dl className="recap-facts">
                  {me.firstShow && <Fact icon={Sparkles} label="First show"><ShowLink show={me.firstShow} /></Fact>}
                  {me.lastShow && me.lastShow.id !== me.firstShow?.id && <Fact icon={Ticket} label="Latest show"><ShowLink show={me.lastShow} /></Fact>}
                  {me.artists.mostSeen && (
                    <Fact icon={Mic} label="Most seen artist" note={`${showCount(me.artists.mostSeen.count)}${tied(me.artists.mostSeen.tiedWith)}`}>
                      <ArtistName artist={me.artists.mostSeen} />
                    </Fact>
                  )}
                  {me.venues.topVenue && (
                    <Fact icon={MapPin} label="Top venue" note={`${visits(me.venues.topVenue.count)}${tied(me.venues.topVenue.tiedWith)}`}>
                      <VenueName venue={me.venues.topVenue} />
                    </Fact>
                  )}
                  {me.busiestMonth && (
                    <Fact icon={Flame} label="Busiest month" note={`${showCount(me.busiestMonth.count)}${tied(me.busiestMonth.tiedWith)}`}>{me.busiestMonth.month}</Fact>
                  )}
                  {me.mostCommonDay && (
                    <Fact icon={CalendarDays} label="Favorite night" note={`${showCount(me.mostCommonDay.count)}${tied(me.mostCommonDay.tiedWith)}`}>{me.mostCommonDay.day}</Fact>
                  )}
                  <Fact icon={Users} label="Solo shows" note="Shows where you were the only member going">{me.solos}</Fact>
                  <Fact icon={CalendarDays} label="Back-to-back nights"
                    note={me.backToBack.runs.length > 0 ? me.backToBack.runs.slice(0, 2).map((run) => run.map(calendarDay).join(', ')).join(' · ') : 'Shows on consecutive days'}>
                    {me.backToBack.count}
                  </Fact>
                  {me.longestGap && (
                    <Fact icon={Info} label="Longest break" note={`${day(me.longestGap.from.dateTime)} → ${day(me.longestGap.to.dateTime)}`}>
                      {plural(me.longestGap.days, 'day')}
                    </Fact>
                  )}
                </dl>
              </section>
              <MonthStrip counts={me.monthlyCounts} year={year} />
            </div>
            <div className="recap-grid">
              <ArtistTabs heading="Your artists" stats={me.artists} unit={showCount} note={artistNote(me.artists)} />
              <VenueList heading="Your venues" stats={me.venues} unit={visits} />
            </div>
          </>
        )}
        <div className="recap-grid">
          {spending}
          {badges}
        </div>
      </section>

      {/* ---- Community ---- */}
      <section className="recap-section" aria-labelledby="recap-community">
        <SectionHeading id="recap-community" eyebrow="Community" title={`The group's ${year}`}>
          Every member&apos;s attendance. Spending, tickets and private badges are never part of it.
        </SectionHeading>
        <dl className="recap-figures">
          <div><dt>Shows held</dt><dd>{group.showsHeld}</dd></div>
          <div><dt>Attendances</dt><dd>{group.attendances}</dd></div>
          <div><dt>Attendees</dt><dd>{group.attendees}</dd></div>
          <div><dt>Per attendee</dt><dd>{group.averagePerAttendee.toFixed(1)}</dd></div>
        </dl>

        <div className="recap-grid">
          <section className="recap-panel" aria-labelledby="recap-leaderboard">
            <h3 id="recap-leaderboard" className="recap-panel-title">Leaderboard</h3>
            {group.leaderboard.length === 0 ? <p className="recap-empty">Nobody has attended a show in {year} yet</p> : (
              <>
                <ol className="recap-leaderboard">
                  {group.leaderboard.map((entry) => (
                    <li key={entry.key} className="recap-leader" data-you={entry.key === viewerId ? '' : undefined}>
                      <span className="recap-leader-rank">{entry.rank}</span>
                      <Avatar name={entry.displayName} url={entry.avatarUrl} size={32} />
                      <span className="recap-leader-name"><MemberName member={entry} /></span>
                      <span className="recap-leader-count">{showCount(entry.totalShows)}</span>
                      <span className="recap-leader-bar" aria-hidden="true">
                        <span style={{ width: `${(entry.totalShows / maxShows) * 100}%` }} />
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="recap-footnote">Equal totals share a rank. Maybe, Not Going and upcoming shows never count.</p>
              </>
            )}
          </section>
          {group.monthlyData.length > 0 && (
            <section className="recap-panel recap-panel-chart" aria-labelledby="recap-trend">
              <h3 id="recap-trend" className="recap-panel-title">Monthly trend</h3>
              <RecapChart
                data={group.monthlyData.map((series) => ({ name: series.key, displayName: series.displayName, monthlyCounts: series.monthlyCounts, color: series.color }))}
                year={year}
              />
            </section>
          )}
        </div>

        <section className="recap-panel" aria-labelledby="recap-group-highlights">
          <h3 id="recap-group-highlights" className="recap-panel-title">Group highlights</h3>
          <dl className="recap-facts recap-facts-wide">
            {group.mostActive && (
              <Fact icon={Award} label="Most shows" note={`${showCount(group.mostActive.count)}${tied(group.mostActive.tiedWith)}`}>
                <MemberName member={group.mostActive.member} />
              </Fact>
            )}
            {group.mostPeopleInOneShow && (
              <Fact icon={Users} label="Biggest turnout" note={`${plural(group.mostPeopleInOneShow.count, 'member')} going${tied(group.mostPeopleInOneShow.tiedWith)}`}>
                <ShowLink show={group.mostPeopleInOneShow.show} />
              </Fact>
            )}
            {group.artists.mostSeen && (
              <Fact icon={Mic} label="Most seen artist" note={`${timesSeen(group.artists.mostSeen.count)}${tied(group.artists.mostSeen.tiedWith)}`}>
                <ArtistName artist={group.artists.mostSeen} />
              </Fact>
            )}
            {group.venues.topVenue && (
              <Fact icon={MapPin} label="Top venue" note={`${visits(group.venues.topVenue.count)}${tied(group.venues.topVenue.tiedWith)}`}>
                <VenueName venue={group.venues.topVenue} />
              </Fact>
            )}
            {group.busiestMonth && (
              <Fact icon={Flame} label="Busiest month" note={`${plural(group.busiestMonth.count, 'attendance')}${tied(group.busiestMonth.tiedWith)}`}>{group.busiestMonth.month}</Fact>
            )}
            {group.mostPopularDay && (
              <Fact icon={CalendarDays} label="Most popular night" note={`${plural(group.mostPopularDay.count, 'attendance')}${tied(group.mostPopularDay.tiedWith)}`}>{group.mostPopularDay.day}</Fact>
            )}
            {group.mostSolos && (
              <Fact icon={Users} label="Most solo shows" note={`${showCount(group.mostSolos.count)}${tied(group.mostSolos.tiedWith)}`}>
                <MemberName member={group.mostSolos.member} />
              </Fact>
            )}
            {group.biggestStreak && (
              <Fact icon={Flame} label="Longest monthly streak" note={`${plural(group.biggestStreak.streak, 'month')} in a row${tied(group.biggestStreak.tiedWith)}`}>
                <MemberName member={group.biggestStreak.member} />
              </Fact>
            )}
            {group.mostDiverse && (
              <Fact icon={Music} label="Widest taste" note={`${group.mostDiverse.diversity.toFixed(1)} artists per show${tied(group.mostDiverse.tiedWith)}`}>
                <MemberName member={group.mostDiverse.member} />
              </Fact>
            )}
          </dl>
        </section>

        <div className="recap-grid">
          <ArtistTabs heading="Group artists" stats={group.artists} unit={timesSeen} note={artistNote(group.artists)} />
          <VenueList heading="Group venues" stats={group.venues} unit={visits} />
        </div>
      </section>

      <details className="recap-method">
        <summary>How Recap counts</summary>
        <ul>
          <li>A show counts as attended once it has started and the member is Going. Maybe, Not Going and upcoming shows never count.</li>
          <li>Years are Eastern calendar years. Every show counts on its own, including each date of a series.</li>
          <li>Artists and venues with a page are counted by identity, so two artists or venues sharing a name stay apart. An artist listed twice on one lineup counts once.</li>
          <li>Older lineup entries and venues not yet linked to a page still count under their billed name, marked “not linked”, and are never merged into a page by name. Placeholder venues such as TBA are not counted as venues.</li>
          <li>Imported history not yet claimed by an account appears under its original name, without a profile link.</li>
          <li>Spending is yours alone and comes from the expenses you recorded; it is never part of the community figures, your story or the copied summary.</li>
        </ul>
      </details>
    </>
  )
}
