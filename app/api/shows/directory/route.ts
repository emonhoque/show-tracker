import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { queryObject, showDirectoryQuery } from '@/lib/admin-directories'

// MAINT-22 (22A): one page of the Show Management directory. Administrators only, checked here and again inside
// public.admin_show_directory (MIG-052), which runs on the administrator's own session (SECURITY INVOKER): row-level
// security applies and nothing is elevated. Read-only; bounded to 100 rows a page.

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const parsed = showDirectoryQuery.safeParse(queryObject(new URL(request.url).searchParams))
    if (!parsed.success) return adminReply({ error: 'Invalid directory request' }, 400)
    const { data, error } = await session.supabase.rpc('admin_show_directory', { p: parsed.data })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can manage shows.' }, 403)
      if (error.code === '22023') return adminReply({ error: 'Invalid directory request' }, 400)
      console.error('Error reading the show directory:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not load shows' }, 500)
    }
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/shows/directory:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
