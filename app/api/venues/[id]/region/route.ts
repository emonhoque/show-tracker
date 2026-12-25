import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

// Setting a venue's region and country (WS-J, FT-0202, MIG-094). Administrators only: the database function checks it, this route only
// validates the request and translates the answer. Both empty clears them (the venue is then "region not set").
const bodySchema = z.strictObject({
  region: z.union([z.string().trim().max(60), z.null()]),
  country: z.union([z.string().trim().regex(/^[A-Za-z]{2}$/, 'Choose a country.'), z.literal(''), z.null()]),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const { data, error } = await supabase.rpc('set_venue_region', { p_venue_id: id.data, p_region: body.data.region ?? '', p_country: body.data.country ?? '' })
    if (error) {
      if (error.code === '42501') return NextResponse.json({ error: 'Only an administrator can set a venue region.' }, { status: 403 })
      if (error.code === '22023') return NextResponse.json({ error: 'Choose a country as well as a region.' }, { status: 400 })
      console.error('Error setting venue region:', error.code)
      return NextResponse.json({ error: 'Could not save the region.' }, { status: 500 })
    }
    if (data?.status === 'not_found') return NextResponse.json({ error: 'Venue not found' }, { status: 404 })
    return NextResponse.json({ region: data?.region ?? null, country: data?.country ?? null })
  } catch (error) {
    console.error('Error in PUT /api/venues/[id]/region:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
