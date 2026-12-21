'use client'

// The Personal tab for All time (MAINT-14): the member's whole recorded journey. It shares the annual Recap's building
// blocks, rankings and spending panel; only what a lifetime period needs is here. "Recorded" is deliberate: the figures
// cover the shows in Show Tracker, never every concert the member has been to.
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  CalendarDays, Check, Copy, Download, Equal, Flame, History, Hourglass, MapPin, Mic, Moon, Play, Repeat, Sparkles, Ticket,
  TrendingUp, User,
} from 'lucide-react'
import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import type { LifetimeRecap } from '@/lib/recap-stats'
import { collectionTotals, profileEntries, type Award } from '@/lib/achievements/present'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { describeEqualMonthRun, ordinal } from '@/components/recap/stories'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/state-panel'
import { ArtistNote, BADGES_INITIAL, HeroArt, heroArtists, InlineError, VenueNote, type Load } from './RecapPersonal'
import { ArtistRanking, VenueRanking } from './RecapRanking'
import { RecapYearChart } from './RecapYearChart'
import {
  ArtistName, artistLabel, datedDay, day, Highlight, HighlightGrid, monthName, plural, SectionHead, ShowLink, Thumb,
  tieNote, VenueName,
} from './RecapParts'

const fullDay = (iso: string) => day(iso, true)
const join = (...parts: string[]) => parts.filter(Boolean).join(' · ')

/** A year chart needs at least this many shows over at least two years to say anything. */
export const YEAR_CHART_SHOWS = 3

function Hero({ data, copied, onPlay, onCopy, onDownload }: {
  data: LifetimeRecap
  copied: boolean
  onPlay: () => void
  onCopy: () => void
  onDownload: () => void
}) {
  const { personal: me } = data
  const art = heroArtists(me.artists.ranking)
  const first = me.years[0].year
  return (
    <section className="recap-hero" aria-labelledby="recap-hero-title" data-art={art.length > 0 ? art.length : undefined}>
      <div className="recap-hero-copy">
        <p className="recap-hero-eyebrow"><span className="recap-hero-status">So far</span>Your concert journey</p>
        <h2 id="recap-hero-title" className="recap-hero-title">
          <span className="recap-hero-number">{me.totalShows.toLocaleString('en-US')}</span>
          <span className="recap-hero-unit">{me.totalShows === 1 ? 'show' : 'shows'}</span>
        </h2>
        {me.sets && me.sets.festivalDays > 0 && <p className="recap-hero-including">Including {plural(me.sets.festivalDays, 'festival day')}</p>}
        <dl className="recap-hero-stats" data-stats={me.sets && me.sets.sets > 0 ? 5 : 4}>
          {me.sets && me.sets.sets > 0 && (
            <div>
              <dt>Sets</dt>
              <dd>{me.sets.sets}</dd>
            </div>
          )}
          <div><dt>Artists</dt><dd>{me.artists.unique.total}</dd></div>
          <div><dt>Venues</dt><dd>{me.venues.unique.total}</dd></div>
          <div>
            <dt>Years with shows</dt>
            <dd>{me.activeYears}</dd>
            <dd className="recap-hero-stat-note">{me.years.length > 1 ? `of ${me.years.length} since ${first}` : `since ${first}`}</dd>
          </div>
          <div>
            <dt>Community rank</dt>
            <dd>{me.rank ? ordinal(me.rank.position) : '—'}</dd>
            <dd className="recap-hero-stat-note">{me.rank ? `${me.rank.tiedWith > 0 ? 'tied, ' : ''}of ${plural(me.rank.total, 'attendee')}` : ''}</dd>
          </div>
        </dl>
        <p className="recap-hero-span">
          First recorded show {fullDay(me.firstShow!.dateTime)} · through {formatInTimeZone(new Date(), SHOW_TIME_ZONE, 'MMMM d, yyyy')}
        </p>
        <div className="recap-actions">
          <Button onClick={onPlay}><Play aria-hidden="true" />Play your story</Button>
          <Button variant="outline" onClick={onCopy}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy summary'}
          </Button>
          <Button variant="outline" onClick={onDownload}><Download aria-hidden="true" />Download artwork</Button>
        </div>
      </div>
      <HeroArt artists={art} mostSeen={me.artists.ranking[0]} />
    </section>
  )
}

