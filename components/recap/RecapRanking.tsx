'use client'

// Artist and venue rankings (Phase 8 refinement). One list style for both: the competition rank (equal counts share a
// rank and say so), artwork or a fallback tile, the linked name and its count with a proportional bar. Lists start
// with the same number of rows and grow in steps, so the complete ranking is reachable without one very long page.
import { useState, type ReactNode } from 'react'
import { MapPin, Music } from 'lucide-react'
import { rankArtists, type ArtistStat, type VenueStat } from '@/lib/recap-stats'
import { LINEUP_POSITIONS, type LineupPosition } from '@/lib/entities'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ArtistName, plural, Thumb, VenueName } from './RecapParts'

/** Rows shown before Show more, the same for every paired artist and venue panel. */
export const RANKING_INITIAL = 6
/** Rows added by each Show more. */
export const RANKING_STEP = 20

interface Row {
  key: string
  rank: number
  count: number
  art: string | null
  name: ReactNode
  sub?: ReactNode
}

function RankingList({ rows, label, unit, round, fallback, empty }: {
  rows: Row[]
  label: string
  unit: (count: number) => string
  round: boolean
  fallback: ReactNode
  empty: string
}) {
  const [shown, setShown] = useState(RANKING_INITIAL)
  if (rows.length === 0) return <p className="recap-empty">{empty}</p>
  const max = Math.max(1, rows[0].count)
  const tiedRanks = new Set(rows.filter((row, i) => rows.findIndex((other) => other.rank === row.rank) !== i).map((row) => row.rank))
  const remaining = rows.length - shown
  return (
    <>
      <ol className="recap-rank-list" aria-label={label}>
        {rows.slice(0, shown).map((row) => {
          const tied = tiedRanks.has(row.rank)
          return (
            <li key={row.key} className="recap-rank-row" data-top={row.rank === 1 ? '' : undefined}>
              <span className="recap-rank-pos">
                <span aria-hidden="true">{tied ? `=${row.rank}` : row.rank}</span>
                <span className="sr-only">{tied ? `Tied ${row.rank}` : `Rank ${row.rank}`}</span>
              </span>
              <span className={`recap-rank-art${round ? ' recap-rank-art-round' : ''}`} aria-hidden="true">
                <Thumb key={row.art} src={row.art} size={48} fallback={fallback} />
              </span>
              <span className="recap-rank-main">
                <span className="recap-rank-name">{row.name}</span>
                {row.sub && <span className="recap-rank-sub">{row.sub}</span>}
                <span className="recap-rank-bar" aria-hidden="true"><span style={{ width: `${(row.count / max) * 100}%` }} /></span>
              </span>
              <span className="recap-rank-count">{unit(row.count)}</span>
            </li>
          )
        })}
      </ol>
      {rows.length > RANKING_INITIAL && (
        <div className="recap-more">
          {remaining > 0 && (
            <Button variant="outline" size="sm" onClick={() => setShown(shown + RANKING_STEP)}>
              {remaining > RANKING_STEP ? `Show ${RANKING_STEP} more` : `Show all ${rows.length}`}
            </Button>
          )}
          {shown > RANKING_INITIAL && (
            <Button variant="ghost" size="sm" onClick={() => setShown(RANKING_INITIAL)}>Show fewer</Button>
          )}
          <span className="recap-more-count">{Math.min(shown, rows.length)} of {rows.length}</span>
        </div>
      )}
    </>
  )
}

const VIEWS: Array<{ value: 'all' | LineupPosition; label: string; empty: string }> = [
  { value: 'all', label: 'All', empty: 'No artists this year' },
  ...LINEUP_POSITIONS.map((position) => ({
    value: position,
    label: position === 'Headliner' ? 'Headliners' : position,
    empty: position === 'Headliner' ? 'No headliners this year' : position === 'Support' ? 'No support acts this year' : 'No local acts this year',
  })),
]

/** Ranked artists with the All, Headliners, Support and Local views. */
export function ArtistRanking({ id, heading, ranking, unit, note }: {
  id: string
  heading: string
  ranking: readonly ArtistStat[]
  unit: (count: number) => string
  note?: ReactNode
}) {
  const [view, setView] = useState<'all' | LineupPosition>('all')
  const current = VIEWS.find((entry) => entry.value === view)!
  const list = view === 'all' ? ranking : rankArtists(ranking, view)
  return (
    <section className="recap-panel" aria-labelledby={id}>
      <div className="recap-panel-head">
        <h3 id={id} className="recap-panel-title">{heading}</h3>
        <span className="recap-panel-count">{plural(list.length, 'artist')}</span>
      </div>
      <Tabs value={view} onValueChange={(value) => setView(value as typeof view)} className="w-full">
        <TabsList className="grid w-full grid-cols-4" aria-label={`${heading} by billing`}>
          {VIEWS.map((entry) => <TabsTrigger key={entry.value} value={entry.value}>{entry.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {/* Re-keyed per view, so a new view starts collapsed again. */}
      <RankingList
        key={view}
        label={`${heading}, ${current.label}`}
        rows={list.map((artist) => ({
          key: artist.key, rank: artist.rank, count: artist.count, art: artist.imageUrl, name: <ArtistName artist={artist} />,
        }))}
        unit={unit}
        round
        fallback={<Music />}
        empty={current.empty}
      />
      {note && <p className="recap-footnote">{note}</p>}
    </section>
  )
}

export function VenueRanking({ id, heading, ranking, unit, note }: {
  id: string
  heading: string
  ranking: readonly VenueStat[]
  unit: (count: number) => string
  note?: ReactNode
}) {
  return (
    <section className="recap-panel" aria-labelledby={id}>
      <div className="recap-panel-head">
        <h3 id={id} className="recap-panel-title">{heading}</h3>
        <span className="recap-panel-count">{plural(ranking.length, 'venue')}</span>
      </div>
      <RankingList
        label={heading}
        rows={ranking.map((venue) => ({
          key: venue.key, rank: venue.rank, count: venue.count, art: venue.imageUrl, name: <VenueName venue={venue} />, sub: venue.city,
        }))}
        unit={unit}
        round={false}
        fallback={<MapPin />}
        empty="No venues this year"
      />
      {note && <p className="recap-footnote">{note}</p>}
    </section>
  )
}
