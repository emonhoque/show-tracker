import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { changesServer, serverInputSchema } from '@/lib/discord-admin'
import { confirmationRequired, discordFailure, firstIssue, readDiscordSettings } from '@/lib/discord-admin.server'

// FT-0317: PUT /api/admin/discord/server { guild_id, time_zone?, confirmed? } sets the one authorized Discord server and the
// shared time zone through admin_set_discord_server (administrators only; audited in the database). A change of the server,
// the first one included, changes where announcements go, so it is refused with 409 unless `confirmed` is true. A blank time
// zone keeps the current one. Answers with the settings as they are afterwards.

export const dynamic = 'force-dynamic'

export async function PUT(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = serverInputSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: firstIssue(body.error) }, 400)
    const before = await readDiscordSettings(session.supabase)
    if ('failure' in before) return before.failure
    if (changesServer(before.settings.server, body.data.guild_id) && body.data.confirmed !== true) return confirmationRequired('the server')
    const { error } = await session.supabase.rpc('admin_set_discord_server', { p_guild_id: body.data.guild_id, p_time_zone: body.data.time_zone ?? null })
    if (error) return discordFailure(error, 'setting the Discord server')
    const after = await readDiscordSettings(session.supabase)
    if ('failure' in after) return after.failure
    return adminReply(after.settings)
  } catch (error) {
    console.error('Error in PUT /api/admin/discord/server:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
