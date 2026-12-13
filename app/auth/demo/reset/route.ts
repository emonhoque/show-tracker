// Demo Mode only (TD-01b): Settings → Account → Reset demo posts here. It discards this visitor's changes and session
// only; the shared baseline is read-only and other visitors' changes live in their own browsers. 404 outside Demo Mode.
import { NextResponse, type NextRequest } from 'next/server'
import { isDemoMode } from '@/lib/supabase/project-guard'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!isDemoMode()) return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  const { isSameOrigin, resetDemo } = await import('@/lib/demo/routes.server')
  if (!isSameOrigin(request)) return new NextResponse('Cross-site request refused', { status: 403 })
  const response = await resetDemo(request)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
