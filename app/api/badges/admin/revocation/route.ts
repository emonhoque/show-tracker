import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { logStatisticsError } from '@/lib/statistics-read'

// MAINT-19F: global revocation of one secret badge (MIG-048), for full administrators and whoever holds badges.revoke, on their own session (MIG-157).
// Revocation removes every award of the badge and its merchandise twin and archives it for good. The confirmation carries the counts the person saw; if
// they changed, nothing happens and the current counts come back so the confirmation can be shown again.

const revokeSchema = z.object({
  id: uuidParam,
  reason: z.string().trim().min(3).max(300),
  /** The badge name as typed by the administrator: a deliberate confirmation, checked here as well. */
  confirmation: z.string().trim().min(1).max(100),
  expected_awards: z.number().int().min(0),
  expected_members: z.number().int().min(0),
})

interface Target { id: string; name: string; revoked_at: string | null; awards: number; members: number }

/** The badge as it is now, with its counts. Undefined when there is none; an error is thrown. */
async function readTarget(supabase: SupabaseClient, id: string): Promise<Target | undefined> {
  const { data, error } = await supabase.rpc('admin_secret_badges')
  if (error) throw error
  return (data as Target[]).find((badge) => badge.id === id)
}

/** GET /api/badges/admin/revocation?id=: the badge's current award and member counts, read when the confirmation opens. */
export async function GET(request: NextRequest) {
  const allowed = await permissionSession('badges.revoke')
  if (!allowed.ok) return allowed.response
  const parsedId = uuidParam.safeParse(request.nextUrl.searchParams.get('id'))
  if (!parsedId.success) return adminReply({ error: 'Missing or invalid field: id' }, 400)
  try {
    const target = await readTarget(allowed.supabase, parsedId.data)
    if (!target) return adminReply({ error: 'Badge not found' }, 404)
    return adminReply({ id: target.id, name: target.name, revoked: target.revoked_at !== null, awards: target.awards, members: target.members })
  } catch (error) {
    logStatisticsError('read secret badge for revocation', error as { message?: string })
    return adminReply({ error: 'Could not read the badge' }, 500)
  }
}

/** POST /api/badges/admin/revocation: revoke a secret badge from every member. Body: { id, reason, confirmation, expected_awards, expected_members } */
export async function POST(request: NextRequest) {
  const allowed = await permissionSession('badges.revoke')
  if (!allowed.ok) return allowed.response
  const parsed = revokeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return adminReply({ error: 'Type the badge name and give a reason of at least 3 characters.' }, 400)
  const { id, reason, confirmation, expected_awards, expected_members } = parsed.data

  let target: Target | undefined
  try {
    target = await readTarget(allowed.supabase, id)
  } catch (error) {
    logStatisticsError('read secret badge for revocation', error as { message?: string })
    return adminReply({ error: 'Could not revoke the badge' }, 500)
  }
  if (!target) return adminReply({ error: 'Badge not found' }, 404)
  if (confirmation.toLocaleLowerCase() !== target.name.trim().toLocaleLowerCase()) return adminReply({ error: 'The name you typed does not match this badge.' }, 400)

  const { data, error } = await allowed.supabase.rpc('revoke_secret_badge', {
    p_id: id, p_reason: reason, p_expected_awards: expected_awards, p_expected_members: expected_members,
  })
  if (error) {
    if (error.code === 'PT409') {
      const now = await readTarget(allowed.supabase, id).catch(() => undefined)
      return adminReply({
        error: 'The number of awards changed since you opened this confirmation. Check the new numbers before revoking.',
        stale: true,
        ...(now ? { awards: now.awards, members: now.members } : {}),
      }, 409)
    }
    if (error.code === '42501') return adminReply({ error: 'You no longer have the permission for this.' }, 403)
    if (error.code === 'P0002') return adminReply({ error: 'Badge not found' }, 404)
    if (error.code === '22023') return adminReply({ error: 'Give a reason of 3 to 300 characters.' }, 400)
    logStatisticsError('revoke secret badge', error)
    return adminReply({ error: 'Could not revoke the badge' }, 500)
  }

  const result = (data ?? {}) as { already_revoked?: boolean; awards?: number; members?: number; revoked_at?: string }
  return adminReply({
    already_revoked: result.already_revoked === true,
    awards: result.awards ?? 0,
    members: result.members ?? 0,
    revoked_at: result.revoked_at ?? null,
  })
}
