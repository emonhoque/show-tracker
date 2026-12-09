import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/admin'
import { uuidParam } from '@/lib/api-schemas'
import { logStatisticsError } from '@/lib/statistics-read'
import { countSecretAwards, readSecretAwardRows } from '@/lib/secret-badge-awards'

// MAINT-19F: global revocation of one secret badge (MIG-048). Administrators only: requireAdmin() here, and the database
// function is executable by the secret key alone and also requires the audited actor (x-audit-actor, the signed-in
// administrator) to be an administrator. Revocation removes every award of the badge and its merchandise twin and
// archives it for good. The confirmation carries the counts the administrator saw; if they changed, nothing happens and
// the current counts come back so the confirmation can be shown again.

const revokeSchema = z.object({
  id: uuidParam,
  reason: z.string().trim().min(3).max(300),
  /** The badge name as typed by the administrator: a deliberate confirmation, checked here as well. */
  confirmation: z.string().trim().min(1).max(100),
  expected_awards: z.number().int().min(0),
  expected_members: z.number().int().min(0),
})

async function readTarget(supabase: ReturnType<typeof createSupabaseAdminClient>, id: string) {
  return supabase.from('secret_badge_definitions').select('id, key, name, revoked_at').eq('id', id).maybeSingle()
    .overrideTypes<{ id: string; key: string; name: string; revoked_at: string | null } | null, { merge: false }>()
}

async function currentCounts(supabase: ReturnType<typeof createSupabaseAdminClient>, key: string) {
  const rows = await readSecretAwardRows(supabase, [key])
  return rows ? countSecretAwards([key], rows).get(key)! : null
}

/**
 * GET /api/badges/admin/revocation?id= — the badge's current award and member counts, read when the confirmation opens.
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const parsedId = uuidParam.safeParse(request.nextUrl.searchParams.get('id'))
  if (!parsedId.success) return NextResponse.json({ error: 'Missing or invalid field: id' }, { status: 400 })
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })

  const { data: target, error } = await readTarget(supabase, parsedId.data)
  if (error) {
    logStatisticsError('read secret badge for revocation', error)
    return NextResponse.json({ error: 'Could not read the badge' }, { status: 500 })
  }
  if (!target) return NextResponse.json({ error: 'Badge not found' }, { status: 404 })
  const counts = await currentCounts(supabase, target.key)
  if (!counts) return NextResponse.json({ error: 'Could not count the awards of this badge' }, { status: 500 })
  return NextResponse.json({ id: target.id, name: target.name, revoked: target.revoked_at !== null, ...counts })
}

/**
 * POST /api/badges/admin/revocation — revoke a secret badge from every member.
 * Body: { id, reason, confirmation, expected_awards, expected_members }
 */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const parsed = revokeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Type the badge name and give a reason of at least 3 characters.' }, { status: 400 })
  }
  const { id, reason, confirmation, expected_awards, expected_members } = parsed.data
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })

  const { data: target, error: readError } = await readTarget(supabase, id)
  if (readError) {
    logStatisticsError('read secret badge for revocation', readError)
    return NextResponse.json({ error: 'Could not revoke the badge' }, { status: 500 })
  }
  if (!target) return NextResponse.json({ error: 'Badge not found' }, { status: 404 })
  if (confirmation.toLocaleLowerCase() !== target.name.trim().toLocaleLowerCase()) {
    return NextResponse.json({ error: 'The name you typed does not match this badge.' }, { status: 400 })
  }

  const { data, error } = await supabase.rpc('revoke_secret_badge', {
    p_id: id, p_reason: reason, p_expected_awards: expected_awards, p_expected_members: expected_members,
  })
  if (error) {
    if (error.code === 'PT409') {
      const counts = await currentCounts(supabase, target.key)
      return NextResponse.json({
        error: 'The number of awards changed since you opened this confirmation. Check the new numbers before revoking.',
        stale: true,
        ...(counts ?? {}),
      }, { status: 409 })
    }
    if (error.code === '42501') return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
    if (error.code === 'P0002') return NextResponse.json({ error: 'Badge not found' }, { status: 404 })
    if (error.code === '22023') return NextResponse.json({ error: 'Give a reason of 3 to 300 characters.' }, { status: 400 })
    logStatisticsError('revoke secret badge', error)
    return NextResponse.json({ error: 'Could not revoke the badge' }, { status: 500 })
  }

  const result = (data ?? {}) as { already_revoked?: boolean; awards?: number; members?: number; revoked_at?: string }
  return NextResponse.json({
    already_revoked: result.already_revoked === true,
    awards: result.awards ?? 0,
    members: result.members ?? 0,
    revoked_at: result.revoked_at ?? null,
  })
}
