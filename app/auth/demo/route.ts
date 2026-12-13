// Demo Mode only (TD-01b): "Continue as a member / an administrator" on the sign-in page posts here. Outside Demo Mode
// this route does not exist (404), whatever the request carries: only the server's own configuration enables it.
import { NextResponse, type NextRequest } from 'next/server'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { isDemoRole } from '@/lib/demo/accounts'

export const dynamic = 'force-dynamic'

const notFound = () => new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(request: NextRequest) {
  if (!isDemoMode()) return notFound()
  const { isSameOrigin, startDemo } = await import('@/lib/demo/routes.server')
  if (!isSameOrigin(request)) return new NextResponse('Cross-site request refused', { status: 403 })
  const form = await request.formData().catch(() => null)
  const role = form?.get('role')
  if (!isDemoRole(role)) return new NextResponse('Unknown demo role', { status: 400 })
  const next = form?.get('next')
  const response = await startDemo(request, role, typeof next === 'string' ? next : null)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export async function GET(request: NextRequest) {
  if (!isDemoMode()) return notFound()
  return NextResponse.redirect(new URL('/auth/login', request.url), 303)
}
