'use client'

// The Personal tab of Recap (Phase 8 refinement): the annual hero, a compact highlight grid, the full-width month
// chart, paired artist and venue rankings, the owner-only spending panel and the year's badge gallery. Every figure
// comes from RecapData (lib/recap-stats.ts), the owner-only costs summary or the owner-only badges response. All time
// (RecapAllTime.tsx) shares the spending panel, hero artwork and rankings.
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  CalendarDays, CalendarRange, Download, Flame, MapPin, Mic, Music, Play,
  RefreshCw, ShoppingBag, Tent, Ticket, Wallet, type LucideIcon,
} from 'lucide-react'
import { formatInTimeZone } from 'date-fns-tz'
import { formatMinorUnits, hasRecordedSpending, type CostsSummary } from '@/lib/costs'
import { merchNote } from '@/lib/merch-figures'
import { describeDelta } from '@/lib/recap-comparison'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { MONTH_NAMES, type ArtistStat, type RecapData, type RecapPeriod } from '@/lib/recap-stats'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { PrivacyToggle, PrivateBarFill, PrivateValue } from '@/components/FinancialPrivacy'
import { describeEqualMonthRun, ordinal } from '@/components/recap/stories'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/state-panel'
import { RecapMonthChart } from './RecapMonthChart'
import { RecapMoreActions } from './RecapMoreActions'
import { ArtistRanking, VenueRanking } from './RecapRanking'
import {
  ArtistName, artistLabel, calendarDay, day, Fact, Lead, Moment, plural, ShowLink, SectionHead, Thumb, tieNote, VenueName,
} from './RecapParts'

export type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }
export type { StoryBadge as YearBadge } from './stories/types'
import type { StoryBadge as YearBadge } from './stories/types'

const dollars = (amount: number) => formatMinorUnits(Math.round(amount * 100))
/** Badges shown before Show all: one row on wide screens, two to four rows on narrower ones. */
export const BADGES_INITIAL = 12

// ---- Hero ----------------------------------------------------------------------------------------------------------

