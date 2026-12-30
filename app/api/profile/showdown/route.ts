import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'
import { ANSWER_LIMIT, KEY_PATTERN, ROUND_MAX, SHOWDOWN_CATEGORIES } from '@/lib/showdown/state'
import { whileOn } from '@/lib/feature-gate.server'

// The signed-in member's own Showdown (FT-0394), "Help me choose" in the Hall of Fame editor: their saved answers, and the save of one category. What is
// compared comes from the editor. Everything runs on the member's session and their own preferences row (owner-only by row-level security);
// the answers are never shown to anyone else.

const PRIVATE = { headers: { 'Cache-Control': 'private, no-store' } }
const key = z.string().regex(KEY_PATTERN)
const stored = z.strictObject({
  a: z.array(z.tuple([key, key, z.enum(['f', 's', 't'])]).refine(([first, second]) => first !== second)).max(ANSWER_LIMIT),
  r: z.number().int().min(0).max(ANSWER_LIMIT),
  l: z.number().int().min(1).max(ROUND_MAX),
  s: z.number().int().min(-2147483648).max(2147483647),
  p: z.union([z.literal('all'), z.number().int().min(1900).max(2999)]),
}).refine((value) => value.r <= value.a.length)
const putSchema = z.strictObject({ category: z.enum(SHOWDOWN_CATEGORIES), state: stored.nullable() })

export const GET = whileOn('help_me_choose', memberGet(async ({ supabase, user }) => {
  const { data, error } = await supabase.from('member_preferences').select('showdown').eq('user_id', user.id).maybeSingle()
  if (error) {
    console.error('Error reading Showdown:', error)
    return NextResponse.json({ error: 'Your answers could not be loaded.' }, { status: 503 })
  }
  return NextResponse.json({ saved: data?.showdown ?? {} }, PRIVATE)
}))

export const PUT = whileOn('help_me_choose', async function (request: NextRequest) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = putSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid answers.' }, { status: 400 })
  const { data, error } = await supabase.rpc('set_my_showdown', { p_category: parsed.data.category, p_state: parsed.data.state })
  if (error) {
    if (error.code === '22023') return NextResponse.json({ error: 'Invalid answers.' }, { status: 400 })
    console.error('Error saving Showdown:', error)
    return NextResponse.json({ error: 'Your answers could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ state: data ?? null }, PRIVATE)
})
