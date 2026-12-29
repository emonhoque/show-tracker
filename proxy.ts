import type { NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/proxy'

export async function proxy(request: NextRequest) {
  return updateSession(request)
}

export const config = {
  matcher: [
    // Everything except Next.js internals, Vercel internals, the service
    // worker, the early install-prompt script (FC-054), the offline page (FT-0275: static, member-free, stored by the
    // service worker without credentials, so it must never be redirected to sign-in), the two health addresses of an outside monitor
    // (lib/monitoring: public, no session to look at, and each call spared here is a function that does not run) and static public assets.
    '/((?!_next/static|_next/image|_vercel|sw\\.js|install-capture\\.js|offline$|api/health$|api/health/database$|robots\\.txt|browserconfig\\.xml|favicon\\.ico|assets/|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|webmanifest)$).*)',
  ],
}
