import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { signInNotChecked } from '@/lib/auth/refusal'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { pointOf } from '@/lib/venue-guide'
import { normalizeCountryInput } from '@/lib/venue-region'
import { suggestVenueZone } from '@/lib/venue-time-zone.server'

// The time zone to offer in a venue form (V2.3.1), from what the form says and, for a venue that exists, its stored point. Members, as for adding a
// venue. Nothing is saved and no service is asked.
const bodySchema = z.strictObject({
  city: z.string().trim().max(100), region: z.string().trim().max(60).default(''), country: z.string().trim().max(64).default(''),
  venue_id: z.uuid().nullable().default(null),
})

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const { city, region, venue_id } = body.data
    const country = normalizeCountryInput(body.data.country)
    if (country === undefined) return NextResponse.json({ error: 'Choose a country from the list, or leave it empty.' }, { status: 400 })
    let point = null
    if (venue_id) {
      const { data, error } = await supabase.from('venues').select('latitude, longitude').eq('id', venue_id).maybeSingle<{ latitude: number | null; longitude: number | null }>()
      if (error) throw error
      point = pointOf(data)
    }
    return NextResponse.json({ suggestion: suggestVenueZone({ city, region: region || null, country }, point) }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in POST /api/venues/suggest-time-zone:', (error as { code?: string })?.code ?? 'unexpected')
    return NextResponse.json({ error: 'No time zone could be suggested. Choose one from the list.' }, { status: 500 })
  }
}
