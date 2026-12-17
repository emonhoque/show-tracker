import { companionSession, reply } from '@/lib/companion/api.server'
import { readCompanionNav } from '@/lib/companion/read.server'

/*
 * The event companion entries for the navigation (FT-0172, FT-0174): the shows and festivals whose companion is open now
 * or opens within the next day for the signed-in member. The shell renders the first answer on the server; the browser asks
 * again when the page regains focus and after the member's RSVP changes, so the tab appears and disappears on time.
 *
 * GET  { events: CompanionNavEvent[] }
 */
export async function GET() {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
    return reply({ events: await readCompanionNav(session.supabase, session.userId) })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}
