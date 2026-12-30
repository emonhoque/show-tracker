import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getActiveMember } from '@/lib/active-member.server'
import { completeReveals } from '@/lib/achievements/notify'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

/**
 * POST /api/badges/reveals: the signed-in member has seen these awards revealed on the Badges page, so they are not
 * revealed again on any device. Only their own list is touched, and it can only get shorter (MIG-106).
 */
const bodySchema = z.object({ ids: z.array(z.string().min(1).max(120)).min(1).max(500) }).strict()

export const POST = whileOn('badges', async function (request: NextRequest) {
  const { supabase, user } = await getActiveMember()
  if (!user) {
    return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const saved = await completeReveals(supabase, parsed.data.ids)
  return NextResponse.json(saved ? { ok: true } : { error: 'Could not be saved' },
    { status: saved ? 200 : 500, headers: { 'Cache-Control': 'private, no-store' } })
})
