import { adminReply, adminSession } from '@/lib/admin-session.server'
import type { DataOverview } from '@/lib/data-diagnostics'
import { readTicketLinks, ticketLinkChecks } from '@/lib/ticket-link-review.server'

// MAINT-22 (22D): GET /api/admin/data, the read-only data health overview behind Data Management. Administrators only:
// checked here, and again inside public.admin_data_overview (MIG-052), which refuses anyone else. Computed on request,
// bounded (each check returns its count and at most ten example records) and timestamped. Aggregates and record names
// only: no member, email, attendance detail or expense. Nothing is repaired, merged or deleted.
// FT-0239: the ticket link checks are worked out by the application (lib/ticket-link-review.ts), which knows the providers, from the
// links alone. When they cannot be read the other checks still answer, and the page shows no ticket link check rather than a zero.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const [{ data, error }, ticketLinks] = await Promise.all([
      session.supabase.rpc('admin_data_overview'),
      readTicketLinks(session.supabase).then(ticketLinkChecks).catch((cause) => {
        console.error('Error reviewing the ticket links:', (cause as { cause?: { code?: string } })?.cause?.code ?? 'unexpected')
        return {}
      }),
    ])
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can review data.' }, 403)
      console.error('Error reading the data overview:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not check the data' }, 500)
    }
    const overview = data as DataOverview
    return adminReply({ ...overview, checks: { ...overview.checks, ...ticketLinks } })
  } catch (error) {
    console.error('Error in GET /api/admin/data:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