export function RecapHero({ data, onPlay, onCopy, onDownload }: {
  data: RecapData
  onPlay: () => void
  onCopy: () => void
  onDownload: () => void
}) {
  const { personal: me, year, complete, monthsCovered } = data
  const art = heroArtists(me.artists.ranking)
  const empty = me.totalShows === 0
  // FT-0197: one muted line under a figure when the earlier year has something to compare; nothing otherwise.
  const delta = (current: number, figure: 'shows' | 'artists' | 'venues' | 'perMonth') => empty ? null : describeDelta(current, data.comparison, figure)
  const showsDelta = delta(me.totalShows, 'shows')
  const artistsDelta = delta(me.artists.unique.total, 'artists')
  const venuesDelta = delta(me.venues.unique.total, 'venues')
  const perMonthDelta = delta(me.avgPerMonth, 'perMonth')
  // The current year runs to today (Eastern); a finished year is the whole calendar year.
  const span = complete ? `January 1 to December 31, ${year}` : `January 1 to ${formatInTimeZone(new Date(), SHOW_TIME_ZONE, 'MMMM d, yyyy')}`
  return (
    <section className="recap-hero" aria-labelledby="recap-hero-title" data-art={art.length > 0 ? art.length : undefined}>
      <div className="recap-hero-copy">
        <p className="recap-hero-eyebrow">
          <span className="recap-hero-status" data-complete={complete ? '' : undefined}>{complete ? 'Complete' : 'So far'}</span>
          Your {year} in live music
        </p>
        <h2 id="recap-hero-title" className="recap-hero-title">
          <span className="recap-hero-number">{me.totalShows}</span>
          <span className="recap-hero-unit">{me.totalShows === 1 ? 'show' : 'shows'}</span>
        </h2>
        {showsDelta && <p className="recap-hero-delta">{showsDelta}</p>}
        {me.sets && me.sets.festivalDays > 0 && <p className="recap-hero-including">Including {plural(me.sets.festivalDays, 'festival day')}</p>}
        {empty ? (
          <p className="recap-hero-note">
            You haven&apos;t attended a show in {year}{complete ? '' : ' yet'}. A show counts once it has started and you are Going.
            The community&apos;s year is in the Community tab.
          </p>
        ) : (
          <dl className="recap-hero-stats" data-stats={me.sets && me.sets.sets > 0 ? 5 : 4}>
            {me.sets && me.sets.sets > 0 && (
              <div>
                <dt>Sets</dt>
                <dd>{me.sets.sets}</dd>
              </div>
            )}
            <div>
              <dt>Artists</dt>
              <dd>{me.artists.unique.total}</dd>
              {artistsDelta && <dd className="recap-hero-stat-note">{artistsDelta}</dd>}
            </div>
            <div>
              <dt>Venues</dt>
              <dd>{me.venues.unique.total}</dd>
              {venuesDelta && <dd className="recap-hero-stat-note">{venuesDelta}</dd>}
            </div>
            <div>
              <dt>Per month</dt>
              <dd>{me.avgPerMonth.toFixed(1)}</dd>
              <dd className="recap-hero-stat-note">over {plural(monthsCovered, 'month')}{complete ? '' : ' so far'}</dd>
              {perMonthDelta && <dd className="recap-hero-stat-note">{perMonthDelta}</dd>}
            </div>
            <div>
              <dt>Community rank</dt>
              <dd>{me.rank ? ordinal(me.rank.position) : '—'}</dd>
              <dd className="recap-hero-stat-note">
                {me.rank ? `${me.rank.tiedWith > 0 ? 'tied, ' : ''}of ${plural(me.rank.total, 'attendee')}` : 'no attendance yet'}
              </dd>
            </div>
          </dl>
        )}
        <p className="recap-hero-span">{span}</p>
        <div className="recap-actions">
          {!empty && <Button onClick={onPlay}><Play aria-hidden="true" />Play your story</Button>}
          {!empty && <Button variant="outline" onClick={onDownload}><Download aria-hidden="true" />Download<span className="max-sm:sr-only"> artwork</span></Button>}
          <RecapMoreActions onCopy={onCopy} />
        </div>
      </div>
      <HeroArt artists={art} mostSeen={me.artists.ranking[0]} />
    </section>
  )
}

/** The artists whose pictures make up the hero's mosaic. */
export const heroArtists = (ranking: readonly ArtistStat[]) => ranking.filter((artist) => artist.imageUrl).slice(0, 5)

export function HeroArt({ artists, mostSeen }: { artists: readonly ArtistStat[]; mostSeen: ArtistStat | undefined }) {
  const lead = artists[0]
  if (!lead) return null
  return (
    <div className="recap-hero-art" aria-hidden="true">
      {artists.map((artist, index) => (
        <span key={artist.key} className="recap-hero-tile" data-lead={index === 0 ? '' : undefined}>
          <Thumb key={artist.imageUrl} src={artist.imageUrl} size={index === 0 ? 320 : 160} eager={index === 0} fallback={<span className="recap-hero-art-missing"><Music /></span>} />
        </span>
      ))}
      {/* The caption names the most seen artist, so it appears only when the leading picture is theirs. */}
      {lead.key === mostSeen?.key && (
        <span className="recap-hero-caption">
          <span>Most seen</span>
          {artistLabel(lead)}
        </span>
      )}
    </div>
  )
}

// ---- Highlights ------------------------------------------------------------------------------------------------------

