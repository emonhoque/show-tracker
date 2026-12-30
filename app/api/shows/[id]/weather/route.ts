import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { signInNotChecked } from '@/lib/auth/refusal'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { readShowWeather, type ShowForWeather } from '@/lib/weather/read.server'
import { whileOn } from '@/lib/feature-gate.server'

/**
 * GET /api/shows/[id]/weather: the forecast for the hours of an upcoming show (FT-0393), or `{ weather: null }`
 * whenever there is none: too far away, begun, an unknown place, the service down. The show is read through the member's own session, so
 * row-level security decides which ones exist, and the place comes from its venue: a caller names a show, never a place or an address.
 */
export const GET = whileOn('weather', async function (_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    // It calls another service, so the session is checked first (lib/supabase/member-get.ts).
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const { data, error } = await supabase.from('shows')
      .select('date_time, lifecycle_status, time_local, place:venues(city, region, country, time_zone), schedule:show_schedule_items(kind, starts_at, ends_at)')
      .eq('id', showId.data).maybeSingle()
    if (error) {
      console.error('Show weather: the show could not be read:', error.code)
      return reply({ error: 'Could not load the weather' }, 500)
    }
    if (!data) return reply({ error: 'Show not found' }, 404)
    if (data.lifecycle_status) return reply({ weather: null })
    return reply({ weather: await readShowWeather(data as unknown as ShowForWeather) })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
})

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
