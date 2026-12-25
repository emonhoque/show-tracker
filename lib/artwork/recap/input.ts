// Recap artwork (MAINT-08.4, MAINT-14): the only data a layout receives. Everything is copied from the member's
// own Recap (lib/recap-stats.ts): no statistic is recalculated. Community figures, badges, spending, ids, show titles
// and artist photos are not part of the type, so no layout can draw them. The one community figure is the member's
// own place (FT-0313), present only when they asked for it, as three numbers and no one else's identity.
import { isLifetime, type AnyRecap, type PersonalFigures, type RecapPeriod, type YearCount } from '../../recap-stats'
import type { LineupPosition } from '../../entities'
import type { ArtworkFlyer } from './flyers'
import { SHOW_TIME_ZONE } from '../../show-calendar'
import { compareWithPopularity } from '../../popularity/order'

export interface ArtworkArtist { name: string; count: number }
/** An artist on the Festival Lineup, with the highest billing they had in the period. */
export interface BilledArtist extends ArtworkArtist { billing: LineupPosition }
export interface ArtworkVenue { name: string; count: number }
/** A headline figure, already worded. Layouts print it and never build their own. */
export interface ArtworkStat { value: string; label: string; note: string }

/** The exporting member's own competition rank among the period's attendees. */
export interface ArtworkRank { position: number; total: number; tied: boolean }

export interface RecapArtworkInput {
  year: RecapPeriod
  /** False for the year so far and for All time. */
  complete: boolean
  /** "December 6" for the year so far (Eastern); '' for a finished year. */
  through: string
  monthsCovered: number
  /** Null when the member leaves it out, or it cannot be shown. */
  name: string | null
  shows: number
  /** Shows, then artists, then venues; a figure of zero is left out. */
  totals: ArtworkStat[]
  monthly: number[]
  /** Every artist of the period in the Recap's own order (lib/attendance-order.ts). No rank: counts only. */
  lineup: ArtworkArtist[]
  /** The same artists as `lineup`, with equal attendance and billing ordered by popularity (WS-H). Used only by the Festival Lineup. */
  festivalBill: BilledArtist[]
  /** Every venue sharing first place, in the Recap's own order. */
  topVenues: ArtworkVenue[]
  /** The member's own community rank. Present only when the member includes it (FT-0313); off by default. */
  rank?: ArtworkRank
  /** Flyers of attended shows, oldest first, each address once. */
  flyers: ArtworkFlyer[]
  showsWithFlyer: number
  /** Lifetime fields (present only when `year === 'all'`). */
  from?: number
  to?: number
  years?: YearCount[]
}

export interface RecapArtworkOptions {
  displayName: string
  includeName: boolean
  /** FT-0313: print the member's own community rank. Off unless the member turns it on. */
  includeRank?: boolean
  now: Date
}

const tidy = (value: string) => value.replace(/\s+/g, ' ').trim()

/** A display name that holds an address is never printed, in whole or in part (a provider can prefill one). */
export const looksLikeEmail = (name: string) => /[^\s@]+@[^\s@]+\.[^\s@]+/.test(name)

/** What the artwork may call the member: the first word of the saved display name, which itself is not changed. */
export function firstName(displayName: string): string | null {
  const name = tidy(displayName)
  return name && !looksLikeEmail(name) ? name.split(' ')[0] : null
}

/** A rank worth printing: a place among at least two attendees. */
export function ownRank(me: PersonalFigures): ArtworkRank | null {
  return me.rank && me.rank.total >= 2 ? { position: me.rank.position, total: me.rank.total, tied: me.rank.tiedWith > 0 } : null
}

const count = (value: number, one: string, note = ''): ArtworkStat =>
  ({ value: value.toLocaleString('en-US'), label: value === 1 ? one : `${one}s`, note })

/** The member's unified artist totals, copied from Recap without recalculating statistics. */
function headline(me: PersonalFigures): ArtworkStat[] {
  const stats = [count(me.totalShows, 'show')]
  if (me.artists.unique.total > 0) stats.push(count(me.artists.unique.total, 'artist'))
  if (me.venues.unique.total > 0) stats.push(count(me.venues.unique.total, 'venue'))
  return stats
}

