import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { readAsMember, type MemberSession } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

/** Nothing said to one member, a refusal included, is kept by a cache in between. */
const PRIVATE = { 'Cache-Control': 'private, no-store' }

/**
 * A GET handler that answers one signed-in member from their own session.
 *
 * Every request is still verified with the Auth server, exactly as `getAuthenticatedUser` does it, and nothing is answered until
 * that check has passed. The reads only start beside it instead of after it: the session's token, whose signature and expiry are
 * checked here first, is the same one the database itself verifies and applies row-level security to. When the Auth server
 * refuses, whatever was read is dropped and the answer is 401; when it could not be asked, 503.
 *
 * For reads alone. A handler that writes, uses the secret key or calls another service checks first and works after
 * (`getAuthenticatedUser`, `getActiveMember`); tests/auth/member-get.test.mjs keeps those out.
 */
export function memberGet<Context = unknown>(handler: (session: MemberSession, request: NextRequest, context: Context) => Promise<Response>) {
  return async (request: NextRequest, context: Context): Promise<Response> => {
    let supabase: object
    try {
      const answer = await readAsMember((session) => handler(session, request, context))
      if (answer.user) return answer.value
      supabase = answer.supabase
    } catch (error) {
      console.error('API error:', error instanceof Error ? error.message : 'unknown')
      return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: PRIVATE })
    }
    return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: PRIVATE })
  }
}
