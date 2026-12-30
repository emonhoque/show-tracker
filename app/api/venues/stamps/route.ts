import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { readAll } from '@/lib/statistics-read'
import type { StampVenue } from '@/lib/passport-stamps'

// Which venue has which Passport stamp design (FT-0382), for choosing one. For whoever may manage venues.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await permissionSession('venues.manage')
    if (!session.ok) return session.response
    const venues = await readAll<StampVenue>((from, to) =>
      session.supabase.from('venues').select('id, name, city, country, stamp_design', { count: 'exact' }).order('name').order('id').range(from, to), (row) => row.id)
    return adminReply({ venues })
  } catch (error) {
    console.error('Error in GET /api/venues/stamps:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not load the stamps.' }, 500)
  }
}
