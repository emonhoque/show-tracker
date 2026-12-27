import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { TRANSFER_KINDS } from '@/lib/data-transfer/kinds'
import { importDatabaseError } from '@/lib/show-import/route.server'

const schema = z.strictObject({ operation: z.string().uuid(), kind: z.enum(TRANSFER_KINDS), format: z.enum(['csv', 'json']), file_name: z.string().min(1).max(200), rows: z.number().int().min(0).max(1_000_000) })

/** POST /api/data-transfer/admin/exports: notes in the history and the audit log that a list was exported, without its contents (V2.2.5). */
export async function POST(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const parsed = schema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return adminReply({ error: 'Invalid request' }, 400)
    const { operation, kind, format, file_name, rows } = parsed.data
    const { error } = await session.supabase.rpc('record_data_export', { p_id: operation, p_kind: kind, p_format: format, p_file_name: file_name, p_rows: rows })
    if (error) { const refused = importDatabaseError(error); return adminReply({ error: refused.error }, refused.status) }
    return adminReply({ recorded: true })
  } catch {
    return adminReply({ error: 'The export could not be noted.' }, 500)
  }
}
