'use client'

// Highlights of a year and of All time, one layout for both: who and where the member kept going back to, the first and
// the latest show, then the smaller facts. Choosing a fact lights up its shows in the poster chart below.
import type { ReactNode } from 'react'
import { Mic, Music } from 'lucide-react'
import { isLifetime, type AnyRecap, type ArtistStat, type AttendedShow, type VenueStat } from '@/lib/recap-stats'
import { leaders, numberWord, recapAbsences, type Fact, type FactKey } from './highlights'
import { ArtistName, day, NameList, plural, SectionHead, ShowLink, Thumb, VenueName } from './RecapParts'
import { RecapPoster } from './RecapPoster'

const FACES = 3
const FACES_ONCE = 4
const VENUE_POSTERS = 3

function Lead({ label, art, value, note }: { label: string; art: ReactNode; value: ReactNode; note: ReactNode }) {
  return (
    <div className="recap-lead">
      {art}
      <div className="recap-lead-body">
        <p className="recap-label">{label}</p>
        <p className="recap-lead-value">{value}</p>
        <p className="recap-quiet">{note}</p>
      </div>
    </div>
  )
}

/** Up to four artists side by side, those with a picture first. */
function Faces({ artists, limit }: { artists: readonly ArtistStat[]; limit: number }) {
  const shown = [...artists].sort((a, b) => Number(!a.imageUrl) - Number(!b.imageUrl)).slice(0, limit)
  if (!shown.some((artist) => artist.imageUrl)) return <span className="recap-faces" data-count={1} aria-hidden="true"><span><Mic /></span></span>
  return (
    <span className="recap-faces" data-count={shown.length} aria-hidden="true">
      {shown.map((artist) => <span key={artist.key}><Thumb key={artist.imageUrl} src={artist.imageUrl} size={96} fallback={<Music />} /></span>)}
    </span>
  )
}

function ArtistLead({ ranking }: { ranking: readonly ArtistStat[] }) {
  const lead = leaders(ranking)
  if (!lead) return null
  const { top, count, once } = lead
  const alone = top.length === 1
  return (
    <Lead
      label={once ? (alone ? 'Artist' : 'Artists') : alone ? 'Most seen artist' : `Most seen, ${numberWord(top.length)} tied`}
      art={<Faces artists={top} limit={once ? FACES_ONCE : FACES} />}
      value={once && !alone ? `${top.length} artists, once each` : <NameList names={top.map((artist) => <ArtistName key={artist.key} artist={artist} />)} />}
      note={once && !alone ? 'Nobody twice, so nobody leads' : `${plural(count, 'show')}${alone ? '' : ' each'}`}
    />
  )
}

function VenueLead({ ranking, shows }: { ranking: readonly VenueStat[]; shows: readonly AttendedShow[] }) {
  const lead = leaders(ranking)
  if (!lead) return null
  const { top, count, once } = lead
  const alone = top.length === 1
  const keys = new Set(top.map((venue) => venue.key))
  const names = <NameList names={top.map((venue) => <VenueName key={venue.key} venue={venue} />)} />
  return (
    <Lead
      label={once ? (alone ? 'Venue' : 'Venues') : alone ? 'Top venue' : `Top venue, ${numberWord(top.length)} tied`}
      art={
        <span className="recap-strip" aria-hidden="true">
          {shows.filter((show) => show.venueKey && keys.has(show.venueKey)).slice(-VENUE_POSTERS)
            .map((show) => <span key={show.id}><RecapPoster show={show} sizes="(max-width: 719px) 48px, 66px" /></span>)}
        </span>
      }
      value={once && !alone ? `${top.length} venues, once each` : names}
      note={once && !alone ? names : `${plural(count, 'visit')}${alone ? '' : ' each'}`}
    />
  )
}

function Moment({ label, show, withYear }: { label: string; show: AttendedShow; withYear: boolean }) {
  return (
    <div className="recap-moment">
      <span className="recap-thumb" aria-hidden="true"><RecapPoster show={show} sizes="48px" /></span>
      <div>
        <p className="recap-label">{label}</p>
        <p className="recap-moment-value"><ShowLink show={show} /></p>
        <p className="recap-quiet">{day(show.dateTime, withYear)}</p>
      </div>
    </div>
  )
}

export function RecapHighlights({ data, facts, chosen, onChoose }: {
  data: AnyRecap
  facts: readonly Fact[]
  chosen: FactKey | null
  /** Absent when no poster chart follows: the facts are then plain text. */
  onChoose?: (key: FactKey | null) => void
}) {
  const me = data.personal
  const lifetime = isLifetime(data)
  const first = me.shows[0]
  const latest = me.shows.at(-1)
  const absences = recapAbsences(data)
  const lit = facts.find((fact) => fact.key === chosen)
  return (
    <section className="recap-block" aria-labelledby="recap-highlights">
      <SectionHead id="recap-highlights" title="Highlights" />
      <div className="recap-leads">
        <ArtistLead ranking={me.artists.ranking} />
        <VenueLead ranking={me.venues.ranking} shows={me.shows} />
      </div>
      <div className="recap-moments">
        {first && <Moment label={lifetime ? 'First recorded show' : 'First show'} show={first} withYear={lifetime} />}
        {latest && latest.id !== first?.id && <Moment label="Latest show" show={latest} withYear={lifetime} />}
      </div>
      {facts.length > 0 && (
        <ul className="recap-facts" aria-label="More highlights">
          {facts.map((fact) => {
            const text = (
              <>
                <span className="recap-label">{fact.label}</span>
                <span className="recap-fact-value">{fact.value}</span>
                <span className="recap-quiet">{fact.note}</span>
              </>
            )
            return (
              <li key={fact.key}>
                {onChoose
                  ? <button type="button" className="recap-fact" aria-pressed={fact.key === chosen} onClick={() => onChoose(fact.key === chosen ? null : fact.key)}>{text}</button>
                  : <div className="recap-fact">{text}</div>}
              </li>
            )
          })}
        </ul>
      )}
      {((onChoose && facts.length > 0) || absences) && (
        <p className="recap-hint">{[onChoose && facts.length > 0 && 'Choose one of these to light up its shows below.', absences].filter(Boolean).join(' ')}</p>
      )}
      <p className="sr-only" role="status">{lit ? `${lit.label}: ${lit.shows.size} of ${plural(me.totalShows, 'show')} lit up below` : ''}</p>
    </section>
  )
}
