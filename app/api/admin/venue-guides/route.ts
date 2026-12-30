import { adminReply, adminSession } from '@/lib/admin-session.server'
import { isPlaceholderVenueText } from '@/lib/entities'
import { readAll } from '@/lib/statistics-read'
import { pointOf, type VenueGuide } from '@/lib/venue-guide'
import type { AvailableToRow } from '@/lib/feature-access'
import { readAvailableTo } from '@/lib/feature-admin.server'

// Who sees the detailed venue guides (DEC-971; set in Access Management) and how complete they are. Administrators only.
export const dynamic = 'force-dynamic'

export interface VenueGuidesStatus {
  /** null when it cannot be read. */
  available: AvailableToRow | null
  counts: { venues: number; coordinates: number; ways: number; door: number }
}

type Row = { id: string; name: string } & Pick<VenueGuide, 'latitude' | 'longitude' | 'stations' | 'parking_places' | 'transit_note' | 'parking_note' | 'entry_note' | 'access_note'>

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const [available, rows] = await Promise.all([
      readAvailableTo(session.supabase, 'venue_guides'),
      readAll<Row>((from, to) => session.supabase.from('venues')
        .select('id, name, latitude, longitude, stations, parking_places, transit_note, parking_note, entry_note, access_note', { count: 'exact' }).order('id').range(from, to), (row) => row.id),
    ])
    const venues = rows.filter((row) => !isPlaceholderVenueText(row.name))
    const having = (has: (row: Row) => unknown) => venues.filter(has).length
    return adminReply({
      available,
      counts: {
        venues: venues.length, coordinates: having(pointOf),
        ways: having((row) => row.stations?.length || row.parking_places?.length || row.transit_note || row.parking_note), door: having((row) => row.entry_note || row.access_note),
      },
    } satisfies VenueGuidesStatus)
  } catch (error) {
    console.error('Error in GET /api/admin/venue-guides:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read the guides.' }, 500)
  }
}
