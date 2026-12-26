import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { isTransferKind } from '@/lib/data-transfer/kinds'
import { readTransferRecords } from '@/lib/data-transfer/records.server'

/** GET /api/data-transfer/admin/records?kind=artists: every record of one kind, for an export and to compare a file with (V2.2.5). Administrators only. */
export async function GET(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const kind = request.nextUrl.searchParams.get('kind')
    if (!isTransferKind(kind)) return adminReply({ error: 'Invalid request' }, 400)
    return adminReply(await readTransferRecords(session.supabase, kind))
  } catch (error) {
    console.error('Error reading records for an import or export:', (error as Error)?.message ?? 'unknown')
    return adminReply({ error: 'The records could not be read. Try again.' }, 500)
  }
}
