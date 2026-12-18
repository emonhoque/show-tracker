import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { adminReply } from '@/lib/admin-session.server'
import { parseDiscordSettings, type DiscordSettings } from '@/lib/discord-admin'

// FT-0317: what the Discord administration routes share. Every route runs on the administrator's own session: the
// admin_discord_* database functions check the administrator again and are the only way to read or change the
// configuration. Nothing here uses the secret-key client, and no error text from the database reaches the answer except
// the fixed validation messages below.

/** The database's own validation messages, in words for the administrator. Anything else is not repeated. */
const VALIDATION: Record<string, string> = {
  'Invalid server': 'The server id is not valid. It is 15 to 25 digits.',
  'Invalid destination': 'That destination is not valid. Check the channel and role ids, the date and the time zone.',
  'Invalid time zone': 'That time zone is not recognised. Use a name such as America/New_York.',
  'Releases are announced from today or later': 'The release boundary can be today or later, or the date already saved.',
  'Invalid filter': 'That filter is not valid.',
}

export function discordFailure(error: { code?: string; message?: string }, what: string) {
  if (error.code === '42501') return adminReply({ error: 'Only administrators can manage Discord.' }, 403)
  if (error.code === '22023') return adminReply({ error: VALIDATION[error.message ?? ''] ?? 'Check the values and try again.' }, 400)
  console.error(`Error ${what}:`, error.code ?? 'unexpected')
  return adminReply({ error: 'Something went wrong. Try again.' }, 500)
}

export const confirmationRequired = (what: string) =>
  adminReply({ error: `Changing ${what} changes where announcements go. Confirm the change to save it.`, confirmation_required: true }, 409)

/** The settings as the page uses them, or the failure to answer with. */
export async function readDiscordSettings(supabase: SupabaseClient): Promise<{ settings: DiscordSettings } | { failure: Response }> {
  const { data, error } = await supabase.rpc('admin_discord_settings')
  if (error) return { failure: discordFailure(error, 'reading the Discord settings') }
  const settings = parseDiscordSettings(data, process.env.VERCEL_ENV || 'local')
  if (!settings) {
    console.error('Error reading the Discord settings: unexpected answer')
    return { failure: adminReply({ error: 'Something went wrong. Try again.' }, 500) }
  }
  return { settings }
}

export const firstIssue = (error: { issues: ReadonlyArray<{ message: string }> }) => error.issues[0]?.message ?? 'Check the values and try again.'
