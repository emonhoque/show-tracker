import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { importRequestSchema, prepareImport } from '@/lib/data-transfer/save.server'
import { importDatabaseError } from '@/lib/show-import/route.server'

/** POST /api/data-transfer/admin/run: saves the approved changes of one file, all or nothing (V2.2.5). Sending the same operation again answers the first result. */
export async function POST(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const parsed = importRequestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return adminReply({ error: 'The import request is not valid.' }, 400)
    const { operation, kind, format, file_name, rows } = parsed.data
    const prepared = await prepareImport(session.supabase, parsed.data)
    if (!prepared.ok) return adminReply({ error: prepared.error }, prepared.status)
    const { data, error } = await session.supabase.rpc('run_data_import', {
      p_id: operation, p_kind: kind, p_format: format, p_file_name: file_name, p_rows: rows, p_changes: prepared.changes,
    })
    if (error) {
      const refused = importDatabaseError(error)
      if (refused.status === 500) console.error('Error saving an import:', error.code)
      return adminReply({ error: refused.error }, refused.status)
    }
    return adminReply({ result: data })
  } catch (error) {
    console.error('Error saving an import:', (error as { code?: string })?.code ?? 'unknown')
    return adminReply({ error: 'The import could not be completed.' }, 500)
  }
}
