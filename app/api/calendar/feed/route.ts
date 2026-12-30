import { NextResponse, type NextRequest } from 'next/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { serializeCalendar } from '@/lib/calendar'
import { calendarBearerToken, calendarTokenHash } from '@/lib/calendar-credential'
import { calendarFeedBaseUrl, calendarFeedOptions, feedShowToEvent, type FeedShow } from '@/lib/calendar-feed'

// The personal Going calendar feed (FT-0053, B-85). Called by the calendar gateway (gateway/calendar-feed), never by a
// browser: a calendar application cannot sign in, so the member's credential travels in the Authorization header that the
// gateway builds from the subscription URL. It is accepted from that header ALONE. A credential in this route's own URL
// would be written to the hosting platform's request logs, so this route has no such form and the application never
// issues one. Nothing here logs the request, its headers or the credential.
//
// There is no session: the proxy lets this exact path through, the credential is checked in the database against a stored
// SHA-256 digest, and only the restricted projection of public.calendar_feed_events is read. The secret-key client is
// used for that one function and nothing else (it is executable by service_role alone).

export const dynamic = 'force-dynamic'

// Private to the member, never stored by any cache, never indexed, never sent on as a referrer.
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Vary': 'Authorization',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
}

export async function GET(request: NextRequest) {
  // Demo Mode connects nothing outside the visitor's own copy (AGENT-RULES, public demo compatibility).
  if (isDemoMode()) return new NextResponse(null, { status: 404, headers })

  // The one switch for the whole feature: without CALENDAR_FEED_BASE_URL (the gateway's address) no subscription is on offer
  // and the feed answers nobody, even a credential issued earlier.
  if (!calendarFeedBaseUrl(request.headers.get('host') ?? request.nextUrl.host)) return new NextResponse(null, { status: 404, headers })

  const token = calendarBearerToken(request.headers.get('authorization'))
  if (!token) {
    return new NextResponse(null, { status: 401, headers: { ...headers, 'WWW-Authenticate': 'Bearer realm="Show Tracker Calendar"' } })
  }

  try {
    const { data, error } = await createSupabaseAdminClient().rpc('calendar_feed_events', { p_token_hash: calendarTokenHash(token) })
    if (error) throw new Error('Calendar feed read failed')
    // Unknown, replaced and revoked credentials, and inactive accounts, all answer alike.
    if (data === null) return new NextResponse(null, { status: 404, headers })
    // Subscriptions are off for this member (Access Management). "Not now" keeps what their calendar has; an empty or missing calendar would take it away.
    if ((data as { off?: unknown }).off === true) return new NextResponse(null, { status: 503, headers: { ...headers, 'Retry-After': '3600' } })
    if (!Array.isArray(data)) throw new Error('Calendar feed read failed')

    const origin = request.nextUrl.origin
    const events = (data as FeedShow[]).flatMap((show) => feedShowToEvent(show, origin) ?? [])
    return new NextResponse(serializeCalendar(events, new Date(), calendarFeedOptions), {
      headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="show-tracker-going.ics"' },
    })
  } catch {
    // A fixed message: neither the error nor the request is written, so no credential can reach a log.
    console.error('Calendar feed failed')
    return new NextResponse(null, { status: 500, headers })
  }
}
