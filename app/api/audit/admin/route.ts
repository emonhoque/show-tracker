import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { auditFilter, auditQuerySchema, type AuditPage } from '@/lib/audit'

/**
 * GET /api/audit/admin — one page of the audit log (MAINT-11). The read runs on the administrator's own session, so
 * `public.admin_audit_log` checks administrator status from the verified token independently of the check here.
 * `compact`: a long event comes with its first changes only and the rest is asked for when it is opened (`./changes`), and the
 * database says of each change whether its record still exists (FT-0326), so a page is one read however much it holds.
 * There is no write route: the log is written by the database alone. Every response is private and uncacheable.
 */
export async function GET(request: NextRequest) {
  const reply = (body: unknown, status = 200) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
  try {
    const admin = await requireAdmin()
    if (!admin.ok) return reply(await admin.response.json(), admin.response.status)

    const query = auditQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) return reply({ error: 'Invalid filter' }, 400)
    const filter = auditFilter(query.data)

    const { supabase } = await getAuthenticatedUser()
    // The person list comes with the first page only.
    const [log, actors] = await Promise.all([
      supabase.rpc('admin_audit_log', { p_filter: { ...filter, compact: 'true' } }),
      filter.before_id ? null : supabase.rpc('admin_audit_actors'),
    ])
    const error = log.error ?? actors?.error
    if (error) {
      if (error.code === '42501') return reply({ error: 'Forbidden' }, 403)
      console.error('Error reading the audit log:', error.code)
      return reply({ error: 'Could not load the audit log' }, 500)
    }
    const page = log.data as AuditPage
    return reply(actors ? { ...page, actors: actors.data } : page)
  } catch (error) {
    console.error('Error in GET /api/audit/admin:', error)
    return reply({ error: 'Internal server error' }, 500)
  }
}