function PersonalHighlights({ data }: { data: RecapData }) {
  const { personal: me } = data
  const show = (count: number) => plural(count, 'show')
  const artistTies = me.artists.mostSeen ? me.artists.ranking.filter((a) => a.rank === 1 && a.key !== me.artists.mostSeen!.key).map(artistLabel) : []
  const venueTies = me.venues.topVenue ? me.venues.ranking.filter((v) => v.rank === 1 && v.key !== me.venues.topVenue!.key).map((v) => v.name) : []
  const monthTies = me.busiestMonth
    ? me.monthlyCounts.flatMap((count, index) => (count === me.busiestMonth!.count && index !== me.busiestMonth!.monthIndex ? [MONTH_NAMES[index]] : []))
    : []
  const steady = me.equalMonthRun ? describeEqualMonthRun(me.equalMonthRun) : null
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ')
  const soloNote = me.solos === 0 ? 'Every show had another member going' : 'You were the only member going'
  return (
    <section className="recap-block" aria-labelledby="recap-highlights">
      <SectionHead id="recap-highlights" title="Highlights" />
      <div className="recap-report" role="group" aria-label="Your highlights">
        {(me.artists.mostSeen || me.venues.topVenue) && (
          <div className="recap-leads">
            {me.artists.mostSeen && (
              <Lead label="Most seen artist" art={{ src: me.artists.mostSeen.imageUrl, round: true }} fallback={<Mic />}
                note={join(show(me.artists.mostSeen.count), tieNote(artistTies))}>
                <ArtistName artist={me.artists.mostSeen} />
              </Lead>
            )}
            {me.venues.topVenue && (
              <Lead label="Top venue" art={{ src: me.venues.topVenue.imageUrl }} fallback={<MapPin />}
                note={join(plural(me.venues.topVenue.count, 'visit'), tieNote(venueTies))}>
                <VenueName venue={me.venues.topVenue} />
              </Lead>
            )}
          </div>
        )}
        {(me.firstShow || me.lastShow) && (
          <div className="recap-moments">
            {me.firstShow && <Moment label="First show" date={day(me.firstShow.dateTime)}><ShowLink show={me.firstShow} /></Moment>}
            {me.lastShow && me.lastShow.id !== me.firstShow?.id && <Moment label="Latest show" date={day(me.lastShow.dateTime)}><ShowLink show={me.lastShow} /></Moment>}
          </div>
        )}
        <dl className="recap-facts">
          {me.busiestMonth && <Fact label="Busiest month" note={join(show(me.busiestMonth.count), tieNote(monthTies))}>{me.busiestMonth.month}</Fact>}
          {steady && <Fact label="Steady months" note={join(steady.range, steady.length, steady.others)}>{steady.figure}</Fact>}
          {me.mostCommonDay && (
            <Fact label="Favorite night"
              note={join(show(me.mostCommonDay.count), me.mostCommonDay.tiedWith > 0 ? `Tied with ${plural(me.mostCommonDay.tiedWith, 'other night')}` : '')}>
              {me.mostCommonDay.day}
            </Fact>
          )}
          <Fact label="Solo shows" note={soloNote}>{me.solos === 0 ? 'None' : me.solos}</Fact>
          <Fact label="Back-to-back nights"
            note={me.backToBack.runs.length > 0 ? me.backToBack.runs.slice(0, 2).map((run) => run.map(calendarDay).join(', ')).join(' · ') : me.backToBack.count === 0 ? 'No shows on consecutive days' : 'Shows on consecutive days'}>
            {me.backToBack.count === 0 ? 'None' : me.backToBack.count}
          </Fact>
          {me.longestGap && (
            <Fact label="Longest break" note={`${day(me.longestGap.from.dateTime)} to ${day(me.longestGap.to.dateTime)}`}>
              {plural(me.longestGap.days, 'day')}
            </Fact>
          )}
        </dl>
      </div>
    </section>
  )
}

// ---- Owner-only panels -------------------------------------------------------------------------------------------

export function InlineError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="recap-inline-error" role="alert">
      <span>Your {what} could not be loaded.</span>
      <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw aria-hidden="true" />Try again</Button>
    </div>
  )
}

