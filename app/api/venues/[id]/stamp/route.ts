import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

// Choosing a venue's Passport stamp design (FT-0382, MIG-117). Administrators only: the database function checks it, this route only
// validates the request and translates the answer. A design another venue has is swapped with that venue, which the request names.
const bodySchema = z.strictObject({ design: z.number().int().min(1).max(32767), swap_with: uuidParam.nullable() })

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: 'Choose one of the stamps.' }, { status: 400 })
    const { data, error } = await supabase.rpc('set_venue_stamp', { p_venue_id: id.data, p_design: body.data.design, p_swap_with: body.data.swap_with })
    if (error) {
      if (error.code === '42501') return NextResponse.json({ error: 'Only an administrator can choose a venue stamp.' }, { status: 403 })
      if (error.code === '22023') return NextResponse.json({ error: 'Choose one of the stamps.' }, { status: 400 })
      console.error('Error setting venue stamp:', error.code)
      return NextResponse.json({ error: 'Could not save the stamp.' }, { status: 500 })
    }
    if (data?.status === 'not_found') return NextResponse.json({ error: 'Venue not found' }, { status: 404 })
    if (data?.status === 'changed') return NextResponse.json({ error: 'The stamps were changed in the meantime. Choose the stamp again.' }, { status: 409 })
    return NextResponse.json({ stamp_design: data?.stamp_design ?? body.data.design })
  } catch (error) {
    console.error('Error in PUT /api/venues/[id]/stamp:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
