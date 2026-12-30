import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getActiveMember } from '@/lib/active-member.server'
import { logStatisticsError } from '@/lib/statistics-read'
import { evaluateAndUnlockBadges } from '@/lib/badges'
import { claimNotifications } from '@/lib/achievements/notify'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

/**
 * POST /api/badges/evaluate — evaluates the signed-in member (never an id from the request) and returns their unseen
 * awards as one consolidated notification (MAINT-12 §9, §10). Home calls it once per tab window and the merch form
 * after a save. Rate limited per member on this server instance: a call inside the window skips the evaluation but
 * still delivers anything another trigger recorded meanwhile. The payload carries display fields only.
 */
const bodySchema = z.object({ origin: z.enum(['home', 'merch']).default('home') }).strict()

const WINDOW_MS = 20_000
const lastRun = new Map<string, number>()

export const POST = whileOn('badges', async function (request: NextRequest) {
  const { supabase, user } = await getActiveMember()
  if (!user) {
    return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const now = Date.now()
  const previous = lastRun.get(user.id) ?? 0
  if (now - previous >= WINDOW_MS) {
    lastRun.set(user.id, now)
    if (lastRun.size > 5000) {
      for (const [id, at] of lastRun) if (now - at >= WINDOW_MS) lastRun.delete(id)
    }
    try {
      await evaluateAndUnlockBadges(user.id, undefined, new Date(now), parsed.data.origin)
    } catch (error) {
      logStatisticsError('badge evaluation (evaluate endpoint)', error)
    }
  }

  const claim = await claimNotifications(supabase, { userId: user.id })
  const response = NextResponse.json({ items: claim.items })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
