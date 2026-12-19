import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { auditFilter, auditQuerySchema, type AuditEvent, type AuditPage } from '@/lib/audit'
import { auditLinkedIds, markPresent } from '@/lib/audit-links'

type Reader = Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase']

/**
 * Which linked records still exist (FT-0326): one read per table under the administrator's own session, so a record the
 * administrator cannot open counts as gone, as the page itself would. Any failure leaves the page unannotated and the links on.
 */
async function withPresence(supabase: Reader, events: AuditEvent[]): Promise<AuditEvent[]> {
  const wanted = auditLinkedIds(events)
  const found: Record<string, Set<string>> = {}
  try {
    await Promise.all(Object.entries(wanted).map(async ([table, ids]) => {
      const present = new Set<string>()
      for (let at = 0; at < ids.length; at += 150) {
        const { data, error } = await supabase.from(table).select('id').in('id', ids.slice(at, at + 150))
        if (error) return
        for (const row of data ?? []) present.add(String(row.id))
      }
      found[table] = present
    }))
  } catch {
    return events
  }
  return markPresent(events, found)
}

/**
 * GET /api/audit/admin — one page of the audit log (MAINT-11). The read runs on the administrator's own session, so
 * `public.admin_audit_log` checks administrator status from the verified token independently of the check here.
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
      supabase.rpc('admin_audit_log', { p_filter: filter }),
      filter.before_id ? null : supabase.rpc('admin_audit_actors'),
    ])
    const error = log.error ?? actors?.error
    if (error) {
      if (error.code === '42501') return reply({ error: 'Forbidden' }, 403)
      console.error('Error reading the audit log:', error.code)
      return reply({ error: 'Could not load the audit log' }, 500)
    }
    const page = log.data as AuditPage
    const events = await withPresence(supabase, page.events ?? [])
    return reply(actors ? { ...page, events, actors: actors.data } : { ...page, events })
  } catch (error) {
    console.error('Error in GET /api/audit/admin:', error)
    return reply({ error: 'Internal server error' }, 500)
  }
}
