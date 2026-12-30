import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// One bucket list entry (WS-G): turn its alerts on or off, or remove it. Own rows only, enforced by row-level security.

const patchSchema = z.object({ alerts: z.boolean() })

async function readId(params: Promise<{ artistId: string }>) {
  const parsed = uuidParam.safeParse((await params).artistId)
  return parsed.success ? parsed.data : null
}

export const PATCH = whileOn('bucket_list', async function (request: NextRequest, { params }: { params: Promise<{ artistId: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const { data, error } = await supabase.from('artist_bucket_list').update({ alerts: body.data.alerts }).eq('artist_id', id).eq('user_id', user.id).select('artist_id')
    if (error) { console.error('Error updating the bucket list:', error); return NextResponse.json({ error: 'Could not save the change' }, { status: 500 }) }
    if (!data?.length) return NextResponse.json({ error: 'Not on your bucket list' }, { status: 404 })
    return NextResponse.json({ alerts: body.data.alerts })
  } catch (error) {
    console.error('Error in PATCH /api/bucket-list/[artistId]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export const DELETE = whileOn('bucket_list', async function (_request: NextRequest, { params }: { params: Promise<{ artistId: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })
    const { error } = await supabase.from('artist_bucket_list').delete().eq('artist_id', id).eq('user_id', user.id)
    if (error) { console.error('Error removing from the bucket list:', error); return NextResponse.json({ error: 'Could not remove the artist' }, { status: 500 }) }
    return NextResponse.json({ message: 'Removed' })
  } catch (error) {
    console.error('Error in DELETE /api/bucket-list/[artistId]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