/** The member's own spending for the period, from the owner-only costs summary, concealed until revealed. */
export function SpendingPanel({ year, load, onRetry }: { year: RecapPeriod; load: Load<CostsSummary>; onRetry: () => void }) {
  // FT-0198: merchandise records alone are enough for the panel to appear (a compact merchandise line instead of the spending facts).
  const spent = load.state === 'ready' && hasRecordedSpending(load.data)
  const merch = load.state === 'ready' ? load.data.merch ?? null : null
  const ready = spent || merch !== null
  return (
    <section className="recap-panel" aria-labelledby="recap-spending">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-spending" className="recap-panel-title">{!spent && merch ? 'Your merchandise' : 'Your spending'}</h3>
          <p className="recap-panel-sub">Only you can see this. Never part of the community, your story or the copied summary.</p>
        </div>
        {ready && <PrivacyToggle subject="spending" />}
      </div>
      {load.state === 'loading' ? <Skeleton className="h-28 rounded-control" /> : load.state === 'error' ? (
        <InlineError what="spending" onRetry={onRetry} />
      ) : !ready ? (
        <p className="recap-empty">{year === 'all' ? 'No expenses recorded yet.' : `No expenses recorded on ${year} shows.`} <Link href="/profile" className="recap-link">Add them in My Shows</Link></p>
      ) : spent ? (
        <SpendingFacts summary={load.data} year={year} />
      ) : (
        <dl className="recap-spend-groups">
          <div className="recap-spend-group">
            <Money icon={ShoppingBag} label="Merch collected" size="text" value={merchNote(merch!)} concealed={false} />
          </div>
        </dl>
      )}
    </section>
  )
}

/** `concealed` is false only for a count of things (merchandise units), which is not an amount of money and stays visible while amounts are hidden (WS-Q, Q-06). */
function Money({ icon: Icon, label, value, note, size = 'md', concealed = true }: {
  icon: LucideIcon
  label: string
  value: ReactNode
  note?: ReactNode
  size?: 'lg' | 'md' | 'text'
  concealed?: boolean
}) {
  return (
    <div className="recap-money">
      <dt className="recap-money-label"><Icon aria-hidden="true" />{label}</dt>
      <dd className="recap-money-value">{concealed ? <PrivateValue size={size}>{value}</PrivateValue> : value}</dd>
      {note && <dd className="recap-money-note">{note}</dd>}
    </div>
  )
}

