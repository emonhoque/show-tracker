import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { BUCKET_LIST_MAX } from '@/lib/bucket-list'
import { readBucketList } from '@/lib/bucket-list.server'

// The artist bucket list (WS-G, FT-0140, D-19): the member's own, private list. Everything runs on the member's session, so row-level
// security (own rows only, no administrator exception) is the gate; there is no elevated client here.

const addSchema = z.object({ artist_id: uuidParam, alerts: z.boolean().optional() })

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const artist = request.nextUrl.searchParams.get('artist')
    const only = artist ? uuidParam.safeParse(artist) : null
    if (only && !only.success) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })
    const entries = await readBucketList(supabase, user.id, only?.data)
    return NextResponse.json({ entries, max: BUCKET_LIST_MAX }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/bucket-list:', error)
    return NextResponse.json({ error: 'Could not load your bucket list' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = addSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const { count } = await supabase.from('artist_bucket_list').select('artist_id', { count: 'exact', head: true }).eq('user_id', user.id)
    if ((count ?? 0) >= BUCKET_LIST_MAX) return NextResponse.json({ error: `Your bucket list is full (${BUCKET_LIST_MAX} artists).` }, { status: 409 })
    const { error } = await supabase.from('artist_bucket_list')
      .insert({ artist_id: parsed.data.artist_id, ...(parsed.data.alerts ? { alerts: true } : {}) })
    if (error && error.code !== '23505') {
      if (error.code === '23503') return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
      console.error('Error adding to the bucket list:', error)
      return NextResponse.json({ error: 'Could not add the artist' }, { status: 500 })
    }
    return NextResponse.json({ message: 'Added' }, { status: error ? 200 : 201 })
  } catch (error) {
    console.error('Error in POST /api/bucket-list:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
