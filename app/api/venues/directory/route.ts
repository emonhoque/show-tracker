import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { DIRECTORY_PAGE_SIZE, queryObject, venueDirectoryQuery, type DirectoryVenue, type VenueDirectoryPage } from '@/lib/admin-directories'
import { readAll } from '@/lib/statistics-read'
import { coordinateDoubt } from '@/lib/venue-guide'
import { missingPage, venueMissingQuery } from '@/lib/venue-details'

// MAINT-22 (22B): Venue Management reads. For whoever may manage venues (MIG-162), checked here and again inside the
// database functions, which run on the person's own session (SECURITY INVOKER).
//   GET                       one page of venues with show counts and alternative names
//   GET ?view=missing         the venues that lack a detail, with the count of each quick filter (lib/venue-details.ts)
//   GET ?view=duplicates      the duplicate suggestions (same city only; suggestions, never identity)

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('venues.manage')
    if (!session.ok) return session.response
    const params = new URL(request.url).searchParams
    if (params.get('view') === 'duplicates') {
      const { data, error } = await session.supabase.rpc('admin_venue_duplicates')
      if (error) return failure(error)
      return adminReply(data)
    }
    if (params.get('view') === 'missing') return await missingDetails(session.supabase, params)
    const parsed = venueDirectoryQuery.safeParse(queryObject(params))
    if (!parsed.success) return adminReply({ error: 'Invalid directory request' }, 400)
    const { data, error } = await session.supabase.rpc('admin_venue_directory', { p: parsed.data })
    if (error) return failure(error)
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/venues/directory:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

/** The rows of one directory read: the most the function returns at once. */
const READ_LIMIT = 100
const READS_AT_ONCE = 4

/**
 * The rule needs every matching venue: its counts cover all of them, and the function returns no time zone and no coordinates. So the
 * directory is read completely with the same search and order, and those once beside it (a doubtful point is found by comparing them all).
 */
async function missingDetails(db: SupabaseClient, params: URLSearchParams) {
  const parsed = venueMissingQuery.safeParse(queryObject(params))
  if (!parsed.success) return adminReply({ error: 'Invalid directory request' }, 400)
  const { q, sort, missing = 'any', offset = 0, limit = DIRECTORY_PAGE_SIZE } = parsed.data
  const read = async (from: number) => {
    const { data, error } = await db.rpc('admin_venue_directory', { p: { ...(q ? { q } : {}), ...(sort ? { sort } : {}), offset: from, limit: READ_LIMIT } })
    return { error, page: data as VenueDirectoryPage }
  }
  const zones = readAll<{ id: string; city: string; country: string | null; time_zone: string | null; latitude: number | null; longitude: number | null }>((from, to) =>
    db.from('venues').select('id, city, country, time_zone, latitude, longitude', { count: 'exact' }).order('id').range(from, to), (row) => row.id)
  // Awaited below; a refusal of the first read answers before it, and must not leave this one unhandled.
  zones.catch(() => {})
  const first = await read(0)
  if (first.error) return failure(first.error)
  const starts = Array.from({ length: Math.max(0, Math.ceil(first.page.total / READ_LIMIT) - 1) }, (_, index) => (index + 1) * READ_LIMIT)
  const pages = [first]
  for (let next = 0; next < starts.length; next += READS_AT_ONCE) pages.push(...await Promise.all(starts.slice(next, next + READS_AT_ONCE).map(read)))
  const failed = pages.find((entry) => entry.error)?.error
  if (failed) return failure(failed)
  const places = await zones
  const placeOf = new Map(places.map((row) => [row.id, row]))
  // Keyed by ID: a venue added between two reads moves the ones after it, and must not be listed twice.
  const venues = new Map<string, DirectoryVenue>()
  for (const { page } of pages) {
    for (const venue of page.venues) {
      const place = placeOf.get(venue.id)
      venues.set(venue.id, { ...venue, time_zone: place?.time_zone, latitude: place?.latitude, longitude: place?.longitude, coordinate_doubt: place && coordinateDoubt(place, places) })
    }
  }
  return adminReply(missingPage([...venues.values()], missing, offset, limit))
}

function failure(error: { code?: string }) {
  if (error.code === '42501') return adminReply({ error: 'You don’t have permission to manage venues.' }, 403)
  if (error.code === '22023') return adminReply({ error: 'Invalid directory request' }, 400)
  console.error('Error reading the venue directory:', error.code ?? 'unexpected')
  return adminReply({ error: 'Could not load venues' }, 500)
}
