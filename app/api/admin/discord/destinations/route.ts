import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { changesChannel, destinationInputSchema } from '@/lib/discord-admin'
import { confirmationRequired, discordFailure, firstIssue, readDiscordSettings } from '@/lib/discord-admin.server'

// FT-0317: PUT /api/admin/discord/destinations { kind, channel_id, role_id?, announce_from?, time_zone?, confirmed? } sets where
// one kind of announcement goes through admin_set_discord_destination (administrators only; audited in the database). The
// destination is replaced as a whole: a null channel or role clears it. A change of the channel (first set and clearing
// included) changes where announcements go, so it is refused with 409 unless `confirmed` is true. Birthdays take no role;
// only birthdays take a time zone; only releases take a boundary date. Answers with the settings as they are afterwards.

export const dynamic = 'force-dynamic'

export async function PUT(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = destinationInputSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: firstIssue(body.error) }, 400)
    const input = body.data
    const before = await readDiscordSettings(session.supabase)
    if ('failure' in before) return before.failure
    if (changesChannel(before.settings.destinations[input.kind].channel_id, input.channel_id) && input.confirmed !== true) {
      return confirmationRequired('the channel')
    }
    const { error } = await session.supabase.rpc('admin_set_discord_destination', {
      p_kind: input.kind, p_channel_id: input.channel_id, p_role_id: input.role_id ?? null,
      p_announce_from: input.announce_from ?? null, p_time_zone: input.time_zone ?? null,
    })
    if (error) return discordFailure(error, 'setting a Discord destination')
    const after = await readDiscordSettings(session.supabase)
    if ('failure' in after) return after.failure
    return adminReply(after.settings)
  } catch (error) {
    console.error('Error in PUT /api/admin/discord/destinations:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
