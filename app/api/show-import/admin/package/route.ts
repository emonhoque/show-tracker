import { NextRequest } from 'next/server'
import { z } from 'zod'
import { buildPackage, type PackageShowRow } from '@/lib/show-import/export'
import { IMPORT_LIMITS } from '@/lib/show-import/limits'
import { importAdminSession, reply } from '@/lib/show-import/route.server'

const schema = z.strictObject({ shows: z.array(z.string().uuid()).min(1).max(IMPORT_LIMITS.shows) })
const COLUMNS = `id, title, date_time, city, venue, ticket_url, ticket_provider, notes, poster_url, google_photos_url,
  place:venues(id, name, city, address, region, country, time_zone), group:show_series(id, name, type, description),
  lineup:show_lineup(id, slot, billed_name, billing, set_tag, b2b_group, artist:artists(id, artist_name, spotify_id, apple_music_url, soundcloud_url, disambiguation)),
  items:show_schedule_items(kind, label, entry_id, stage, starts_at, ends_at)`

/**
 * POST /api/show-import/admin/package: the named shows as a package for the AI Importer (FT-0325, V2.2.5). Administrators only, on their own
 * session. Reads no member data: shows, venues, lineups, timetables and groups, nothing else. Read only, so it has no history entry of its own;
 * the page notes the export like any other.
 */
export async function POST(request: NextRequest) {
  const session = await importAdminSession()
  if (!session.ok) return session.response
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return reply({ error: 'Invalid request' }, 400)
  try {
    const { data, error } = await session.supabase.from('shows').select(COLUMNS).in('id', parsed.data.shows).order('date_time').order('id')
    if (error) throw error
    const rows = (data ?? []) as unknown as PackageShowRow[]
    if (rows.length !== new Set(parsed.data.shows).size) return reply({ error: 'Some of these shows are not there any more. Reload the page.' }, 409)
    const manifest = buildPackage(rows)
    return manifest ? reply(manifest) : reply({ error: 'These shows cannot be written as a package.' }, 422)
  } catch (error) {
    console.error('Error writing a show package:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'The package could not be written. Try again.' }, 500)
  }
}
