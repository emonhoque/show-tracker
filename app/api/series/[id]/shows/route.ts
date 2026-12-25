import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { seriesShowIdsSchema } from '@/lib/series-schemas'
import { signInNotChecked } from '@/lib/auth/refusal'

/** Places existing shows in the series (replacing any series they had). Only `series_id` changes on those shows. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }
    const parsed = seriesShowIdsSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'Choose at least one show' }, { status: 400 })
    const ids = [...new Set(parsed.data.show_ids)]

    const { data, error } = await supabase.from('shows').update({ series_id: id.data }).in('id', ids).select('id')
    if (error?.code === '23503') return NextResponse.json({ error: 'Group not found' }, { status: 404 })
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not add shows to the group' }, { status: 500 })
    }
    if ((data?.length ?? 0) !== ids.length) {
      return NextResponse.json({ error: 'Some of those shows could not be added', added: data?.length ?? 0 }, { status: 409 })
    }
    return NextResponse.json({ added: ids.length }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
