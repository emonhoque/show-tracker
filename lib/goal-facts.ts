// V2.2 WS-J: the attended shows of one member as the facts a goal counts (lib/goals.ts), built with the Recap's own rules
// (lib/statistics/rules.ts): attendance, the venue identity, the artists the member saw, and the festival group. Pure.

import type { RecapLineupRow, RecapShowRow, RecapVenueRow } from '@/lib/recap-stats'
import { seenBy, showArtistsOf, showAttendees, showVenueOf } from '@/lib/statistics/rules'
import type { Overrides } from '@/lib/artist-attendance'
import { seenPerformances } from '@/lib/performances'
import { showDay } from '@/lib/show-calendar'
import { cityIdentity, countedCountry } from '@/lib/place-identity'
import type { AttendedFact } from '@/lib/goals'

/** A venue as read for the Passport: the Recap's row plus the optional region and country an administrator set. */
export interface GoalVenueRow extends RecapVenueRow { region?: string | null; country?: string | null; stamp_design?: number | null }

export interface GoalShowRow extends RecapShowRow {
  /** The Festival or other group the show belongs to; a festival is the group, not each day. */
  series_id?: string | null
  /** The show page's readable address, for the Passport's links. */
  slug?: string | null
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

/** Where a show was: the venue and city identities the Passport and Goals count by, and the names to write. A show without a real venue has neither (DEC-920). */
export function placeOfShow(show: GoalShowRow, venues: ReadonlyMap<string, GoalVenueRow>) {
  const venue = showVenueOf(show, venues)
  const identity = venue?.venueId ? venues.get(venue.venueId) : undefined
  const country = countedCountry(identity)
  const region = country ? identity?.region?.trim() || null : null
  const city = venue && cityIdentity({ city: identity?.city?.trim() ? identity.city : show.city, region, country })
  return { venue: venue?.key ?? null, city: city?.key ?? null, place: { venueName: venue?.name || null, city: city?.name ?? null, region, country, stampDesign: identity?.stamp_design ?? null } }
}

export function attendedFacts(input: GoalFactsInput): AttendedFact[] {
  const lineupByShow = new Map<string, RecapLineupRow[]>()
  for (const row of input.lineup) lineupByShow.set(row.show_id, [...(lineupByShow.get(row.show_id) ?? []), row])
  const facts: AttendedFact[] = []
  for (const show of input.shows) {
    if (!showAttendees(show, input.now).includes(input.userId)) continue
    const seen = seenBy(show.id, input.userId, lineupByShow, input.overrides)
    const artists = showArtistsOf(show, lineupByShow).filter((artist) => !seen || seen.has(artist.key))
    const { venue, city, place } = placeOfShow(show, input.venues)
    const zone = (show.venue_id ? input.venues.get(show.venue_id)?.time_zone : null) ?? null
    facts.push({
      id: show.id,
      day: showDay(show.date_time, zone),
      startsAt: show.date_time,
      venue,
      city,
      festival: show.festival && show.series_id ? show.series_id : null,
      artists: artists.map((artist) => artist.key),
      artistIds: artists.flatMap((artist) => (artist.artistId ? [artist.artistId] : [])),
      sets: seenPerformances(lineupByShow.get(show.id) ?? [], input.overrides?.get(show.id)?.get(input.userId)).length,
      place,
      show: {
        title: show.title, slug: show.slug ?? null, venue: show.venue, city: show.city, poster_url: show.poster_url ?? null,
        time_zone: zone,
      },
      people: artists.map(({ key, name, artistId }) => ({ key, name, artistId })),
    })
  }
  return facts.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
}
