import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { demoRestriction } from '@/lib/demo/restrictions'
import { calendarTokenHash, newCalendarToken } from '@/lib/calendar-credential'
import { calendarFeedBaseUrl, calendarFeedUrl } from '@/lib/calendar-feed'
import { isSameOriginRequest } from '@/lib/calendar-feed.server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { featureStateFor } from '@/lib/feature-access.server'
import { whileOn } from '@/lib/feature-gate.server'

// A member's own calendar subscription controls (FT-0053): status, issue or replace, revoke. The credential is made here,
// returned once in the response to the member who asked, and never stored: the database keeps only its digest. The member
// is always the session's, never a request value. Responses are never cached.

const noStore = { 'Cache-Control': 'private, no-store' }

const statusSchema = z.object({
  active: z.boolean(),
  created_at: z.string().optional(),
  last_fetched_at: z.string().nullable().optional(),
})

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: noStore })
}

async function manage(request: NextRequest, action: 'status' | 'rotate' | 'revoke') {
  const demo = demoRestriction('calendarFeed')
  if (demo) return demo
  if (action !== 'status' && !isSameOriginRequest(request)) return fail(403, 'Request origin is not allowed')

  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? fail(401, 'Unauthorized')

  // Without a configured gateway no subscription URL can be made safely, so none is issued (see lib/calendar-feed.ts).
  const base = calendarFeedBaseUrl(request.headers.get('host') ?? request.nextUrl.host)
  if (action === 'rotate' && !base) return fail(503, 'Calendar subscriptions are not available yet.')

  const token = action === 'rotate' ? newCalendarToken() : null
  const { data, error } = action === 'status' ? await supabase.rpc('get_my_calendar_feed')
    : action === 'rotate' ? await supabase.rpc('rotate_my_calendar_feed', { p_token_hash: calendarTokenHash(token!) })
    : await supabase.rpc('revoke_my_calendar_feed')
  if (error?.code === '42501') return fail(403, 'Membership required')
  const parsed = statusSchema.safeParse(data)
  if (error || !parsed.success) {
    console.error('Calendar subscription settings failed')
    return fail(503, 'Your calendar subscription could not be updated. Try again.')
  }

  // While the feature is off a link can still be turned off, and no calendar gets an answer that would empty it (app/api/calendar/feed).
  const on = (await featureStateFor(supabase, 'calendar_feed')) !== 'off'
  return NextResponse.json({
    available: on && base !== null,
    active: parsed.data.active,
    created_at: parsed.data.created_at ?? null,
    last_fetched_at: parsed.data.last_fetched_at ?? null,
    // The URL exists only in the response to the request that issued it.
    ...(token && base ? { url: calendarFeedUrl(base, token) } : {}),
  }, { headers: noStore })
}

export const GET = (request: NextRequest) => manage(request, 'status')
export const POST = whileOn('calendar_feed', (request: NextRequest) => manage(request, 'rotate'))
export const DELETE = (request: NextRequest) => manage(request, 'revoke')
