'use client'

// Artist and venue lists (Phase 8 refinement). One list style for both: artwork or a fallback tile, the linked name
// and its count with a proportional bar. Community lists (`ranked`) also carry the competition rank, which equal counts
// share and say so; a member's own lists show counts only (MAINT-09.3c). Lists start with the same number of rows and
// grow in steps, so the complete list is reachable without one very long page.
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

function RankingList({ rows, ranked, label, unit, round, fallback, empty }: {
  rows: Row[]
  ranked: boolean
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
  const List = ranked ? 'ol' : 'ul'
  return (
    <>
      <List className="recap-rank-list" aria-label={label} data-unranked={ranked ? undefined : ''}>
        {rows.slice(0, shown).map((row) => {
          const tied = tiedRanks.has(row.rank)
          return (
            <li key={row.key} className="recap-rank-row" data-top={row.rank === 1 ? '' : undefined}>
              {ranked && (
                <span className="recap-rank-pos">
                  <span aria-hidden="true">{tied ? `=${row.rank}` : row.rank}</span>
                  <span className="sr-only">{tied ? `Tied ${row.rank}` : `Rank ${row.rank}`}</span>
                </span>
              )}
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
      </List>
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

const VIEWS: Array<{ value: 'all' | LineupPosition; label: string; none: string }> = [
  { value: 'all', label: 'All', none: 'No artists' },
  ...LINEUP_POSITIONS.map((position) => ({
    value: position,
    label: position === 'Headliner' ? 'Headliners' : position,
    none: position === 'Headliner' ? 'No headliners' : position === 'Support' ? 'No support acts' : 'No local acts',
  })),
]
/** What an empty list says: about the year, or about the whole history. */
const emptyText = (none: string, allTime: boolean) => `${none} ${allTime ? 'recorded yet' : 'this year'}`

/** Artists with the All, Headliners, Support and Local views. */
export function ArtistRanking({ id, heading, ranking, unit, note, ranked = false, allTime = false }: {
  id: string
  ranked?: boolean
  allTime?: boolean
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
        ranked={ranked}
        label={`${heading}, ${current.label}`}
        rows={list.map((artist) => ({
          key: artist.key, rank: artist.rank, count: artist.count, art: artist.imageUrl, name: <ArtistName artist={artist} />,
        }))}
        unit={unit}
        round
        fallback={<Music />}
        empty={emptyText(current.none, allTime)}
      />
      {note && <p className="recap-footnote">{note}</p>}
    </section>
  )
}

export function VenueRanking({ id, heading, ranking, unit, note, ranked = false, allTime = false }: {
  id: string
  ranked?: boolean
  allTime?: boolean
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
        ranked={ranked}
        label={heading}
        rows={ranking.map((venue) => ({
          key: venue.key, rank: venue.rank, count: venue.count, art: venue.imageUrl, name: <VenueName venue={venue} />, sub: venue.city,
        }))}
        unit={unit}
        round={false}
        fallback={<MapPin />}
        empty={emptyText('No venues', allTime)}
      />
      {note && <p className="recap-footnote">{note}</p>}
    </section>
  )
}
