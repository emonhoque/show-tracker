import type { NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/proxy'

export async function proxy(request: NextRequest) {
  return updateSession(request)
}

export const config = {
  matcher: [
    // Everything except Next.js internals, Vercel internals, the service
    // worker, the early install-prompt script (FC-054) and static public assets.
    '/((?!_next/static|_next/image|_vercel|sw\\.js|install-capture\\.js|robots\\.txt|browserconfig\\.xml|favicon\\.ico|assets/|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|webmanifest)$).*)',
  ],
}
