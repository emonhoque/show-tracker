import { NextRequest } from 'next/server'
import { BlobTargetError } from '@/lib/blob-store.server'
import { IMPORT_LIMITS } from '@/lib/show-import/contract'
import { importPosterPath, processImportPoster, sha256Of, storeImportPoster } from '@/lib/show-import/posters.server'
import { OPERATION_ID, importAdminSession, importDatabaseError, reply } from '@/lib/show-import/route.server'
import { demoRestriction } from '@/lib/demo/restrictions'

/**
 * POST /api/show-import/admin/operations/[id]/posters?sha256=<hex> (MAINT-17): one poster of a started import, sent as
 * the raw image body (at most 4,000,000 bytes, below Vercel's 4.5 MB function limit). The bytes must hash to the
 * declared SHA-256, which must be one of the posters the operation was started with; the database refuses anything
 * else. The image is decoded and re-encoded before storage. Creates no show.
 */
async function readBody(request: NextRequest, limit: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > limit) return null
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) { await reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length }
  return bytes
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await importAdminSession()
    if (!session.ok) return session.response
    const restricted = demoRestriction('upload') // Demo Mode (TD-01b): posters are not stored
    if (restricted) return restricted
    const { id } = await params
    const sha256 = request.nextUrl.searchParams.get('sha256') ?? ''
    if (!OPERATION_ID.test(id) || !/^[0-9a-f]{64}$/.test(sha256)) return reply({ error: 'Invalid request' }, 400)

    // The operation must exist, belong to this administrator, be pending and expect this poster, before any work.
    const { data: state, error: stateError } = await session.supabase.rpc('show_import_status', { p_id: id })
    if (stateError) {
      const mapped = importDatabaseError(stateError)
      return reply({ error: mapped.error }, mapped.status)
    }
    const operation = state as { status: string; expected: string[]; mixed?: boolean }
    if (operation.status !== 'pending') return reply({ error: 'This import has already finished.' }, 409)
    if (!operation.expected.includes(sha256)) return reply({ error: 'That poster is not part of this import.' }, 400)

    const bytes = await readBody(request, IMPORT_LIMITS.uploadBytes)
    if (!bytes) return reply({ error: 'The poster is larger than 4 MB. Scale it down and try again.' }, 413)
    if (sha256Of(bytes) !== sha256) return reply({ error: 'The poster did not arrive intact. Try again.' }, 400)
    const processed = await processImportPoster(bytes, request.headers.get('content-type') ?? '')
    if (!processed.ok) return reply({ error: processed.error }, 400)

    let url: string
    try {
      url = await storeImportPoster(importPosterPath(id, sha256, processed.type, operation.mixed), processed.data, processed.type)
    } catch (error) {
      if (error instanceof BlobTargetError) console.error('Import poster upload refused: ' + error.message)
      else console.error('Could not store an import poster')
      return reply({ error: 'Posters cannot be stored right now. Try again later.' }, 503)
    }

    const { error } = await session.supabase.rpc('record_show_import_poster', { p_id: id, p_hash: sha256, p_url: url })
    if (error) {
      const mapped = importDatabaseError(error)
      if (mapped.status === 500) console.error('Error recording an import poster:', error.code)
      return reply({ error: mapped.error }, mapped.status)
    }
    return reply({ sha256, stored: true })
  } catch (error) {
    console.error('Error in POST /api/show-import/admin/operations/[id]/posters:', error instanceof Error ? error.name : 'unexpected')
    return reply({ error: 'Internal server error' }, 500)
  }
}
