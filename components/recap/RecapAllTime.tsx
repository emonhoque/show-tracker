'use client'

// The Personal tab for All time (MAINT-14): the member's whole recorded journey, in the annual Recap's own parts. Only
// the hero and the milestone shows are its own. "Recorded" is deliberate: the figures cover the shows in Show Tracker,
// never every concert the member has been to.
import type { ReactNode } from 'react'
import { Download, History, Play } from 'lucide-react'
import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import type { LifetimeRecap } from '@/lib/recap-stats'
import { ordinal } from '@/components/recap/stories'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/state-panel'
import { HeroArt, heroArtists, useHighlights } from './RecapPersonal'
import { RecapHighlights } from './RecapHighlights'
import { RecapMoreActions } from './RecapMoreActions'
import { RecapPoster } from './RecapPoster'
import { RecapYearPosters } from './RecapPosterChart'
import { ArtistRanking, VenueRanking } from './RecapRanking'
import { day, plural, ShowLink } from './RecapParts'

const fullDay = (iso: string) => day(iso, true)

/** A year chart needs at least this many shows over at least two years to say anything. */
export const YEAR_CHART_SHOWS = 3

function Hero({ data, onPlay, onCopy, onDownload }: {
  data: LifetimeRecap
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
          <Button variant="outline" onClick={onDownload}><Download aria-hidden="true" />Download<span className="max-sm:sr-only"> artwork</span></Button>
          <RecapMoreActions onCopy={onCopy} />
        </div>
      </div>
      <HeroArt artists={art} ranking={me.artists.ranking} />
    </section>
  )
}

function Milestones({ data }: { data: LifetimeRecap }) {
  const { milestones, shows } = data.personal
  return (
    <section className="recap-panel" aria-labelledby="recap-milestones">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-milestones" className="recap-panel-title">Milestone shows</h3>
          <p className="recap-panel-sub">The same show counts as your Show Attendance badges, in the order you attended</p>
        </div>
      </div>
      <ol className="recap-milestones">
        {milestones.map((milestone) => (
          <li key={milestone.n}>
            <span className="recap-milestone-art" aria-hidden="true">
              <RecapPoster show={shows[milestone.n - 1]} sizes="(max-width: 479px) 56px, 180px" />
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

export function LifetimePersonalTab({ data, badges, records, onPlay, onCopy, onDownload, onPickYear, onShows }: {
  data: LifetimeRecap
  badges: ReactNode
  records: ReactNode
  onPlay: () => void
  onCopy: () => void
  onDownload: () => void
  onPickYear: (year: number) => void
  onShows: () => void
}) {
  const { personal: me } = data
  const { facts, chosen, setChosen, lit } = useHighlights(data)
  if (me.totalShows === 0) {
    return (
      <div className="recap-tab">
        <EmptyState icon={History} title="Your concert history starts with your first show"
          description="A show counts once it has started and you went. Choose “I went” on past shows to see them here."
          actionLabel="Go to Shows" onAction={onShows} />
        {badges}
        {records}
      </div>
    )
  }
  const charted = me.years.length > 1 && me.totalShows >= YEAR_CHART_SHOWS
  return (
    <div className="recap-tab">
      <Hero data={data} onPlay={onPlay} onCopy={onCopy} onDownload={onDownload} />
      <RecapHighlights data={data} facts={facts} chosen={chosen} onChoose={charted ? setChosen : undefined} />
      {charted && <RecapYearPosters data={data} lit={lit} onPickYear={onPickYear} />}
      {me.milestones.length > 1 && <Milestones data={data} />}
      <div className="recap-pair">
        <ArtistRanking id="recap-artists" allTime heading="Your artists" ranking={me.artists.ranking} unit="shows" />
        <VenueRanking id="recap-venues" allTime heading="Your venues" ranking={me.venues.ranking} shows={me.shows} />
      </div>
      {badges}
      {records}
    </div>
  )
}
