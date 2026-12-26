import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { importDatabaseError } from '@/lib/show-import/route.server'

const schema = z.strictObject({ before_at: z.string().datetime({ offset: true }).optional(), before_id: z.string().uuid().optional() })
  .refine((query) => !query.before_at === !query.before_id)

/** GET /api/data-transfer/admin/history: finished imports and exports, newest first, 25 at a time (V2.2.5). Counts only. */
export async function GET(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const parsed = schema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!parsed.success) return adminReply({ error: 'Invalid request' }, 400)
    const { data, error } = await session.supabase.rpc('admin_data_transfers', { p_before_at: parsed.data.before_at ?? null, p_before_id: parsed.data.before_id ?? null })
    if (error) { const refused = importDatabaseError(error); return adminReply({ error: refused.status === 500 ? 'The history could not be read.' : refused.error }, refused.status) }
    return adminReply(data)
  } catch {
    return adminReply({ error: 'The history could not be read.' }, 500)
  }
}
