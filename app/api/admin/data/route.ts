import { adminReply, adminSession } from '@/lib/admin-session.server'

// MAINT-22 (22D): GET /api/admin/data, the read-only data health overview behind Data Management. Administrators only:
// checked here, and again inside public.admin_data_overview (MIG-052), which refuses anyone else. Computed on request,
// bounded (each check returns its count and at most ten example records) and timestamped. Aggregates and record names
// only: no member, email, attendance detail or expense. Nothing is repaired, merged or deleted.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const { data, error } = await session.supabase.rpc('admin_data_overview')
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can review data.' }, 403)
      console.error('Error reading the data overview:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not check the data' }, 500)
    }
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/admin/data:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
