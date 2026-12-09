import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { queryObject, venueDirectoryQuery } from '@/lib/admin-directories'

// MAINT-22 (22B): Venue Management reads. Administrators only, checked here and again inside the database functions
// (MIG-052), which run on the administrator's own session (SECURITY INVOKER).
//   GET                       one page of venues with show counts and alternative names
//   GET ?view=duplicates      the duplicate suggestions (same city only; suggestions, never identity)

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const params = new URL(request.url).searchParams
    if (params.get('view') === 'duplicates') {
      const { data, error } = await session.supabase.rpc('admin_venue_duplicates')
      if (error) return failure(error)
      return adminReply(data)
    }
    const parsed = venueDirectoryQuery.safeParse(queryObject(params))
    if (!parsed.success) return adminReply({ error: 'Invalid directory request' }, 400)
    const { data, error } = await session.supabase.rpc('admin_venue_directory', { p: parsed.data })
    if (error) return failure(error)
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/venues/directory:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

function failure(error: { code?: string }) {
  if (error.code === '42501') return adminReply({ error: 'Only administrators can manage venues.' }, 403)
  if (error.code === '22023') return adminReply({ error: 'Invalid directory request' }, 400)
  console.error('Error reading the venue directory:', error.code ?? 'unexpected')
  return adminReply({ error: 'Could not load venues' }, 500)
}
