// V2.2 WS-J: the attended shows of one member as the facts a goal counts (lib/goals.ts), built with the Recap's own rules
// (lib/recap-stats.ts): attendance, the venue identity, the artists the member saw, and the festival group. Pure.

import { showArtistsOf, showAttendees, showVenueOf, seenBy, type RecapLineupRow, type RecapShowRow, type RecapVenueRow } from '@/lib/recap-stats'
import type { Overrides } from '@/lib/artist-attendance'
import { showDay } from '@/lib/show-calendar'
import { cityIdentity } from '@/lib/place-identity'
import type { AttendedFact } from '@/lib/goals'

/** A venue as read for the Passport: the Recap's row plus the optional region and country an administrator set. */
export interface GoalVenueRow extends RecapVenueRow { region?: string | null; country?: string | null }

export interface GoalShowRow extends RecapShowRow {
  /** The Festival or other group the show belongs to; a festival is the group, not each day. */
  series_id?: string | null
}

export interface GoalFactsInput {
  userId: string
  now: Date
  /** The shows the member answered Going to, with their own RSVP attached. Any other show is ignored. */
  shows: readonly GoalShowRow[]
  lineup: readonly RecapLineupRow[]
  overrides?: Overrides
  venues: ReadonlyMap<string, GoalVenueRow>
}

export function attendedFacts(input: GoalFactsInput): AttendedFact[] {
  const lineupByShow = new Map<string, RecapLineupRow[]>()
  for (const row of input.lineup) lineupByShow.set(row.show_id, [...(lineupByShow.get(row.show_id) ?? []), row])
  const facts: AttendedFact[] = []
  for (const show of input.shows) {
    if (!showAttendees(show, input.now).includes(input.userId)) continue
    const seen = seenBy(show.id, input.userId, lineupByShow, input.overrides)
    const artists = showArtistsOf(show, lineupByShow).filter((artist) => !seen || seen.has(artist.key))
    const venue = showVenueOf(show, input.venues)
    const identity = venue?.venueId ? input.venues.get(venue.venueId) : undefined
    const region = identity?.region?.trim() && identity.country ? identity.region.trim() : null
    const country = region ? identity?.country ?? null : null
    const city = cityIdentity({ city: identity?.city?.trim() ? identity.city : show.city, region, country })
    facts.push({
      id: show.id,
      day: showDay(show.date_time),
      startsAt: show.date_time,
      venue: venue?.key ?? null,
      city: city?.key ?? null,
      festival: show.festival && show.series_id ? show.series_id : null,
      artists: artists.map((artist) => artist.key),
      artistIds: artists.flatMap((artist) => (artist.artistId ? [artist.artistId] : [])),
      place: { venueName: venue?.name || null, city: city?.name ?? null, region, country },
    })
  }
  return facts.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
}
