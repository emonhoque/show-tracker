import { NextRequest } from 'next/server'
import { OPERATION_ID, importAdminSession, importDatabaseError, reply } from '@/lib/show-import/route.server'

/**
 * GET /api/show-import/admin/operations/[id] (MAINT-17): the caller's own import operation, pending or completed with
 * its result. Used after an interrupted run whose outcome the page could not see.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await importAdminSession()
    if (!session.ok) return session.response
    const { id } = await params
    if (!OPERATION_ID.test(id)) return reply({ error: 'Import not found.' }, 404)
    const { data, error } = await session.supabase.rpc('show_import_status', { p_id: id })
    if (error) {
      const mapped = importDatabaseError(error)
      if (mapped.status === 500) console.error('Error reading a show import:', error.code)
      return reply({ error: mapped.error }, mapped.status)
    }
    return reply(data)
  } catch (error) {
    console.error('Error in GET /api/show-import/admin/operations/[id]:', error instanceof Error ? error.name : 'unexpected')
    return reply({ error: 'Internal server error' }, 500)
  }
}