function SpendingFacts({ summary, year }: { summary: CostsSummary; year: RecapPeriod }) {
  const merch = summary.spend_by_category.find((category) => category.category === 'merch')
  const top = Math.max(1, ...summary.spend_by_category.map((category) => category.total))
  return (
    <div className="recap-spend">
      <dl className="recap-spend-groups">
        <div className="recap-spend-group">
          <p className="recap-spend-group-title">Shows you attended</p>
          <Money icon={Ticket} label="Spent on attended shows" size="lg" value={dollars(summary.attended_spend)}
            note={`Expenses recorded for ${summary.attended_shows_with_costs} of ${plural(summary.total_attended_shows, 'attended show')}`} />
          <Money icon={CalendarDays} label="Average per attended show"
            value={summary.total_attended_shows > 0 ? dollars(summary.average_per_show) : '—'} />
          {year === 'all' && (
            <Money icon={Mic} label="Per artist attendance" value={summary.cost_per_artist === null ? '—' : dollars(summary.cost_per_artist)} />
          )}
        </div>
        <div className="recap-spend-group">
          <p className="recap-spend-group-title">Everything recorded</p>
          <Money icon={Wallet} label={`Recorded for ${year === 'all' ? 'all' : year} shows`} size="lg" value={dollars(summary.total_spend)}
            note={`${plural(summary.total_shows_with_costs, 'show')} with expenses, including upcoming or missed ones`} />
          {summary.festival_spend > 0 && (
            <Money icon={Tent} label="Whole-festival expenses" value={dollars(summary.festival_spend)}
              note="Passes, lodging and travel for a whole festival. Counted once, in the total above, and never added to a day." />
          )}
          {merch
            ? <Money icon={ShoppingBag} label="Merch at shows" value={dollars(merch.total)} note={summary.merch ? merchNote(summary.merch) : undefined} />
            : summary.merch && <Money icon={ShoppingBag} label="Merch collected" size="text" value={merchNote(summary.merch)} concealed={false} />}
          {summary.most_expensive_show && (
            <Money icon={Flame} label="Priciest show" size="text"
              value={`${summary.most_expensive_show.title} · ${dollars(summary.most_expensive_show.total)}`} />
          )}
        </div>
      </dl>
      {year === 'all' && (
        <p className="recap-footnote">All time includes expenses on shows dated in later years, so it can be more than the annual Recaps added together.</p>
      )}
      {summary.spend_by_category.length > 0 && (
        <div className="recap-spend-group">
          <p className="recap-spend-group-title">By category (all recorded)</p>
          <ul className="recap-categories" aria-label="Spending by category">
            {summary.spend_by_category.map((category) => (
              <li key={category.category}>
                <CostCategoryIcon category={category.category} className="size-4" />
                <span className="recap-category-name">{category.label}</span>
                <PrivateValue size="sm">{dollars(category.total)}</PrivateValue>
                <span className="recap-category-bar"><PrivateBarFill percent={(category.total / top) * 100} className="recap-category-fill" /></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** The year's own badges as a compact gallery: names and artwork first, descriptions for assistive technology. */
export function BadgeGallery({ year, load, onRetry }: { year: number; load: Load<YearBadge[]>; onRetry: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const count = load.state === 'ready' ? load.data.length : null
  const list = load.state === 'ready' ? (expanded ? load.data : load.data.slice(0, BADGES_INITIAL)) : []
  return (
    <section className="recap-panel" aria-labelledby="recap-badges">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-badges" className="recap-panel-title">
            Badges earned in {year}{count !== null && count > 0 && <span className="recap-count-pill">{count}</span>}
          </h3>
          <p className="recap-panel-sub">Your own badges for this year, secret ones included</p>
        </div>
        <Link href="/profile/badges" className="recap-link recap-panel-link">All badges</Link>
      </div>
      {load.state === 'loading' ? <Skeleton className="h-24 rounded-control" /> : load.state === 'error' ? (
        <InlineError what="badges" onRetry={onRetry} />
      ) : load.data.length === 0 ? (
        <p className="recap-empty">No badges earned for {year}.</p>
      ) : (
        <>
          <ul className="recap-badge-grid" aria-label={`Badges earned in ${year}`}>
            {list.map((badge) => {
              return (
                <li key={badge.key} className="recap-badge" title={badge.description}>
                  {badge.secret
                    ? <AchievementMedal secret="earned" secretArtwork={badge.secretArtwork} size={48} />
                    : <AchievementMedal artKey={badge.artworkKey} size={48} />}
                  <span className="recap-badge-name">{badge.name}</span>
                  {badge.secret && <span className="recap-unlinked">secret</span>}
                  <span className="sr-only">: {badge.description}</span>
                </li>
              )
            })}
          </ul>
          {load.data.length > BADGES_INITIAL && (
            <div className="recap-more">
              <Button variant="outline" size="sm" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
                {expanded ? 'Show fewer' : `Show all ${load.data.length}`}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

// ---- The tab ---------------------------------------------------------------------------------------------------------

export function PersonalTab({ data, hero, spending, badges }: {
  data: RecapData
  hero: ReactNode
  spending: ReactNode
  badges: ReactNode
}) {
  const { personal: me, year } = data
  const shows = (count: number) => plural(count, 'show')
  const visits = (count: number) => plural(count, 'visit')
  return (
    <div className="recap-tab">
      {hero}
      {me.totalShows === 0 ? (
        <EmptyState icon={CalendarRange} title={`No attended shows in ${year}`}
          description="A show counts once it has started and you went. Choose “I went” on past shows to see them here." />
      ) : (
        <>
          <PersonalHighlights data={data} />
          <RecapMonthChart id="recap-months" counts={me.monthlyCounts} year={year} monthsCovered={data.monthsCovered} equalRun={me.equalMonthRun} />
          <div className="recap-pair">
            <ArtistRanking id="recap-artists" heading="Your artists" ranking={me.artists.ranking} unit={shows} note={<ArtistNote stats={me.artists} />} />
            <VenueRanking id="recap-venues" heading="Your venues" ranking={me.venues.ranking} unit={visits} note={<VenueNote stats={me.venues} />} />
          </div>
        </>
      )}
      {badges}
      {spending}
    </div>
  )
}

export function ArtistNote({ stats, ranked = false }: { stats: RecapData['personal']['artists']; ranked?: boolean }) {
  return <>{plural(stats.unique.total, 'artist')}{ranked ? ' · equal counts share a rank (=)' : ''}</>
}

export function VenueNote({ stats }: { stats: RecapData['personal']['venues'] }) {
  return <>{plural(stats.unique.total, 'venue')}</>
}
