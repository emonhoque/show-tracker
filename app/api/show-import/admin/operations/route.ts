import { NextRequest } from 'next/server'
import { prepareBatch, verifySpotifyArtists } from '@/lib/show-import/batch.server'
import { OPERATION_ID, importAdminSession, importDatabaseError, reply } from '@/lib/show-import/route.server'

/**
 * POST /api/show-import/admin/operations (MAINT-17): starts an import of an approved batch. The batch is validated and
 * digested here; the operation records which posters it may store. When the same approved batch was already imported,
 * the stored result comes back instead and nothing more happens. Creates no show, artist, venue or group.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await importAdminSession()
    if (!session.ok) return session.response
    const body = await request.json().catch(() => null) as { operation_id?: unknown; batch?: unknown } | null
    if (typeof body?.operation_id !== 'string' || !OPERATION_ID.test(body.operation_id)) return reply({ error: 'Invalid request' }, 400)
    const prepared = await prepareBatch(session.supabase, body.batch)
    if (!prepared.ok) return reply({ error: prepared.error }, prepared.status)
    const { batch } = prepared
    const mixed = Boolean(batch.payload.updates)
    if (mixed) {
      const problem = await verifySpotifyArtists(batch.payload)
      if (problem) return reply({ error: problem }, 409)
    }
    const { data, error } = mixed
      ? await session.supabase.rpc('begin_mixed_show_import', { p_id: body.operation_id, p_batch: batch.payload, p_posters: batch.posters })
      : await session.supabase.rpc('begin_show_import', {
        p_id: body.operation_id, p_digest: batch.digest, p_show_count: batch.payload.shows.length, p_posters: batch.posters,
      })
    if (error) {
      const mapped = importDatabaseError(error)
      if (mapped.status === 500) console.error('Error starting a show import:', error.code)
      return reply({ error: mapped.error }, mapped.status)
    }
    const state = data as { status: 'pending' | 'completed'; id: string; posters?: Record<string, string>; result?: unknown }
    return reply({ status: state.status, id: state.id, uploaded: Object.keys(state.posters ?? {}), result: state.result ?? null })
  } catch (error) {
    console.error('Error in POST /api/show-import/admin/operations:', error instanceof Error ? error.name : 'unexpected')
    return reply({ error: 'Internal server error' }, 500)
  }
}
