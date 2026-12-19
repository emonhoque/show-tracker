import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { importAdminSession, reply } from '@/lib/show-import/route.server'
import { buildShowExport, showExportFileName, type ExportGroup, type ExportLineupRow, type ExportShow, type ExportVenue } from '@/lib/show-import/export'

/**
 * GET /api/shows/[id]/export: one show as an importer-compatible JSON file (FT-0325). Administrators only (the session, then
 * app_admins; the show reads run on that administrator's own session). Reads no member data: the show, its venue, its lineup and
 * its group, nothing else. Private and uncacheable; a download, never rendered.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await importAdminSession()
  if (!session.ok) return session.response
  const parsed = uuidParam.safeParse((await params).id)
  if (!parsed.success) return reply({ error: 'Invalid show ID' }, 400)
  try {
    const { supabase } = session
    const { data: show, error } = await supabase.from('shows')
      .select('id, title, date_time, city, venue, ticket_url, ticket_provider, notes, poster_url, venue_id, series_id').eq('id', parsed.data).maybeSingle()
    if (error) throw error
    if (!show) return reply({ error: 'Show not found' }, 404)
    const [venue, lineup, group] = await Promise.all([
      show.venue_id ? supabase.from('venues').select('name, city, address').eq('id', show.venue_id).maybeSingle() : null,
      supabase.from('show_lineup').select('billed_name, billing, slot, artist:artists(artist_name, spotify_id, disambiguation)').eq('show_id', show.id).order('slot'),
      show.series_id ? supabase.from('show_series').select('name, type, description').eq('id', show.series_id).maybeSingle() : null,
    ])
    if (venue?.error || lineup.error || group?.error) throw venue?.error ?? lineup.error ?? group?.error
    const manifest = buildShowExport({
      show: show as ExportShow,
      venue: (venue?.data as ExportVenue | null) ?? null,
      lineup: (lineup.data ?? []) as unknown as ExportLineupRow[],
      group: (group?.data as ExportGroup | null) ?? null,
    })
    if (!manifest) return reply({ error: 'This show cannot be written as an import file.' }, 422)
    return new Response(JSON.stringify(manifest, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${showExportFileName(show.title)}"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error) {
    console.error('Error exporting a show:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'The show could not be exported. Try again.' }, 500)
  }
}
