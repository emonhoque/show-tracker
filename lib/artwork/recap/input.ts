// Recap artwork (MAINT-08.4): the only data a layout receives. Everything is copied from the member's own
// RecapData.personal (lib/recap-stats.ts): no statistic is recalculated. Community figures, rank, badges, spending,
// ids, show titles and artist photos are not part of the type, so no layout can draw them.
import type { RecapData } from '../../recap-stats'
import type { ArtworkFlyer } from './flyers'

export interface ArtworkArtist { name: string; count: number }
export interface ArtworkVenue { name: string; count: number }
/** A headline figure, already worded. Layouts print it and never build their own. */
export interface ArtworkStat { value: string; label: string; note: string }

export interface RecapArtworkInput {
  year: number
  /** False for the year so far. */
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
  /** Every artist of the year in the Recap's own order (lib/attendance-order.ts). No rank: counts only. */
  lineup: ArtworkArtist[]
  /** Every venue sharing first place, in the Recap's own order. */
  topVenues: ArtworkVenue[]
  /** Flyers of attended shows, oldest first, each address once. */
  flyers: ArtworkFlyer[]
  showsWithFlyer: number
}

export interface RecapArtworkOptions {
  displayName: string
  includeName: boolean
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

const count = (value: number, one: string, note = ''): ArtworkStat =>
  ({ value: value.toLocaleString('en-US'), label: value === 1 ? one : `${one}s`, note })

/** The member's unified artist totals, copied from Recap without recalculating statistics. */
function headline(me: RecapData['personal']): ArtworkStat[] {
  const stats = [count(me.totalShows, 'show')]
  if (me.artists.unique.total > 0) stats.push(count(me.artists.unique.total, 'artist'))
  if (me.venues.unique.total > 0) stats.push(count(me.venues.unique.total, 'venue'))
  return stats
}

/** Null when there is nothing honest to draw: a Recap with no attended shows. */
export function recapArtworkInput(recap: RecapData, options: RecapArtworkOptions): RecapArtworkInput | null {
  const me = recap.personal
  if (me.totalShows <= 0) return null

  // A disambiguation is printed only where two entries would otherwise read as the same artist. Entries stay apart
  // either way: where an artist has no stored note, both are printed under the same name rather than merged.
  const key = (name: string) => tidy(name.normalize('NFC')).toLocaleUpperCase('en-US')
  const uses = new Map<string, number>()
  for (const artist of me.artists.ranking) uses.set(key(artist.name), (uses.get(key(artist.name)) ?? 0) + 1)

  const flyerShows = new Map<string, number>()
  for (const url of me.flyers) flyerShows.set(url, (flyerShows.get(url) ?? 0) + 1)
  const flyers = [...flyerShows].map(([url, shows]) => ({ url, shows }))
  return {
    year: recap.year,
    complete: recap.complete,
    through: recap.complete ? '' : new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric' }).format(options.now),
    monthsCovered: recap.monthsCovered,
    name: options.includeName ? firstName(options.displayName) : null,
    shows: me.totalShows,
    totals: headline(me),
    monthly: [...me.monthlyCounts],
    lineup: me.artists.ranking.map((artist) => ({
      name: tidy(artist.disambiguation && uses.get(key(artist.name))! > 1 ? `${artist.name} (${artist.disambiguation})` : artist.name),
      count: artist.count,
    })).filter((artist) => artist.name),
    topVenues: me.venues.ranking.filter((venue) => venue.count === me.venues.ranking[0].count)
      .map((venue) => ({ name: tidy(venue.name), count: venue.count })),
    flyers,
    showsWithFlyer: flyers.reduce((sum, flyer) => sum + flyer.shows, 0),
  }
}
