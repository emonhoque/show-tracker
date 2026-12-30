import 'server-only'

import { z } from 'zod'
import type { createSupabaseServerClient } from '@/lib/supabase/server'
import { conditionSchema } from '@/lib/accounts/appeals'
import { trustedAvatarUrl } from '@/lib/avatar-url'

export const memberPageSize = 25

const memberPage = z.object({
  members: z.array(z.object({
    id: z.uuid(),
    display_name: z.string(),
    username: z.string().nullable(),
    // FT-0031. Members can set their own avatar_url, so it passes the same trust check as every other member photo. A database that
    // predates MIG 20261219120000 returns none: initials show.
    avatar_url: z.string().nullish().transform((value) => trustedAvatarUrl(value)),
    is_self: z.boolean(),
    joined_at: z.iso.datetime({ offset: true }),
    last_sign_in_at: z.iso.datetime({ offset: true }).nullable(),
    email_verified: z.boolean(),
    is_admin: z.boolean(),
    providers: z.array(z.enum(['email', 'google', 'discord'])),
    /** Suspended, scheduled to be deleted, or joined to another account; null for an active one. */
    condition: conditionSchema.nullish().transform((value) => value ?? null),
  })),
  has_more: z.boolean(),
})

export type MemberPage = z.infer<typeof memberPage>

export async function getMemberPage(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  page: number,
): Promise<MemberPage | null> {
  const { data, error } = await supabase.rpc('list_registration_members', { p_offset: (page - 1) * memberPageSize })
  const result = memberPage.safeParse(data)
  return !error && result.success ? result.data : null
}
