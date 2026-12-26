// The Passport's venues from show rows (FT-0202, FT-0377): the plans it outlines, and one venue's stamp for the venue page. Pure.
//
// A stamp's design is stored with its venue, but its city, its code and whether it is earned come from the member's shows, so a venue page
// never draws one up on its own: it builds the same book out of the member's own shows in that city and takes the stamp from it.

import { hasShowStarted } from '@/lib/attendance'
import { placeOfShow, type GoalShowRow, type GoalVenueRow } from '@/lib/goal-facts'
import type { AttendedFact } from '@/lib/goals'
import { buildPassport, passportCityKey, UNKNOWN_CITY } from '@/lib/passport'
import { buildBook, type BookStamp, type PlannedVenue } from '@/lib/passport-book'
import { showDay, venueDay } from '@/lib/show-calendar'

/** A show the member answered Going to, with its venue record. */
export type GoingShowRow = GoalShowRow & { place: GoalVenueRow | GoalVenueRow[] | null }

function placeOf(row: GoingShowRow) {
  const identity = Array.isArray(row.place) ? row.place[0] : row.place
  return { ...placeOfShow(row, new Map(identity ? [[identity.id, identity]] : [])), zone: identity?.time_zone ?? null }
}

/** The venues of upcoming Going shows (soonest first), whether or not they already have a stamp. */
export function plannedVenuesOf(rows: readonly GoingShowRow[]): PlannedVenue[] {
  const venues = new Map<string, PlannedVenue>()
  for (const row of rows) {
    const where = placeOf(row)
    if (!where.venue) continue
    const show = { id: row.id, slug: row.slug ?? null, day: showDay(row.date_time), printed: venueDay(row.date_time, where.zone), title: row.title || 'Untitled show' }
    const known = venues.get(where.venue)
    if (known) { known.shows.push(show); continue }
    const { venueName, city, region, country, stampDesign } = where.place
    venues.set(where.venue, { key: where.venue, name: venueName || 'Unnamed venue', cityKey: passportCityKey(where.city, country), cityName: city || UNKNOWN_CITY, region, country, design: stampDesign, shows: [show] })
  }
  return [...venues.values()]
}

/** What a page needs to draw a stamp: no shows and nothing else of the Passport. */
export type VenueStamp = Pick<BookStamp, 'key' | 'name' | 'city' | 'code' | 'spec' | 'planned'> & {
  /** The first visit, or the nearest plan of an outline, on the venue's own calendar ("2026-03-21"). */
  day: string
}

/**
 * The stamp of one venue out of the member's own Going shows in its city: inked once a show there has been attended, an outline while
 * there are only plans, and null without either. `rows` may hold shows of other cities; they change nothing.
 */
export function venueStampOf(rows: readonly GoingShowRow[], venueId: string, now: Date): VenueStamp | null {
  const facts: AttendedFact[] = []
  const planned: GoingShowRow[] = []
  for (const row of [...rows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))) {
    if (!hasShowStarted(row.date_time, now)) { planned.push(row); continue }
    const { venue, city, place, zone } = placeOf(row)
    facts.push({ id: row.id, day: showDay(row.date_time), startsAt: row.date_time, venue, city, festival: null, artists: [], artistIds: [], place, show: { title: row.title, slug: row.slug ?? null, time_zone: zone } })
  }
  const stamp = buildBook(buildPassport(facts), plannedVenuesOf(planned)).stamps.find((found) => found.key === `venue:${venueId}`)
  return stamp ? { key: stamp.key, name: stamp.name, city: stamp.city, code: stamp.code, spec: stamp.spec, planned: stamp.planned, day: stamp.shows[0].printed } : null
}

/**
 * A word every spelling of this city has in it, to read the member's shows in one city instead of all of them: "Boston" for both
 * "Boston" and "Boston, MA". Only a coarse filter: which shows share the city is decided by the city identity afterwards.
 */
export const cityWord = (city: string): string | null =>
  (city.match(/[\p{L}\p{N}]+/gu) ?? []).sort((a, b) => b.length - a.length)[0] ?? null