/** Null when there is nothing honest to draw: a Recap with no attended shows. */
export function recapArtworkInput(recap: AnyRecap, options: RecapArtworkOptions): RecapArtworkInput | null {
  const me = recap.personal
  if (me.totalShows <= 0) return null

  // A disambiguation is printed only where two entries would otherwise read as the same artist. Entries stay apart
  // either way: where an artist has no stored note, both are printed under the same name rather than merged.
  const key = (name: string) => tidy(name.normalize('NFC')).toLocaleUpperCase('en-US')
  const uses = new Map<string, number>()
  for (const artist of me.artists.ranking) uses.set(key(artist.name), (uses.get(key(artist.name)) ?? 0) + 1)

  // WS-H: attendance and billing stay as they are; popularity only separates artists those leave equal. Unknown stays last
  // and then the Recap's own order decides (Array.prototype.sort is stable).
  const ordered = me.artists.ranking.map((artist) => ({
    artist, facts: { count: artist.count, headlined: artist.positions.Headliner, supported: artist.positions.Support, popularity: artist.popularity },
  })).sort((a, b) => compareWithPopularity(a.facts, b.facts)).map((entry) => entry.artist)
  type Ranked = (typeof me.artists.ranking)[number]
  const named = (artist: Ranked) => ({
    name: tidy(artist.disambiguation && uses.get(key(artist.name))! > 1 ? `${artist.name} (${artist.disambiguation})` : artist.name),
    count: artist.count,
  })
  // One headlining night in the period makes a headliner. Without a recorded billing an artist is support.
  const highest = ({ positions }: Ranked): LineupPosition => (positions.Headliner ? 'Headliner' : positions.Local && !positions.Support ? 'Local' : 'Support')
  const lineup = me.artists.ranking.map(named).filter((artist) => artist.name)
  const festivalBill = ordered.map((artist) => ({ ...named(artist), billing: highest(artist) })).filter((artist) => artist.name)
  const topVenues = me.venues.ranking.filter((venue) => venue.count === me.venues.ranking[0].count)
    .map((venue) => ({ name: tidy(venue.name), count: venue.count }))
  const through = new Intl.DateTimeFormat('en-US', { timeZone: SHOW_TIME_ZONE, month: 'long', day: 'numeric' }).format(options.now)
  const name = options.includeName ? firstName(options.displayName) : null
  const placed = options.includeRank ? ownRank(me) : null
  const rank = placed ? { rank: placed } : {}

  if (isLifetime(recap)) {
    const lifetime = recap.personal
    const flyerShows = new Map<string, { shows: number; year: number }>()
    for (const flyer of lifetime.flyers) {
      const existing = flyerShows.get(flyer.url)
      if (existing) existing.shows++
      else flyerShows.set(flyer.url, { shows: 1, year: flyer.year })
    }
    const flyers: ArtworkFlyer[] = [...flyerShows].map(([url, info]) => ({ url, shows: info.shows, year: info.year }))
    return {
      year: 'all',
      complete: false,
      through,
      monthsCovered: 0,
      name,
      shows: lifetime.totalShows,
      totals: headline(lifetime),
      monthly: [],
      lineup,
      festivalBill,
      topVenues,
      ...rank,
      flyers,
      showsWithFlyer: flyers.reduce((sum, flyer) => sum + flyer.shows, 0),
      from: lifetime.years[0].year,
      to: recap.currentYear,
      years: [...lifetime.years],
    }
  }

  const annual = recap.personal
  const flyerShows = new Map<string, number>()
  for (const url of annual.flyers) flyerShows.set(url, (flyerShows.get(url) ?? 0) + 1)
  const flyers: ArtworkFlyer[] = [...flyerShows].map(([url, shows]) => ({ url, shows }))
  return {
    year: recap.year,
    complete: recap.complete,
    through: recap.complete ? '' : through,
    monthsCovered: recap.monthsCovered,
    name,
    shows: annual.totalShows,
    totals: headline(annual),
    monthly: [...annual.monthlyCounts],
    lineup,
    festivalBill,
    topVenues,
    ...rank,
    flyers,
    showsWithFlyer: flyers.reduce((sum, flyer) => sum + flyer.shows, 0),
  }
}
