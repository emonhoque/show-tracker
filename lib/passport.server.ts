// V2.2 (FT-0202): everything the Passport page shows, read on the member's own session: their attended shows (the same facts as Goals), the
// shows they are going to next, and their own name and photo. Nothing here uses an elevated client, and nothing is stored.

import 'server-only'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { placeOfShow, type GoalShowRow, type GoalVenueRow } from '@/lib/goal-facts'
import { readAttendedFacts } from '@/lib/goals.server'
import { holderNumber, type PassportHolder, type PlannedVenue } from '@/lib/passport-book'
import { buildPassport, passportCityKey, UNKNOWN_CITY, type Passport } from '@/lib/passport'
import { showDay } from '@/lib/show-calendar'

/** Dotted outlines are a glance ahead, not a calendar: the nearest shows only. */
const PLANNED_SHOWS = 60

export interface PassportPageData { passport: Passport; planned: PlannedVenue[]; holder: PassportHolder }

type PlannedRow = GoalShowRow & { place: GoalVenueRow | GoalVenueRow[] | null }

/** The venues of the member's nearest upcoming Going shows, soonest first, whether or not they already have a stamp. */
export async function readPlannedVenues(db: SupabaseClient, userId: string, now: Date): Promise<PlannedVenue[]> {
  const { data, error } = await db.from('shows')
    .select('id, slug, title, date_time, venue, city, venue_id, rsvps!inner(status), place:venues(id, name, city, image_url, region, country)')
    .eq('rsvps.user_id', userId).eq('rsvps.status', 'going').gte('date_time', now.toISOString())
    .order('date_time').order('id').limit(PLANNED_SHOWS)
  if (error) throw error
  const venues = new Map<string, PlannedVenue>()
  for (const row of (data ?? []) as unknown as PlannedRow[]) {
    const identity = Array.isArray(row.place) ? row.place[0] : row.place
    const where = placeOfShow(row, new Map(identity ? [[identity.id, identity]] : []))
    if (!where.venue) continue
    const show = { id: row.id, slug: row.slug ?? null, day: showDay(row.date_time), title: row.title || 'Untitled show' }
    const known = venues.get(where.venue)
    if (known) { known.shows.push(show); continue }
    const { venueName, city, region, country } = where.place
    venues.set(where.venue, { key: where.venue, name: venueName || 'Unnamed venue', cityKey: passportCityKey(where.city, country), cityName: city || UNKNOWN_CITY, region, country, shows: [show] })
  }
  return [...venues.values()]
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
      since: user.created_at ? showDay(user.created_at) : null,
      number: holderNumber(user.id),
    },
  }
}
