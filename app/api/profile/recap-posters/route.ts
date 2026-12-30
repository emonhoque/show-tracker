import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { keptPosters } from '@/lib/artwork/recap/selection'
import { whileOn } from '@/lib/feature-gate.server'

// The posters the signed-in member chose for the Poster Wall of one Recap (FT-0400): their own preferences row only (owner-only by RLS).
// A show is named by its id and nothing is said about it here; the page keeps only those that are in the member's own Recap.

const recapName = z.string().regex(/^(all|[12]\d{3})$/)
const shows = z.array(z.uuid()).max(60)
const putSchema = z.strictObject({ choice: z.strictObject({ order: shows.min(1), left: shows, all: z.boolean() }).nullable() })
const PRIVATE = { headers: { 'Cache-Control': 'private, no-store' } }

async function asked(request: Request) {
  const recap = recapName.safeParse(new URL(request.url).searchParams.get('recap'))
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return { refusal: signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!recap.success) return { refusal: NextResponse.json({ error: 'Choose a Recap.' }, { status: 400 }) }
  return { supabase, user, recap: recap.data }
}

export const GET = whileOn('recap', async function (request: Request) {
  const { refusal, supabase, user, recap } = await asked(request)
  if (refusal) return refusal
  const { data, error } = await supabase.from('member_preferences').select('recap_posters').eq('user_id', user.id).maybeSingle()
  if (error) {
    console.error('Error reading the posters of a Recap:', error)
    return NextResponse.json({ error: 'Your posters could not be read.' }, { status: 503 })
  }
  return NextResponse.json({ choice: keptPosters((data?.recap_posters as Record<string, unknown> | null)?.[recap]) }, PRIVATE)
})

export const PUT = whileOn('recap', async function (request: Request) {
  const { refusal, supabase, recap } = await asked(request)
  if (refusal) return refusal
  const parsed = putSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid choice.' }, { status: 400 })
  const { error } = await supabase.rpc('set_my_recap_posters', { p_recap: recap, p_choice: parsed.data.choice })
  if (error) {
    console.error('Error saving the posters of a Recap:', error)
    return NextResponse.json({ error: 'Your posters could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ choice: parsed.data.choice }, PRIVATE)
})
