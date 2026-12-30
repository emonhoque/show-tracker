import { NextRequest, NextResponse } from 'next/server'
import { goalBody } from '@/lib/goal-schema'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { GOAL_MAX } from '@/lib/goals'
import { readGoalPage } from '@/lib/goals.server'
import { ensureSpotifyArtist } from '@/lib/spotify-identity.server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// Personal concert goals (WS-J, FT-0201): the member's own, private goals. Everything runs on the member's session, so row-level
// security (own rows only, no administrator exception) is the gate; there is no elevated client here. Progress is computed per read.
// An artist picked from Spotify is found or added last, once the goal itself is known to be valid (lib/spotify-identity.server.ts).

export const GET = whileOn('goals', memberGet(async ({ supabase, user }) => {
  try {
    const page = await readGoalPage(supabase, user.id, new Date())
    return NextResponse.json({ ...page, max: GOAL_MAX }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/goals:', error)
    return NextResponse.json({ error: 'Could not load your goals' }, { status: 500 })
  }
}))

export const POST = whileOn('goals', async function (request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = goalBody.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const { count } = await supabase.from('member_goals').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
    if ((count ?? 0) >= GOAL_MAX) return NextResponse.json({ error: `You can keep at most ${GOAL_MAX} goals.` }, { status: 409 })
    const { kind, target, spotify_artist_id, decision, period_kind, period_start, period_end } = parsed.data
    const picked = spotify_artist_id ? await ensureSpotifyArtist(spotify_artist_id, decision) : null
    if (picked && !picked.ok) return NextResponse.json(picked.body, { status: picked.status })
    const artist_id = picked ? picked.id : parsed.data.artist_id
    const { data, error } = await supabase.from('member_goals')
      .insert({ kind, target, artist_id: artist_id ?? null, period_kind, period_start: period_start ?? null, period_end: period_end ?? null })
      .select('id').single()
    if (error) {
      await picked?.undo()
      if (error.code === '23505') return NextResponse.json({ error: 'You already have this goal for that period.' }, { status: 409 })
      if (error.code === '23503') return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
      if (error.code === '23514') return NextResponse.json({ error: 'That goal is not valid.' }, { status: 400 })
      console.error('Error adding a goal:', error)
      return NextResponse.json({ error: 'Could not add the goal' }, { status: 500 })
    }
    return NextResponse.json({ id: data.id }, { status: 201 })
  } catch (error) {
    console.error('Error in POST /api/goals:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
