import 'server-only'
// Demo Mode only (TD-01b): operations the public demo deliberately does not perform, refused on the server with a
// message the application shows as it is. Outside Demo Mode every check returns null and the route continues unchanged.
import { NextResponse } from 'next/server'
import { isDemoMode } from '@/lib/supabase/project-guard'

export const DEMO_RESTRICTIONS = {
  upload: 'Uploading images is not available in the demo. The demo uses its own fictional artwork.',
  imageProxy: 'Outside images are not loaded in the demo.',
} as const

/** A refusal for this operation in Demo Mode (403, never cached), or null elsewhere. */
export function demoRestriction(operation: keyof typeof DEMO_RESTRICTIONS): NextResponse | null {
  if (!isDemoMode()) return null
  return NextResponse.json({ error: DEMO_RESTRICTIONS[operation], demo: true }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } })
}
