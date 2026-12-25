'use client'

// Artist and venue rankings, complete and by count: everyone seen equally often stands under one figure, so a tie looks
// like a tie, and those seen once are one list of names. One layout for the member's own lists and the community's.
import { useMemo, useState, type ReactNode } from 'react'
import { Music } from 'lucide-react'
import { rankArtists, type ArtistStat, type AttendedShow, type VenueStat } from '@/lib/recap-stats'
import { groupRanking, hiddenCounts } from '@/lib/recap-ranking'
import { LINEUP_POSITIONS, type LineupPosition } from '@/lib/entities'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ArtistName, listNames, plural, Thumb, VenueName } from './RecapParts'
import { RecapPoster } from './RecapPoster'

/** Names seen once that are listed before Show all; a list a little longer is simply complete. */
const ONCE_SHOWN = 60
const ONCE_SLACK = 12
/** Posters beside a venue, newest first; a phone shows the first five (recap.css). */
const VENUE_POSTERS = 7

interface Entry { key: string; count: number }

function RankGroups<T extends Entry>({ id, ranking, label, unit, seen, name, row }: {
  id: string
  ranking: readonly T[]
  label: string
  /** The figure's unit in the plural: every group is seen at least twice. */
  unit: string
  seen: 'seen' | 'visited'
  name: (entry: T) => ReactNode
  row: (entry: T, leading: boolean) => ReactNode
}) {
  const [all, setAll] = useState(false)
  const [allOnce, setAllOnce] = useState(false)
  const { groups, hidden, once } = groupRanking(ranking, all)
  const cutOnce = !allOnce && once.length > ONCE_SHOWN + ONCE_SLACK
  return (
    <>
      {groups.length > 0 && (
        <ol id={`${id}-groups`} className="recap-groups" data-hundreds={groups[0].count > 99 ? '' : undefined} aria-label={label}>
          {groups.map((group, index) => (
            <li key={group.count} className="recap-group" data-top={index === 0 ? '' : undefined}>
              <p className="recap-group-count">
                <b>{group.count}</b> <span>{unit}{group.size > 1 ? ' each' : ''}</span>
                {group.entries.length < group.size && <span className="recap-group-size"> {group.size} in all</span>}
              </p>
              <ul>{group.entries.map((entry) => <li key={entry.key} className="recap-group-row">{row(entry, index === 0)}</li>)}</ul>
            </li>
          ))}
        </ol>
      )}
      {hidden && (
        <Button variant="outline" size="sm" className="recap-more-button" aria-expanded={all} aria-controls={`${id}-groups`} onClick={() => setAll((value) => !value)}>
          {all ? 'Show fewer' : `Show ${hidden.entries} more ${seen} ${hiddenCounts(hidden)}`}
        </Button>
      )}
      {once.length > 0 && (
        <div className="recap-once">
          <p id={`${id}-once`}><b>{groups.length > 0 ? 'Once' : 'Once each'}</b> <span>{once.length}</span></p>
          <ul aria-labelledby={`${id}-once`}>{(cutOnce ? once.slice(0, ONCE_SHOWN) : once).map((entry) => <li key={entry.key}>{name(entry)}</li>)}</ul>
          {once.length > ONCE_SHOWN + ONCE_SLACK && (
            <Button variant="outline" size="sm" className="recap-more-button" aria-expanded={!cutOnce} onClick={() => setAllOnce((value) => !value)}>
              {cutOnce ? `Show all ${once.length}` : 'Show fewer'}
            </Button>
          )}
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

/** "7 headlining and 1 support", from the billing recorded for each show. */
const billing = ({ positions }: ArtistStat) => listNames([
  positions.Headliner > 0 && `${positions.Headliner} headlining`, positions.Support > 0 && `${positions.Support} support`, positions.Local > 0 && `${positions.Local} local`,
].filter((part): part is string => !!part))

/** Artists with the All, Headliners, Support and Local views. */
export function ArtistRanking({ id, heading, ranking, unit, allTime = false }: {
  id: string
  heading: string
  ranking: readonly ArtistStat[]
  unit: 'shows' | 'times'
  allTime?: boolean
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
          {/* The views filter one list; there is no panel for each to name. */}
          {VIEWS.map((entry) => <TabsTrigger key={entry.value} value={entry.value} aria-controls={undefined}>{entry.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {list.length === 0 ? <p className="recap-empty">{emptyText(current.none, allTime)}</p> : (
        // Re-keyed per view, so a new view starts collapsed again.
        <RankGroups key={view} id={id} ranking={list} label={`${heading}, ${current.label}`} unit={unit} seen="seen"
          name={(artist) => <ArtistName artist={artist} />}
          row={(artist, leading) => (
            <>
              <span className="recap-group-face" aria-hidden="true"><Thumb key={artist.imageUrl} src={artist.imageUrl} size={leading ? 64 : 48} fallback={<Music />} /></span>
              <span className="recap-group-text">
                <span className="recap-group-name"><ArtistName artist={artist} /></span>
                {view === 'all' && billing(artist) && <span className="recap-quiet">{billing(artist)}</span>}
              </span>
            </>
          )} />
      )}
    </section>
  )
}

export function VenueRanking({ id, heading, ranking, shows, allTime = false }: {
  id: string
  heading: string
  ranking: readonly VenueStat[]
  /** The member's own shows: their posters stand beside each venue. Absent in the community view. */
  shows?: readonly AttendedShow[]
  allTime?: boolean
}) {
  // Gathered once: with the whole history on the page, a search through it for every venue is most of the panel's work.
  const showsAt = useMemo(() => {
    const venues = new Map<string | null, AttendedShow[]>()
    for (const show of shows ?? []) venues.set(show.venueKey, [...(venues.get(show.venueKey) ?? []).slice(-(VENUE_POSTERS - 1)), show])
    return venues
  }, [shows])
  return (
    <section className="recap-panel" aria-labelledby={id}>
      <div className="recap-panel-head">
        <h3 id={id} className="recap-panel-title">{heading}</h3>
        <span className="recap-panel-count">{plural(ranking.length, 'venue')}</span>
      </div>
      {ranking.length === 0 ? <p className="recap-empty">{emptyText('No venues', allTime)}</p> : (
        <RankGroups id={id} ranking={ranking} label={heading} unit="visits" seen="visited"
          name={(venue) => <VenueName venue={venue} />}
          row={(venue) => (
            <>
              <span className="recap-group-text">
                <span className="recap-group-name"><VenueName venue={venue} /></span>
                {venue.city && <span className="recap-quiet">{venue.city}</span>}
              </span>
              {shows && (
                <span className="recap-group-posters" aria-hidden="true">
                  {[...(showsAt.get(venue.key) ?? [])].reverse()
                    .map((show) => <span key={show.id}><RecapPoster show={show} size={28} /></span>)}
                </span>
              )}
            </>
          )} />
      )}
    </section>
  )
}
