import 'server-only'

import { z } from 'zod'
import { formatInvitationDay, inviterLabel } from '@/lib/email/invitation'
import { invitationTokenSchema } from '@/lib/auth/registration'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/** What became of an invitation link. `pending`: it created an account whose address was never confirmed. */
export type InvitationState = 'valid' | 'expired' | 'used' | 'pending' | 'revoked' | 'invalid'

export type Invitation =
  | { state: 'invalid' }
  /** `openUntil` as people say it: "Saturday, December 19". */
  | { state: Exclude<InvitationState, 'invalid'>; inviter: string | null; email: string; openUntil: string }

const row = z.union([
  z.object({ state: z.literal('invalid') }).transform(({ state }) => ({ state })),
  z.object({ state: z.enum(['valid', 'expired', 'used', 'pending', 'revoked']), inviter: z.string().nullable(), email: z.string(), expires_at: z.string() })
    .transform((value) => ({ state: value.state, inviter: inviterLabel(value.inviter), email: value.email, openUntil: formatInvitationDay(new Date(value.expires_at)) })),
])

/**
 * What the invitation page may say about the link it was opened with (MIG-108). It explains and never decides: the database's own
 * registration rules do, at sign-up. Null when it could not be read, and the page then shows its ordinary form.
 */
export async function readInvitation(token: string): Promise<Invitation | null> {
  if (!invitationTokenSchema.safeParse(token).success) return { state: 'invalid' }
  try {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('invitation_preview', { p_token: token })
    const read = row.safeParse(Array.isArray(data) ? data[0] : data)
    if (!error && read.success) return read.data
    console.error('Reading an invitation failed:', error?.code ?? 'unexpected answer')
  } catch {
    console.error('Reading an invitation failed: unreachable')
  }
  return null
}
