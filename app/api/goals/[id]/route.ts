import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { goalBody } from '@/lib/goal-schema'
import { readGoalRows, readGoals } from '@/lib/goals.server'
import { ensureSpotifyArtist } from '@/lib/spotify-identity.server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// Editing and removing one of the member's own goals (WS-J). Row-level security limits both to the member's own rows.
// An edit is checked against the new definition: a goal that is reached after the edit keeps whatever celebration state it had (so
// lowering a target never celebrates twice), a goal that is no longer reached has its claimed celebration cleared, so that reaching it
// again is celebrated once more. The database allows that clearing only in the same update that changes what the goal counts.
export const PATCH = whileOn('goals', async function (request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid goal ID' }, { status: 400 })
    const parsed = goalBody.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const current = (await readGoalRows(supabase, user.id)).find((row) => row.id === id.data)
    if (!current) return NextResponse.json({ error: 'Goal not found' }, { status: 404 })
    const picked = parsed.data.spotify_artist_id ? await ensureSpotifyArtist(parsed.data.spotify_artist_id, parsed.data.decision) : null
    if (picked && !picked.ok) return NextResponse.json(picked.body, { status: picked.status })
    const artistId = picked ? picked.id : parsed.data.artist_id ?? null
    const next = { kind: parsed.data.kind, target: parsed.data.target, artist_id: artistId, period_kind: parsed.data.period_kind, period_start: parsed.data.period_start ?? null, period_end: parsed.data.period_end ?? null }
    const changed = (Object.keys(next) as Array<keyof typeof next>).some((key) => next[key] !== current[key])
    if (!changed) return NextResponse.json({ id: current.id })
    const [view] = await readGoals(supabase, user.id, new Date(), [{ ...current, ...next }])
    const { data, error } = await supabase.from('member_goals')
      .update(view?.reached || !current.celebrated_at ? next : { ...next, celebrated_at: null })
      .eq('id', id.data).eq('user_id', user.id).select('id')
    if (error || !data?.length) await picked?.undo()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'You already have this goal for that period.' }, { status: 409 })
      if (error.code === '23503') return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
      if (error.code === '23514') return NextResponse.json({ error: 'That goal is not valid.' }, { status: 400 })
      console.error('Error editing a goal:', error)
      return NextResponse.json({ error: 'Could not save the goal' }, { status: 500 })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Goal not found' }, { status: 404 })
    return NextResponse.json({ id: id.data })
  } catch (error) {
    console.error('Error in PATCH /api/goals/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

// Removing one of the member's own goals.
export const DELETE = whileOn('goals', async function (_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid goal ID' }, { status: 400 })
    const { data, error } = await supabase.from('member_goals').delete().eq('id', id.data).eq('user_id', user.id).select('id')
    if (error) {
      console.error('Error removing a goal:', error)
      return NextResponse.json({ error: 'Could not remove the goal' }, { status: 500 })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Goal not found' }, { status: 404 })
    return NextResponse.json({ message: 'Removed' })
  } catch (error) {
    console.error('Error in DELETE /api/goals/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
