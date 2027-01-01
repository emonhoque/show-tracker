// Demo Mode only (TD-01b): operations the public demo deliberately does not perform, refused on the server with a
// message the application shows as it is. Outside Demo Mode every check returns null and the route continues unchanged.
import { NextResponse } from 'next/server'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { DEMO_ARTWORK_PATH } from '@/lib/demo/presentation'

export const DEMO_RESTRICTIONS = {
  upload: 'Uploading images is not available in the demo. The demo uses its own fictional artwork.',
  journalSave: 'Cards are not kept in the demo. You can change one and save it as an image.',
  studioSave: 'Nothing is kept in the demo. You can save it as an image.',
  imageProxy: 'Outside images are not loaded in the demo.',
  presaleReminder: 'Presale reminders are not connected in the demo, so no presale can be added here.',
  calendarFeed: 'Calendar subscriptions are not connected in the demo, because a calendar application cannot reach a visitor\'s private copy.',
  notifications: 'Notifications are not connected in the demo. The demo has no notification history and sends nothing to a device.',
  monitoring: 'Monitoring and alerts to administrators are not connected in the demo. It sends nothing to a device.',
  spotifyRefresh: 'Spotify metadata refresh is not connected in the demo. The demo never requests Spotify.',
} as const

/** A refusal for this operation in Demo Mode (403, never cached), or null elsewhere. */
export function demoRestriction(operation: keyof typeof DEMO_RESTRICTIONS): NextResponse | null {
  if (!isDemoMode()) return null
  return NextResponse.json({ error: DEMO_RESTRICTIONS[operation], demo: true }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } })
}

/**
 * The image proxy in Demo Mode: Recap artwork loads flyers and artist images through it, and the demo's are its own
 * static artwork (DEMO_ARTWORK_PATH), so those are redirected to the same-origin file; anything else is refused and
 * nothing is fetched from outside. Null outside Demo Mode.
 */
export function demoImageProxy(url: string | null): NextResponse | null {
  if (!isDemoMode()) return null
  if (url && DEMO_ARTWORK_PATH.test(url)) {
    return new NextResponse(null, { status: 307, headers: { Location: url, 'Cache-Control': 'private, max-age=3600' } })
  }
  return demoRestriction('imageProxy')
}
