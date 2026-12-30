import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { BUCKET_LIST_MAX } from '@/lib/bucket-list'
import { readBucketList } from '@/lib/bucket-list.server'
import { periodState } from '@/lib/goals'
import { readGoalRows, readGoals } from '@/lib/goals.server'
import { appDay } from '@/lib/show-calendar'
import { signInNotChecked } from '@/lib/auth/refusal'
import { hasFeature } from '@/lib/feature-access.server'
import { whileOn } from '@/lib/feature-gate.server'

// The artist bucket list (WS-G, FT-0140, D-19): the member's own, private list. Everything runs on the member's session, so row-level
// security (own rows only, no administrator exception) is the gate; there is no elevated client here.

const addSchema = z.object({ artist_id: uuidParam, alerts: z.boolean().optional(), /** Undo: when the artist was listed before. */ listed_at: z.iso.datetime({ offset: true }).optional() })

export const GET = whileOn('bucket_list', memberGet(async ({ supabase, user }, request: NextRequest) => {
  try {
    const artist = request.nextUrl.searchParams.get('artist')
    const only = artist ? uuidParam.safeParse(artist) : null
    if (only && !only.success) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })
    const [{ entries, earlier }, goals] = await Promise.all([readBucketList(supabase, user.id, only?.data), only ? [] : relatedGoals(supabase, user.id)])
    return NextResponse.json({ entries, earlier, goals, max: BUCKET_LIST_MAX }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/bucket-list:', error)
    return NextResponse.json({ error: 'Could not load your bucket list' }, { status: 500 })
  }
}))

/** The member's running goals about this list or one artist, for the list page. The list works without them, so a failed read only leaves them out. */
async function relatedGoals(supabase: Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase'], userId: string) {
  try {
    if (!await hasFeature(supabase, 'goals')) return []
    const now = new Date()
    const rows = (await readGoalRows(supabase, userId)).filter((goal) => (goal.kind === 'bucket_list' || goal.kind === 'artist') && periodState(goal, appDay(now)) === 'active')
    return (await readGoals(supabase, userId, now, rows)).filter((goal) => !goal.reached)
      .map(({ id, kind, artist_id, target, current }) => ({ id, kind, artist_id, target, current }))
  } catch (error) {
    console.error('Error reading the goals beside the bucket list:', error)
    return []
  }
}

export const POST = whileOn('bucket_list', async function (request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = addSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    // An artist already on the list: one the member has seen since is listed again, and that night stays in Seen (MIG-107). The
    // database closes the earlier listing and starts the new one together; anything else changes nothing.
    const { data: own, error: ownError } = await supabase.from('artist_bucket_list').select('artist_id').eq('user_id', user.id).eq('artist_id', parsed.data.artist_id).maybeSingle()
    if (ownError) { console.error('Error reading the bucket list entry:', ownError); return NextResponse.json({ error: 'Could not add the artist' }, { status: 500 }) }
    if (own) {
      const [entry] = (await readBucketList(supabase, user.id, parsed.data.artist_id)).entries
      if (!entry?.completed_at) return NextResponse.json({ message: 'Added' })
      const { data: again, error } = await supabase.rpc('relist_bucket_artist', { p_artist_id: parsed.data.artist_id })
      if (error) { console.error('Error listing the artist again:', error); return NextResponse.json({ error: 'Could not add the artist' }, { status: 500 }) }
      return NextResponse.json({ message: 'Added', again: again === true }, { status: again === true ? 201 : 200 })
    }
    const full = () => NextResponse.json({ error: `Your bucket list is full (${BUCKET_LIST_MAX} artists).` }, { status: 409 })
    const { count, error: countError } = await supabase.from('artist_bucket_list').select('artist_id', { count: 'exact', head: true }).eq('user_id', user.id)
    if (countError) { console.error('Error counting the bucket list:', countError); return NextResponse.json({ error: 'Could not add the artist' }, { status: 500 }) }
    if ((count ?? 0) >= BUCKET_LIST_MAX) return full()
    // Undo of a removal: the entry comes back as it was, with the day it was listed (MIG-129).
    if (parsed.data.listed_at) {
      const { error } = await supabase.rpc('restore_bucket_artist', { p_artist_id: parsed.data.artist_id, p_listed_at: parsed.data.listed_at, p_alerts: parsed.data.alerts ?? false })
      if (!error) return NextResponse.json({ message: 'Added' }, { status: 201 })
      if (error.code === '23514') return full()
      console.error('Error putting an artist back on the bucket list:', error)
      return NextResponse.json({ error: 'Could not add the artist' }, { status: 500 })
    }
    const { error } = await supabase.from('artist_bucket_list')
      .insert({ artist_id: parsed.data.artist_id, ...(parsed.data.alerts ? { alerts: true } : {}) })
    if (error && error.code !== '23505') {
      // The database holds the limit too (MIG-110), for additions made at the same moment.
      if (error.code === '23514') return full()
      if (error.code === '23503') return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
      console.error('Error adding to the bucket list:', error)
      return NextResponse.json({ error: 'Could not add the artist' }, { status: 500 })
    }
    return NextResponse.json({ message: 'Added' }, { status: error ? 200 : 201 })
  } catch (error) {
    console.error('Error in POST /api/bucket-list:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
