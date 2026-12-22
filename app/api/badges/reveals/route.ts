import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getActiveMember } from '@/lib/active-member.server'
import { completeReveals } from '@/lib/achievements/notify'

/**
 * POST /api/badges/reveals: the signed-in member has seen these awards revealed on the Badges page, so they are not
 * revealed again on any device. Only their own list is touched, and it can only get shorter (MIG-106).
 */
const bodySchema = z.object({ ids: z.array(z.string().min(1).max(120)).min(1).max(500) }).strict()

export async function POST(request: NextRequest) {
  const { supabase, user } = await getActiveMember()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const saved = await completeReveals(supabase, parsed.data.ids)
  return NextResponse.json(saved ? { ok: true } : { error: 'Could not be saved' },
    { status: saved ? 200 : 500, headers: { 'Cache-Control': 'private, no-store' } })
}