function Highlights({ data }: { data: LifetimeRecap }) {
  const { personal: me, currentYear } = data
  const artistTies = me.artists.mostSeen ? me.artists.ranking.filter((a) => a.rank === 1 && a.key !== me.artists.mostSeen!.key).map(artistLabel) : []
  const venueTies = me.venues.topVenue ? me.venues.ranking.filter((v) => v.rank === 1 && v.key !== me.venues.topVenue!.key).map((v) => v.name) : []
  const lastRun = me.backToBack.runs.at(-1)
  const steady = me.equalMonthRun ? describeEqualMonthRun(me.equalMonthRun, true) : null
  return (
    <section className="recap-block" aria-labelledby="recap-highlights">
      <SectionHead id="recap-highlights" title="Highlights" />
      <HighlightGrid label="Your highlights">
        {me.firstShow && (
          <Highlight icon={Sparkles} label="First recorded show" note={fullDay(me.firstShow.dateTime)}><ShowLink show={me.firstShow} /></Highlight>
        )}
        {me.lastShow && me.lastShow.id !== me.firstShow?.id && (
          <Highlight icon={Ticket} label="Latest show" note={fullDay(me.lastShow.dateTime)}><ShowLink show={me.lastShow} /></Highlight>
        )}
        {me.artists.mostSeen && (
          <Highlight icon={Mic} art={{ src: me.artists.mostSeen.imageUrl, round: true }} label="Most seen artist"
            note={join(plural(me.artists.mostSeen.count, 'show'), tieNote(artistTies))}>
            <ArtistName artist={me.artists.mostSeen} />
          </Highlight>
        )}
        {me.venues.topVenue && (
          <Highlight icon={MapPin} art={{ src: me.venues.topVenue.imageUrl }} label="Most visited venue"
            note={join(plural(me.venues.topVenue.count, 'visit'), tieNote(venueTies))}>
            <VenueName venue={me.venues.topVenue} />
          </Highlight>
        )}
        {/* With one attended year there is nothing for it to be busier than. */}
        {me.activeYears > 1 && me.busiestYear && (
          <Highlight icon={TrendingUp} label="Busiest year"
            note={join(`${plural(me.busiestYear.count, 'show')}${me.busiestYear.year === currentYear ? ' so far' : ''}`, tieNote(me.busiestYear.ties.map(String)))}>
            {me.busiestYear.year}
          </Highlight>
        )}
        {me.busiestMonth && (
          <Highlight icon={Flame} label="Busiest month"
            note={join(plural(me.busiestMonth.count, 'show'), tieNote(me.busiestMonth.ties.map((month) => monthName(month, true))))}>
            {monthName(me.busiestMonth)}
          </Highlight>
        )}
        {me.mostCommonDay && (
          <Highlight icon={Moon} label="Favorite night"
            note={join(plural(me.mostCommonDay.count, 'show'), me.mostCommonDay.tiedWith > 0 ? `Tied with ${plural(me.mostCommonDay.tiedWith, 'other night')}` : '')}>
            {me.mostCommonDay.day}
          </Highlight>
        )}
        {me.streak && me.streak.months > 1 && (
          <Highlight icon={CalendarDays} label="Longest monthly streak"
            note={join(`${monthName(me.streak.from, true)} to ${monthName(me.streak.to, true)}`, me.streak.tiedWith ? `Tied with ${plural(me.streak.tiedWith, 'other run')}` : '')}>
            {plural(me.streak.months, 'month')}
          </Highlight>
        )}
        {steady && (
          <Highlight icon={Equal} label="Steady months" note={join(steady.range, steady.length, steady.others)}>
            {steady.figure}
          </Highlight>
        )}
        {me.longestGap && (
          <Highlight icon={Hourglass} label="Longest break" note={`${fullDay(me.longestGap.from.dateTime)} to ${fullDay(me.longestGap.to.dateTime)}`}>
            {plural(me.longestGap.days, 'day')}
          </Highlight>
        )}
        <Highlight icon={Repeat} label="Back-to-back nights"
          note={lastRun ? `Latest ${lastRun.slice(-2).map(datedDay).join(' and ')}` : 'Shows on consecutive days'}>
          {me.backToBack.count}
        </Highlight>
        <Highlight icon={User} label="Solo shows" note="You were the only member going">{me.solos}</Highlight>
      </HighlightGrid>
    </section>
  )
}

