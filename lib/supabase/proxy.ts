import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { getSupabasePublicEnv } from './env'
import { assertV2SupabaseEnv } from './project-guard'
import { isPublicPath, isUiKitPath } from './public-paths'

/**
 * Refreshes the Supabase session cookie and enforces authentication.
 * Identity is verified with getClaims() (JWT signature check), never read
 * from unverified cookie contents.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  // Refuse every request if the deployment is configured for V1.
  assertV2SupabaseEnv('public')
  const { pathname, search } = request.nextUrl

  // Synthetic previews have no session dependency and are absent in production.
  if (isUiKitPath(pathname)) {
    if (isPublicPath(pathname)) return NextResponse.next({ request })
    return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  }

  const { url, publishableKey } = getSupabasePublicEnv()
  let response = NextResponse.next({ request })

  const supabase = createServerClient(url, publishableKey, {
    cookieOptions: { httpOnly: true },
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        // No-cache headers supplied by @supabase/ssr whenever auth cookies change.
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value))
      },
    },
  })

  // Do not run code between client creation and getClaims().
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  const isAuthenticated = Boolean(claims?.sub) && claims?.is_anonymous !== true

  if (!isAuthenticated && !isPublicPath(pathname)) {
    if (pathname.startsWith('/api/')) {
      return withCookies(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }), response)
    }
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = '/auth/login'
    loginUrl.search = ''
    loginUrl.searchParams.set('next', `${pathname}${search}`)
    return withCookies(NextResponse.redirect(loginUrl), response)
  }

  // Authenticated API responses are user-specific: never cache them.
  if (pathname.startsWith('/api/')) {
    response.headers.set('Cache-Control', 'private, no-store')
  }

  return response
}

/** Carry refreshed session cookies and cache headers onto a new response. */
function withCookies(target: NextResponse, source: NextResponse): NextResponse {
  source.cookies.getAll().forEach((cookie) => target.cookies.set(cookie))
  target.headers.set('Cache-Control', 'private, no-store')
  return target
}
