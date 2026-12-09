import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { prepareBatch, verifySpotifyArtists } from '@/lib/show-import/batch.server'
import { deleteReleasedPosters } from '@/lib/show-import/posters.server'
import { OPERATION_ID, importAdminSession, importDatabaseError, reply } from '@/lib/show-import/route.server'

/**
 * POST /api/show-import/admin/operations/[id]/run (MAINT-17): creates the approved batch in ONE database transaction
 * (public.run_show_import). Outcomes:
 *   200  completed (or replayed: this operation or the same batch already ran; nothing new was created);
 *   4xx  definitely refused: nothing was created, and this operation's posters that no show uses are deleted;
 *   503 with outcome "unknown": the database did not answer, so the import may or may not have committed. Nothing is
 *        deleted; the page asks for the operation's status, and running again is safe.
 */
async function cleanUp(supabase: SupabaseClient, id: string): Promise<{ deleted: number; left: number }> {
  const { data, error } = await supabase.rpc('release_show_import_posters', { p_id: id })
  if (error || !Array.isArray(data)) return { deleted: 0, left: 0 }
  const left = await deleteReleasedPosters(data as string[], id)
  return { deleted: data.length - left, left }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await importAdminSession()
    if (!session.ok) return session.response
    const { id } = await params
    if (!OPERATION_ID.test(id)) return reply({ error: 'Import not found.' }, 404)
    const body = await request.json().catch(() => null) as { batch?: unknown; mixed?: boolean } | null
    if (body?.mixed === true) {
      const { data, error } = await session.supabase.rpc('run_show_import', { p_id: id, p_digest: null, p_batch: null })
      if (!error) return reply({ outcome: 'completed', result: data })
      if (!error.code) return reply({ outcome: 'unknown', error: 'The import did not answer. Check its status before trying again.' }, 503)
      const mapped = importDatabaseError(error)
      return reply({ outcome: 'failed', error: mapped.error }, mapped.status)
    }
    const prepared = await prepareBatch(session.supabase, body?.batch)
    if (!prepared.ok) return reply({ error: prepared.error }, prepared.status)
    const { payload, digest } = prepared.batch

    const spotifyProblem = await verifySpotifyArtists(payload)
    if (spotifyProblem) return reply({ error: spotifyProblem }, 409)

    const { data, error } = await session.supabase.rpc('run_show_import', { p_id: id, p_digest: digest, p_batch: payload })
    if (error) {
      if (!error.code) {
        // No answer from the database: the outcome is unknown, so nothing may be deleted.
        console.error('A show import ended without an answer from the database')
        return reply({ outcome: 'unknown', error: 'The import did not answer. Check its status before trying again.' }, 503)
      }
      const mapped = importDatabaseError(error)
      if (mapped.status === 500) console.error('Error running a show import:', error.code)
      const cleanup = mapped.status === 404 ? { deleted: 0, left: 0 } : await cleanUp(session.supabase, id)
      return reply({ outcome: 'failed', error: mapped.error, cleanup }, mapped.status)
    }
    const result = data as { operation: string; replayed?: boolean }
    // The same batch completed under another operation: this one created nothing, so its own uploads are released.
    const cleanup = result.operation !== id ? await cleanUp(session.supabase, id) : null
    return reply({ outcome: 'completed', result, cleanup })
  } catch (error) {
    console.error('Error in POST /api/show-import/admin/operations/[id]/run:', error instanceof Error ? error.name : 'unexpected')
    return reply({ outcome: 'unknown', error: 'The import did not answer. Check its status before trying again.' }, 503)
  }
}
