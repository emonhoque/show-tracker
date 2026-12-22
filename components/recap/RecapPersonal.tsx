'use client'

// The Personal tab of Recap for one year: the annual hero, the highlights and the poster months they light up, and the
// artist and venue rankings, then the year's medals and the member's private records (passed in by the page). Every
// figure comes from RecapData (lib/recap-stats.ts). All time (RecapAllTime.tsx) shares every part but the hero.
import { useMemo, useState, type ReactNode } from 'react'
import { CalendarRange, Download, Music, Play, Users } from 'lucide-react'
import { formatInTimeZone } from 'date-fns-tz'
import { describeDelta } from '@/lib/recap-comparison'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import type { ArtistStat, RecapData, RecapPeriod } from '@/lib/recap-stats'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { ordinal } from '@/components/recap/stories'
import { Button } from '@/components/ui/button'
import { recapFacts, type FactKey } from './highlights'
import { RecapHighlights } from './RecapHighlights'
import { RecapMoreActions } from './RecapMoreActions'
import { RecapMonthPosters } from './RecapPosterChart'
import { ArtistRanking, VenueRanking } from './RecapRanking'
import { artistLabel, plural, Thumb } from './RecapParts'

// ---- Hero ----------------------------------------------------------------------------------------------------------

export function RecapHero({ data, onPlay, onCopy, onDownload, onCommunity, onPickPeriod, onShows }: {
  data: RecapData
  onPlay: () => void
  onCopy: () => void
  onDownload: () => void
  onCommunity: () => void
  onPickPeriod: (period: RecapPeriod) => void
  onShows: () => void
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
            {data.community.showsHeld > 0
              ? `No shows for you in ${year}${complete ? '' : ' yet'}. The group went to ${data.community.showsHeld}, and their year is in Community.`
              : `No shows in ${year}${complete ? '' : ' yet'}, for you or the group. A show counts once it has started and you went.`}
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
        {empty ? <EmptyYearActions data={data} onCommunity={onCommunity} onPickPeriod={onPickPeriod} onShows={onShows} /> : (
          <div className="recap-actions">
            <Button onClick={onPlay}><Play aria-hidden="true" />Play your story</Button>
            <Button variant="outline" onClick={onDownload}><Download aria-hidden="true" />Download<span className="max-sm:sr-only"> artwork</span></Button>
            <RecapMoreActions onCopy={onCopy} />
          </div>
        )}
      </div>
      <HeroArt artists={art} ranking={me.artists.ranking} />
    </section>
  )
}

/** A year without the member: the group's year when there is one, and a period that has shows of theirs. */
function EmptyYearActions({ data, onCommunity, onPickPeriod, onShows }: {
  data: RecapData
  onCommunity: () => void
  onPickPeriod: (period: RecapPeriod) => void
  onShows: () => void
}) {
  // The comparison knows whether the year before had any; otherwise All time holds whatever there is.
  const earlier = data.comparison && data.comparison.shows > 0 ? data.comparison.year : null
  return (
    <div className="recap-actions">
      {data.community.showsHeld > 0
        ? <Button onClick={onCommunity}><Users aria-hidden="true" />See the group’s year</Button>
        : <Button onClick={onShows}>Go to Shows</Button>}
      <Button variant="outline" onClick={() => onPickPeriod(earlier ?? 'all')}><CalendarRange aria-hidden="true" />Open {earlier ?? 'All time'}</Button>
    </div>
  )
}

/** The artists in the hero's mosaic: those with a picture, or, when nobody has one, the first few with generated artwork. */
export function heroArtists(ranking: readonly ArtistStat[]): ArtistStat[] {
  const pictured = ranking.filter((artist) => artist.imageUrl)
  return (pictured.length ? pictured : ranking).slice(0, 5)
}

export function HeroArt({ artists, ranking }: { artists: readonly ArtistStat[]; ranking: readonly ArtistStat[] }) {
  const lead = artists[0]
  if (!lead) return null
  const tied = ranking.filter((artist) => artist.rank === 1).length > 1
  return (
    <div className="recap-hero-art" aria-hidden="true">
      {artists.map((artist, index) => (
        <span key={artist.key} className="recap-hero-tile" data-lead={index === 0 ? '' : undefined}>
          {artist.imageUrl
            ? <Thumb key={artist.imageUrl} src={artist.imageUrl} size={index === 0 ? 320 : 160} eager={index === 0} fallback={<span className="recap-hero-art-missing"><Music /></span>} />
            : <GeneratedShowArt decorative id={artist.key} title={artist.name} />}
        </span>
      ))}
      {/* The caption names a most seen artist, so it appears only when the leading picture is theirs, and never when everyone was seen once. */}
      {lead.rank === 1 && lead.count > 1 && (
        <span className="recap-hero-caption">
          <span>{tied ? 'Tied, most seen' : 'Most seen'}</span>
          {artistLabel(lead)}
        </span>
      )}
    </div>
  )
}

// ---- The tab ---------------------------------------------------------------------------------------------------------

/** The highlights of a period and the choice that lights up the poster chart. */
export function useHighlights(data: Parameters<typeof recapFacts>[0]) {
  const facts = useMemo(() => recapFacts(data), [data])
  const [chosen, setChosen] = useState<FactKey | null>(null)
  return { facts, chosen, setChosen, lit: facts.find((fact) => fact.key === chosen)?.shows ?? null }
}

/** Remount per year (`key`), so a chosen month or highlight never carries over to another year. */
export function PersonalTab({ data, hero, records, badges }: {
  data: RecapData
  hero: ReactNode
  records: ReactNode
  badges: ReactNode
}) {
  const me = data.personal
  const { facts, chosen, setChosen, lit } = useHighlights(data)
  return (
    <div className="recap-tab">
      {hero}
      {me.totalShows > 0 && (
        <>
          <RecapHighlights data={data} facts={facts} chosen={chosen} onChoose={setChosen} />
          <RecapMonthPosters data={data} lit={lit} />
          <div className="recap-pair">
            <ArtistRanking id="recap-artists" heading="Your artists" ranking={me.artists.ranking} unit="shows" />
            <VenueRanking id="recap-venues" heading="Your venues" ranking={me.venues.ranking} shows={me.shows} />
          </div>
        </>
      )}
      {badges}
      {records}
    </div>
  )
}
