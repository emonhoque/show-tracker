import { adminReply, adminSession } from '@/lib/admin-session.server'

// Whether announcing a show on Discord is offered at all: not before the bot that posts them has run once.
export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const { data, error } = await session.supabase.rpc('show_announcement_state')
    if (error) throw error
    return adminReply({ available: (data as { available: boolean }).available })
  } catch (error) {
    console.error('Error in GET /api/admin/show-announcements:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
