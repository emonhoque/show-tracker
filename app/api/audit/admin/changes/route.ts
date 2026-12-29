import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { auditChangesSchema } from '@/lib/audit'

/**
 * GET /api/audit/admin/changes — the changes of one long audit event after the ones the page came with, a part at a time.
 * Like the page, it runs on the administrator's own session and `public.admin_audit_changes` checks that again.
 */
export async function GET(request: NextRequest) {
  const reply = (body: unknown, status = 200) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
  try {
    const admin = await requireAdmin()
    if (!admin.ok) return reply(await admin.response.json(), admin.response.status)

    const query = auditChangesSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) return reply({ error: 'Invalid request' }, 400)
    const { event, after, ...asked } = query.data

    const { supabase } = await getAuthenticatedUser()
    const { data, error } = await supabase.rpc('admin_audit_changes', { p_event: event, p_after: after, p_filter: asked })
    if (error) {
      if (error.code === '42501') return reply({ error: 'Forbidden' }, 403)
      console.error('Error reading the changes of an audit event:', error.code)
      return reply({ error: 'Could not load the changes' }, 500)
    }
    return reply(data)
  } catch (error) {
    console.error('Error in GET /api/audit/admin/changes:', error)
    return reply({ error: 'Internal server error' }, 500)
  }
}
