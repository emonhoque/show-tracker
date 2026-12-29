// V2.2 (FT-0202): everything the Passport page shows, read on the member's own session: their attended shows (the same facts as Goals), the
// shows they are going to next, and their own name and photo. Nothing here uses an elevated client, and nothing is stored.

import 'server-only'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { readAttendedFacts } from '@/lib/goals.server'
import { holderNumber, type PassportHolder, type PlannedVenue } from '@/lib/passport-book'
import { buildPassport, type Passport } from '@/lib/passport'
import { cityWord, plannedVenuesOf, venueStampOf, type GoingShowRow, type VenueStamp } from '@/lib/passport-venues'
import { hasShowStarted } from '@/lib/attendance'
import { appDay } from '@/lib/show-calendar'
import { readAll, readGoingShows } from '@/lib/statistics-read'

/** Dotted outlines are a glance ahead, not a calendar: the nearest shows only. */
const PLANNED_SHOWS = 60

const GOING_COLUMNS = 'id, slug, title, date_time, venue, city, venue_id, rsvps!inner(status)'
const PLACE_COLUMNS = 'id, name, city, image_url, region, country, time_zone, stamp_design'

export interface PassportPageData { passport: Passport; planned: PlannedVenue[]; holder: PassportHolder }

/** The venues of the member's nearest upcoming Going shows, soonest first, whether or not they already have a stamp. */
export async function readPlannedVenues(db: SupabaseClient, userId: string, now: Date): Promise<PlannedVenue[]> {
  // The Passport's stamps are counted from the same shows (readAttendedFacts), read once for both.
  const going = await readGoingShows(db, userId)
  return plannedVenuesOf(going.filter((show) => !hasShowStarted(show.date_time, now)).slice(0, PLANNED_SHOWS))
}

/**
 * The member's own stamp of one venue, for its page: inked, an outline for a plan, or null. It reads only their Going shows in that
 * city (at venue records there, and shows written without one), because the city's name and code come from all its venues, as in the booklet.
 */
export async function readVenueStamp(db: SupabaseClient, userId: string, venue: { id: string; city: string }, now: Date): Promise<VenueStamp | null> {
  const word = cityWord(venue.city)
  const going = (columns: string) => db.from('shows').select(columns, { count: 'exact' }).eq('rsvps.user_id', userId).eq('rsvps.status', 'going').is('lifecycle_status', null)
  const atVenues = () => readAll<GoingShowRow>((from, to) => {
    const query = going(`${GOING_COLUMNS}, place:venues!inner(${PLACE_COLUMNS})`)
    return (word ? query.ilike('place.city', `%${word}%`) : query).order('id').range(from, to).overrideTypes<GoingShowRow[], { merge: false }>()
  }, (row) => row.id)
  const byName = () => readAll<GoingShowRow>((from, to) => {
    const query = going(GOING_COLUMNS).is('venue_id', null)
    return (word ? query.ilike('city', `%${word}%`) : query).order('id').range(from, to).overrideTypes<GoingShowRow[], { merge: false }>()
  }, (row) => row.id)
  return venueStampOf((await Promise.all([atVenues(), byName()])).flat(), venue.id, now)
}

export async function readPassportPage(db: SupabaseClient, user: Pick<User, 'id' | 'created_at'>, now: Date): Promise<PassportPageData> {
  const [facts, planned, profile] = await Promise.all([
    readAttendedFacts(db, user.id, now),
    readPlannedVenues(db, user.id, now),
    db.from('profiles').select('display_name, avatar_url').eq('id', user.id).maybeSingle(),
  ])
  if (profile.error) throw profile.error
  const own = profile.data as { display_name: string | null; avatar_url: string | null } | null
  return {
    passport: buildPassport(facts),
    planned,
    holder: {
      name: own?.display_name?.trim() || 'Member',
      photo: trustedAvatarUrl(own?.avatar_url),
      since: user.created_at ? appDay(user.created_at) : null,
      number: holderNumber(user.id),
    },
  }
}
