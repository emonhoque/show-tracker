'use client'

// The Personal tab of Recap (Phase 8 refinement): the annual hero, a compact highlight grid, the full-width month
// chart, paired artist and venue rankings, the owner-only spending panel and the year's badge gallery. Every figure
// comes from RecapData (lib/recap-stats.ts), the owner-only costs summary or the owner-only badges response.
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  Award, Building2, CalendarDays, CalendarRange, Check, Copy, Download, Flame, Handshake, Hourglass, MapPin, Mic, Moon, Music, Play,
  RefreshCw, Repeat, ShoppingBag, Sparkles, Ticket, User, Wallet, type LucideIcon,
} from 'lucide-react'
import { formatInTimeZone } from 'date-fns-tz'
import { formatMinorUnits, type CostsSummary } from '@/lib/costs'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { MONTH_NAMES, type RecapData } from '@/lib/recap-stats'
import { BadgeMedal } from '@/components/BadgeMedal'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { PrivacyToggle, PrivateBarFill, PrivateValue } from '@/components/FinancialPrivacy'
import { ordinal } from '@/components/recap/stories'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/state-panel'
import { RecapMonthChart } from './RecapMonthChart'
import { ArtistRanking, VenueRanking } from './RecapRanking'
import {
  ArtistName, artistLabel, calendarDay, day, Highlight, HighlightGrid, plural, ShowLink, SectionHead, Thumb, tieNote, VenueName,
} from './RecapParts'

export type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }
export interface YearBadge { key: string; name: string; description: string; category: string | null; imageUrl: string | null; secret: boolean }

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  attendance: Ticket, streaks: Flame, venues: Building2, artists: Mic, social: Handshake, merch: ShoppingBag,
}
const dollars = (amount: number) => formatMinorUnits(Math.round(amount * 100))
/** Badges shown before Show all: one row on wide screens, two to four rows on narrower ones. */
export const BADGES_INITIAL = 12

// ---- Hero ----------------------------------------------------------------------------------------------------------

