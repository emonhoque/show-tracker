// The counting rules that Recap, Goals and the Passport share: who attended a show, which artists and which venue it counts for, what one
// attendee saw, and how a list is ranked. Pure functions over the rows a member's own session reads; what each figure means is in
// docs/v2/ARCHITECTURE.md, "Recap metric register". Recap's own figures are built from them in lib/recap-stats.ts.
import { artistsAtShow, attendeeKey, entriesSeen, type Overrides } from '@/lib/artist-attendance'
import { hasShowStarted, isAttended } from '@/lib/attendance'
import { isTrustedArtworkUrl, venueAttendanceKey } from '@/lib/entities'
import { placeLabel } from '@/lib/place-label'
import type { MonthRef, MonthStreak, RecapLineupRow, RecapShowRow, RecapVenueRow } from '@/lib/recap-stats'

/** The attendees of one show (deduplicated), or [] before it starts. */
export function showAttendees(show: RecapShowRow, now: Date): string[] {
  if (!hasShowStarted(show.date_time, now)) return []
  const keys = new Set<string>()
  for (const rsvp of show.rsvps ?? []) {
    if (!isAttended(show.date_time, rsvp.status, now)) continue
    const key = attendeeKey(rsvp)
    if (key) keys.add(key)
  }
  return [...keys]
}

export interface ShowArtist { key: string; name: string; billing: string | null; artistId: string | null; jsonImage: string | null }

/** Worked out once per show and set of lineups: every attendee of a show asks for the same artists. */
const artistsOfLineups = new WeakMap<ReadonlyMap<string, RecapLineupRow[]>, Map<RecapShowRow, readonly ShowArtist[]>>()

/** The distinct artists of one show, from the authoritative normalized lineup. `lineupByShow` is complete before the first call. */
export function showArtistsOf(show: RecapShowRow, lineupByShow: ReadonlyMap<string, RecapLineupRow[]>): readonly ShowArtist[] {
  let known = artistsOfLineups.get(lineupByShow)
  if (!known) artistsOfLineups.set(lineupByShow, known = new Map())
  let artists = known.get(show)
  if (!artists) known.set(show, artists = readShowArtists(show, lineupByShow))
  return artists
}

function readShowArtists(show: RecapShowRow, lineupByShow: ReadonlyMap<string, RecapLineupRow[]>): ShowArtist[] {
  // Retain trusted display artwork from billing JSON, without deriving identities, billing or credits from it.
  const json = Array.isArray(show.show_artists) ? show.show_artists as Array<Record<string, unknown>> : []
  return artistsAtShow(lineupByShow.get(show.id) ?? []).map((artist) => {
    const image = json.find((entry) => typeof entry?.artist === 'string' && entry.artist.trim() === artist.name)?.image_url
    return { ...artist, jsonImage: isTrustedArtworkUrl(image) ? image : null }
  })
}

/** `city` is for display only (lib/place-label.ts); the key is what is counted. */
export interface ShowVenue { key: string; name: string; city: string | null; venueId: string | null }

/** The venue a show counts toward, or null for a placeholder or empty venue without an identity. */
export function showVenueOf(show: RecapShowRow, venues: ReadonlyMap<string, RecapVenueRow>): ShowVenue | null {
  const key = venueAttendanceKey(show)
  if (!key) return null
  const venueId = key.startsWith('venue:') ? show.venue_id : null
  if (venueId) {
    const identity = venues.get(venueId)
    return { key, name: identity?.name ?? show.venue?.trim() ?? '', city: identity ? placeLabel(identity) : show.city, venueId }
  }
  const name = show.venue?.trim() ?? ''
  const city = show.city?.trim() || null
  return { key, name, city, venueId: null }
}

/** The artist keys one attendee saw at a show, or null for all of them. */
export function seenBy(showId: string, attendee: string, lineupByShow: ReadonlyMap<string, RecapLineupRow[]>, overrides?: Overrides) {
  const selected = overrides?.get(showId)?.get(attendee)
  return selected ? new Set(artistsAtShow(entriesSeen(lineupByShow.get(showId) ?? [], selected)).map((artist) => artist.key)) : null
}

/** The highest entry by `value` (the first in `items` order wins a tie) and how many others share that value. */
export function pickTop<T>(items: readonly T[], value: (item: T) => number): { item: T; tiedWith: number } | null {
  let best: T | null = null
  let bestValue = 0
  let tied = 0
  for (const item of items) {
    const v = value(item)
    if (v <= 0) continue
    if (best === null || v > bestValue) { best = item; bestValue = v; tied = 0 }
    else if (v === bestValue) tied++
  }
  return best === null ? null : { item: best, tiedWith: tied }
}

/**
 * Competition ranks over a list already sorted best first: an entry shares the rank of the one before it when their
 * values are equal (1, 2, 2, 4).
 */
export function competitionRanks<T>(sorted: readonly T[], value: (item: T) => number): number[] {
  const ranks: number[] = []
  sorted.forEach((item, index) => {
    ranks.push(index > 0 && value(item) === value(sorted[index - 1]) ? ranks[index - 1] : index + 1)
  })
  return ranks
}

/** The year and month of a month number: the year times 12 plus the month, so that it counts on across New Year. */
export const monthRef = (value: number): MonthRef => ({ year: Math.floor(value / 12), monthIndex: value % 12 })

/** The longest run of consecutive months with at least one show, from the shows' month numbers. */
export function monthStreak(months: readonly number[]): MonthStreak | null {
  const sorted = [...new Set(months)].sort((a, b) => a - b)
  let best: [number, number] | null = null
  let tiedWith = 0
  let start = sorted[0]
  sorted.forEach((month, i) => {
    if (i && month !== sorted[i - 1] + 1) start = month
    if (sorted[i + 1] === month + 1) return
    const length = month - start + 1
    const longest = best ? best[1] - best[0] + 1 : 0
    if (length > longest) { best = [start, month]; tiedWith = 0 } else if (length === longest) tiedWith++
  })
  if (!best) return null
  const [from, to] = best as [number, number]
  return { months: to - from + 1, from: monthRef(from), to: monthRef(to), tiedWith }
}
