import { adminReply, adminSession } from '@/lib/admin-session.server'
import { readDiscordSettings } from '@/lib/discord-admin.server'

// FT-0317: GET /api/admin/discord, the authorized server, each announcement kind's destination (with the channel in effect)
// and, per bot, when it last asked for work and its queue counts. Administrators only (checked here, and again by
// admin_discord_settings on the administrator's own session). Read only: it calls no provider and holds no credential.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const result = await readDiscordSettings(session.supabase)
    if ('failure' in result) return result.failure
    return adminReply(result.settings)
  } catch (error) {
    console.error('Error in GET /api/admin/discord:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