export function RecapHero({ data, copied, onPlay, onCopy, onDownload }: {
  data: RecapData
  copied: boolean
  onPlay: () => void
  onCopy: () => void
  onDownload: () => void
}) {
  const { personal: me, year, complete, monthsCovered } = data
  const artwork = me.artists.ranking.filter((artist) => artist.imageUrl).slice(0, 5)
  const lead = artwork[0]
  const empty = me.totalShows === 0
  // The current year runs to today (Eastern); a finished year is the whole calendar year.
  const span = complete ? `January 1 to December 31, ${year}` : `January 1 to ${formatInTimeZone(new Date(), SHOW_TIME_ZONE, 'MMMM d, yyyy')}`
  return (
    <section className="recap-hero" aria-labelledby="recap-hero-title" data-art={artwork.length > 0 ? artwork.length : undefined}>
      <div className="recap-hero-copy">
        <p className="recap-hero-eyebrow">
          <span className="recap-hero-status" data-complete={complete ? '' : undefined}>{complete ? 'Complete' : 'So far'}</span>
          Your {year} in live music
        </p>
        <h2 id="recap-hero-title" className="recap-hero-title">
          <span className="recap-hero-number">{me.totalShows}</span>
          <span className="recap-hero-unit">{me.totalShows === 1 ? 'show' : 'shows'}</span>
        </h2>
        {empty ? (
          <p className="recap-hero-note">
            You haven&apos;t attended a show in {year}{complete ? '' : ' yet'}. A show counts once it has started and you are Going.
            The community&apos;s year is in the Community tab.
          </p>
        ) : (
          <dl className="recap-hero-stats">
            <div>
              <dt>Artists</dt>
              <dd>{me.artists.unique.confirmed}</dd>
              <dd className="recap-hero-stat-note">
                {me.artists.unique.unresolvedNames > 0 ? `with artist pages, +${plural(me.artists.unique.unresolvedNames, 'unlinked name')}` : 'with artist pages'}
              </dd>
            </div>
            <div>
              <dt>Venues</dt>
              <dd>{me.venues.unique.total}</dd>
              <dd className="recap-hero-stat-note">
                {me.venues.unique.unresolvedNames > 0 ? `incl. ${me.venues.unique.unresolvedNames} not linked` : 'all with venue pages'}
              </dd>
            </div>
            <div>
              <dt>Per month</dt>
              <dd>{me.avgPerMonth.toFixed(1)}</dd>
              <dd className="recap-hero-stat-note">over {plural(monthsCovered, 'month')}{complete ? '' : ' so far'}</dd>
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
        <p className="recap-hero-span">{span} · Eastern time</p>
        <div className="recap-actions">
          {!empty && <Button onClick={onPlay}><Play aria-hidden="true" />Play your story</Button>}
          <Button variant="outline" onClick={onCopy}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy summary'}
          </Button>
          {!empty && <Button variant="outline" onClick={onDownload}><Download aria-hidden="true" />Download artwork</Button>}
        </div>
      </div>
      {lead && (
        <div className="recap-hero-art" aria-hidden="true">
          {artwork.map((artist, index) => (
            <span key={artist.key} className="recap-hero-tile" data-lead={index === 0 ? '' : undefined}>
              <Thumb key={artist.imageUrl} src={artist.imageUrl} size={index === 0 ? 320 : 160} eager={index === 0} fallback={<span className="recap-hero-art-missing"><Music /></span>} />
            </span>
          ))}
          <span className="recap-hero-caption">
            <span>Most seen</span>
            {artistLabel(lead)}
          </span>
        </div>
      )}
    </section>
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
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ')
  return (
    <section className="recap-block" aria-labelledby="recap-highlights">
      <SectionHead id="recap-highlights" title="Highlights" />
      <HighlightGrid label="Your highlights">
        {me.firstShow && (
          <Highlight icon={Sparkles} label="First show" note={day(me.firstShow.dateTime)}><ShowLink show={me.firstShow} /></Highlight>
        )}
        {me.lastShow && me.lastShow.id !== me.firstShow?.id && (
          <Highlight icon={Ticket} label="Latest show" note={day(me.lastShow.dateTime)}><ShowLink show={me.lastShow} /></Highlight>
        )}
        {me.artists.mostSeen && (
          <Highlight icon={Mic} art={{ src: me.artists.mostSeen.imageUrl, round: true }} label="Most seen artist"
            note={join(show(me.artists.mostSeen.count), tieNote(artistTies))}>
            <ArtistName artist={me.artists.mostSeen} />
          </Highlight>
        )}
        {me.venues.topVenue && (
          <Highlight icon={MapPin} art={{ src: me.venues.topVenue.imageUrl }} label="Top venue"
            note={join(plural(me.venues.topVenue.count, 'visit'), tieNote(venueTies))}>
            <VenueName venue={me.venues.topVenue} />
          </Highlight>
        )}
        {me.busiestMonth && (
          <Highlight icon={Flame} label="Busiest month" note={join(show(me.busiestMonth.count), tieNote(monthTies))}>
            {me.busiestMonth.month}
          </Highlight>
        )}
        {me.mostCommonDay && (
          <Highlight icon={Moon} label="Favorite night"
            note={join(show(me.mostCommonDay.count), me.mostCommonDay.tiedWith > 0 ? `Tied with ${plural(me.mostCommonDay.tiedWith, 'other night')}` : '')}>
            {me.mostCommonDay.day}
          </Highlight>
        )}
        <Highlight icon={User} label="Solo shows" note="You were the only member going">{me.solos}</Highlight>
        <Highlight icon={Repeat} label="Back-to-back nights"
          note={me.backToBack.runs.length > 0 ? me.backToBack.runs.slice(0, 2).map((run) => run.map(calendarDay).join(', ')).join(' · ') : 'Shows on consecutive days'}>
          {me.backToBack.count}
        </Highlight>
        {me.longestGap && (
          <Highlight icon={Hourglass} label="Longest break" note={`${day(me.longestGap.from.dateTime)} to ${day(me.longestGap.to.dateTime)}`}>
            {plural(me.longestGap.days, 'day')}
          </Highlight>
        )}
      </HighlightGrid>
    </section>
  )
}

// ---- Owner-only panels -------------------------------------------------------------------------------------------

function InlineError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="recap-inline-error" role="alert">
      <span>Your {what} could not be loaded.</span>
      <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw aria-hidden="true" />Try again</Button>
    </div>
  )
}

/** The member's own spending for the year, from the owner-only costs summary, concealed until revealed. */
export function SpendingPanel({ year, load, onRetry }: { year: number; load: Load<CostsSummary>; onRetry: () => void }) {
  const ready = load.state === 'ready' && load.data.total_shows_with_costs > 0
  return (
    <section className="recap-panel" aria-labelledby="recap-spending">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-spending" className="recap-panel-title">Your spending</h3>
          <p className="recap-panel-sub">Only you can see this. Never part of the community, your story or the copied summary.</p>
        </div>
        {ready && <PrivacyToggle subject="spending" />}
      </div>
      {load.state === 'loading' ? <Skeleton className="h-28 rounded-control" /> : load.state === 'error' ? (
        <InlineError what="spending" onRetry={onRetry} />
      ) : load.data.total_shows_with_costs === 0 ? (
        <p className="recap-empty">No expenses recorded on {year} shows. <Link href="/my-profile" className="recap-link">Add them in My Shows</Link></p>
      ) : (
        <SpendingFacts summary={load.data} year={year} />
      )}
    </section>
  )
}

function Money({ icon: Icon, label, value, note, size = 'md' }: {
  icon: LucideIcon
  label: string
  value: ReactNode
  note?: ReactNode
  size?: 'lg' | 'md' | 'text'
}) {
  return (
    <div className="recap-money">
      <dt className="recap-money-label"><Icon aria-hidden="true" />{label}</dt>
      <dd className="recap-money-value"><PrivateValue size={size}>{value}</PrivateValue></dd>
      {note && <dd className="recap-money-note">{note}</dd>}
    </div>
  )
}

function SpendingFacts({ summary, year }: { summary: CostsSummary; year: number }) {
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
        </div>
        <div className="recap-spend-group">
          <p className="recap-spend-group-title">Everything recorded</p>
          <Money icon={Wallet} label={`Recorded for ${year} shows`} size="lg" value={dollars(summary.total_spend)}
            note={`${plural(summary.total_shows_with_costs, 'show')} with expenses, including upcoming or missed ones`} />
          {merch && <Money icon={ShoppingBag} label="Merch at shows" value={dollars(merch.total)} />}
          {summary.most_expensive_show && (
            <Money icon={Flame} label="Priciest show" size="text"
              value={`${summary.most_expensive_show.title} · ${dollars(summary.most_expensive_show.total)}`} />
          )}
        </div>
      </dl>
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
        <Link href="/my-profile/badges" className="recap-link recap-panel-link">All badges</Link>
      </div>
      {load.state === 'loading' ? <Skeleton className="h-24 rounded-control" /> : load.state === 'error' ? (
        <InlineError what="badges" onRetry={onRetry} />
      ) : load.data.length === 0 ? (
        <p className="recap-empty">No badges earned for {year}.</p>
      ) : (
        <>
          <ul className="recap-badge-grid" aria-label={`Badges earned in ${year}`}>
            {list.map((badge) => {
              const Icon = badge.secret ? Sparkles : CATEGORY_ICONS[badge.category ?? ''] ?? Award
              return (
                <li key={badge.key} className="recap-badge" title={badge.description}>
                  <BadgeMedal state="unlocked" compact secret={badge.secret} imageUrl={badge.imageUrl} proxy={badge.secret}
                    fallback={<Icon className="size-6" />} />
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
          description="A show counts once it has started and you are Going. Mark past shows you went to as Going to see them here." />
      ) : (
        <>
          <PersonalHighlights data={data} />
          <RecapMonthChart id="recap-months" counts={me.monthlyCounts} year={year} monthsCovered={data.monthsCovered} />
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

export function ArtistNote({ stats }: { stats: RecapData['personal']['artists'] }) {
  return (
    <>
      {plural(stats.unique.confirmed, 'artist')} with an artist page
      {stats.unique.unresolvedNames > 0 && ` · ${plural(stats.unique.unresolvedNames, 'billed name')} not yet linked, listed separately and never merged`}
      {' · '}equal counts share a rank (=)
    </>
  )
}

export function VenueNote({ stats }: { stats: RecapData['personal']['venues'] }) {
  return (
    <>
      {plural(stats.unique.confirmed, 'venue')} with a venue page
      {stats.unique.unresolvedNames > 0 && ` · ${plural(stats.unique.unresolvedNames, 'venue name')} not yet linked`}
      {stats.showsWithoutVenue > 0 && ` · ${plural(stats.showsWithoutVenue, 'show')} without a venue page`}
    </>
  )
}
