import { importAdminSession, reply } from '@/lib/show-import/route.server'
import { readAll } from '@/lib/statistics-read'

export async function GET() {
  const session = await importAdminSession()
  if (!session.ok) return session.response
  try {
    type Venue = { id: string; name: string; city: string; address: string | null; region: string | null; country: string | null; time_zone: string | null }
    const [venues, aliases] = await Promise.all([
      readAll<Venue>((from, to) => session.supabase
        .from('venues').select('id, name, city, address, region, country, time_zone', { count: 'exact' })
        .order('name').order('city').order('id').range(from, to), (venue) => venue.id),
      readAll<{ id: string; venue_id: string; alias: string }>((from, to) => session.supabase
        .from('venue_aliases').select('id, venue_id, alias', { count: 'exact' }).order('alias').order('id').range(from, to), (row) => row.id),
    ])
    const names = new Map<string, string[]>()
    for (const { venue_id, alias } of aliases) names.set(venue_id, [...(names.get(venue_id) ?? []), alias])
    // Written with the words of a package, and only what is known: the assistant copies the lines it needs.
    return Response.json(venues.map(({ id, name, city, ...rest }) => ({
      name, city, ...Object.fromEntries(Object.entries({ ...rest, other_names: names.get(id) ?? null }).filter(([, value]) => value)),
    })), {
      headers: { 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="show-tracker-venues.json"' },
    })
  } catch {
    return reply({ error: 'The venue directory could not be downloaded. Try again.' }, 503)
  }
}
