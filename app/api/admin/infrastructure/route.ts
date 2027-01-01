import { adminReply, adminSession } from '@/lib/admin-session.server'
import { readInfrastructure } from '@/lib/infrastructure/usage.server'
import { isDemoMode } from '@/lib/supabase/project-guard'

// FT-0411: GET /api/admin/infrastructure, what Supabase and the picture store say about their use. Full administrators only. It asks the providers when the page is
// opened, at most once a minute, and stores nothing. No key, address, project, organization or provider's sentence is in the answer: numbers, units and fixed words.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const [usage, spotify] = await Promise.all([
      readInfrastructure(),
      !isDemoMode() && typeof session.supabase?.rpc === 'function'
        ? Promise.resolve(session.supabase.rpc('admin_spotify_refresh_daily_totals', { p_days: 30 })).catch(() => ({ data: null, error: null }))
        : Promise.resolve({ data: null, error: null }),
    ])
    return adminReply(spotify?.data && !spotify.error ? { ...usage, spotify: spotify.data } : usage)
  } catch (error) {
    console.error('Error in GET /api/admin/infrastructure:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
