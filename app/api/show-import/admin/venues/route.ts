import { importAdminSession, reply } from '@/lib/show-import/route.server'
import { readAll } from '@/lib/statistics-read'

export async function GET() {
  const session = await importAdminSession()
  if (!session.ok) return session.response
  try {
    const venues = await readAll<{ id: string; name: string; city: string; address: string | null }>((from, to) => session.supabase
      .from('venues').select('id, name, city, address', { count: 'exact' })
      .order('name').order('city').order('id').range(from, to), (venue) => venue.id)
    return Response.json(venues.map(({ name, city, address }) => ({ name, city, ...(address ? { address } : {}) })), {
      headers: { 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="show-tracker-venues.json"' },
    })
  } catch {
    return reply({ error: 'The venue directory could not be downloaded. Try again.' }, 503)
  }
}