function Milestones({ data }: { data: LifetimeRecap }) {
  return (
    <section className="recap-panel" aria-labelledby="recap-milestones">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-milestones" className="recap-panel-title">Milestone shows</h3>
          <p className="recap-panel-sub">The same show counts as your Show Attendance badges, in the order you attended</p>
        </div>
      </div>
      <ol className="recap-milestones">
        {data.personal.milestones.map((milestone) => (
          <li key={milestone.n}>
            <span className="recap-milestone-art" aria-hidden="true">
              <Thumb key={milestone.poster} src={milestone.poster} size={160} fallback={<Ticket />} />
            </span>
            <span className="recap-milestone-n">{ordinal(milestone.n)}</span>
            <ShowLink show={milestone.show} />
            <span className="recap-milestone-note">{fullDay(milestone.show.dateTime)}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** The member's whole collection as their profile presents it: one entry per achievement, yearly ones with their years. */
function Collection({ load, onRetry }: { load: Load<Award[]>; onRetry: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const awards = load.state === 'ready' ? load.data : []
  const entries = profileEntries(awards)
  const totals = collectionTotals(awards)
  const shown = expanded ? entries : entries.slice(0, BADGES_INITIAL)
  const summary = totals.awards === 0 ? 'Your own awards, secret ones included'
    : `${totals.discovered} of ${totals.conceptTotal} achievements, ${totals.tiers} of ${totals.tierTotal} tiers${totals.secretsDiscovered ? `, ${plural(totals.secretsDiscovered, 'secret')}` : ''}. Yearly ones list their years.`
  return (
    <section className="recap-panel" aria-labelledby="recap-badges">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-badges" className="recap-panel-title">
            Achievement collection{totals.awards > 0 && <span className="recap-count-pill">{totals.awards}</span>}
          </h3>
          <p className="recap-panel-sub">{summary}</p>
        </div>
        <Link href="/profile/badges" className="recap-link recap-panel-link">All badges</Link>
      </div>
      {load.state === 'loading' ? <Skeleton className="h-24 rounded-control" /> : load.state === 'error' ? (
        <InlineError what="badges" onRetry={onRetry} />
      ) : entries.length === 0 ? (
        <p className="recap-empty">No badges earned yet.</p>
      ) : (
        <>
          <ul className="recap-badge-grid" aria-label="Your achievements">
            {shown.map((entry) => (
              <li key={entry.id} className="recap-badge" title={entry.description}>
                {entry.secret
                  ? <AchievementMedal secret="earned" secretArtwork={entry.secretArtwork} size={48} />
                  : <AchievementMedal artKey={entry.artworkKey} size={48} />}
                <span className="recap-badge-name">{entry.name}</span>
                {entry.secret && <span className="recap-unlinked">secret</span>}
                {entry.years.length > 0 && <span className="recap-badge-years">{entry.years.length > 2 ? `${entry.years.length} years` : entry.years.join(', ')}</span>}
                <span className="sr-only">: {entry.description}</span>
              </li>
            ))}
          </ul>
          {entries.length > BADGES_INITIAL && (
            <div className="recap-more">
              <Button variant="outline" size="sm" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
                {expanded ? 'Show fewer' : `Show all ${entries.length}`}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export function LifetimePersonalTab({ data, copied, awards, onRetryAwards, spending, onPlay, onCopy, onDownload, onPickYear, onShows }: {
  data: LifetimeRecap
  copied: boolean
  awards: Load<Award[]>
  onRetryAwards: () => void
  spending: ReactNode
  onPlay: () => void
  onCopy: () => void
  onDownload: () => void
  onPickYear: (year: number) => void
  onShows: () => void
}) {
  const { personal: me } = data
  const collection = <Collection load={awards} onRetry={onRetryAwards} />
  if (me.totalShows === 0) {
    return (
      <div className="recap-tab">
        <EmptyState icon={History} title="Your concert history starts with your first show"
          description="A show counts once it has started and you went. Choose “I went” on past shows to see them here."
          actionLabel="Go to Shows" onAction={onShows} />
        {collection}
        {spending}
      </div>
    )
  }
  return (
    <div className="recap-tab">
      <Hero data={data} copied={copied} onPlay={onPlay} onCopy={onCopy} onDownload={onDownload} />
      <Highlights data={data} />
      {me.years.length > 1 && me.totalShows >= YEAR_CHART_SHOWS && (
        <RecapYearChart id="recap-years-chart" years={me.years} currentYear={data.currentYear} onPickYear={onPickYear} />
      )}
      {me.milestones.length > 1 && <Milestones data={data} />}
      <div className="recap-pair">
        <ArtistRanking id="recap-artists" allTime heading="Your artists" ranking={me.artists.ranking}
          unit={(count) => plural(count, 'show')} note={<ArtistNote stats={me.artists} />} />
        <VenueRanking id="recap-venues" allTime heading="Your venues" ranking={me.venues.ranking}
          unit={(count) => plural(count, 'visit')} note={<VenueNote stats={me.venues} />} />
      </div>
      {collection}
      {spending}
    </div>
  )
}
