import { adminReply, adminSession } from '@/lib/admin-session.server'
import { readInfrastructure } from '@/lib/infrastructure/usage.server'

// FT-0411: GET /api/admin/infrastructure, what Supabase and the picture store say about their use. Full administrators only. It asks the providers when the page is
// opened, at most once a minute, and stores nothing. No key, address, project, organization or provider's sentence is in the answer: numbers, units and fixed words.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    return adminReply(await readInfrastructure())
  } catch (error) {
    console.error('Error in GET /api/admin/infrastructure:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
