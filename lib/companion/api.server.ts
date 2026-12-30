import 'server-only'
import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

/*
 * Shared by the event companion routes (FT-0171). Identity is always the session; every write runs on the member's own
 * session client, so the grants, the row-level security policies and the administrator checks inside the database
 * functions decide what is allowed. No service role is used anywhere in the companion.
 */

export const NO_STORE = { 'Cache-Control': 'private, no-store' }

export const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE })

/** The member's own client and id, or the refusal to return. */
export async function companionSession(): Promise<{ refused: NextResponse } | { refused?: undefined; supabase: Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase']; userId: string }> {
  const { supabase, user } = await getAuthenticatedUser()
  return user ? { supabase, userId: user.id } : { refused: signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401) }
}

export async function jsonBody(request: Request): Promise<unknown | undefined> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}

/**
 * What a route answers when the database refuses. The companion's own messages (22023 and PT409 raised with the hint
 * "companion") are written for people and carry no data, so they are shown; anything else gets a fixed message, so a
 * built-in PostgreSQL message never reaches the browser. Only the code is logged.
 */
export function companionFailure(error: { code?: string; message?: string; hint?: string } | null, what: string) {
  const code = error?.code
  const own = error?.hint === 'companion' && error.message ? error.message : null
  console.error(`Companion ${what} failed:`, code ?? 'unknown')
  if (code === '42501') return reply({ error: what === 'schedule' ? 'Only members can change the times.' : 'You don’t have permission to change this.' }, 403)
  if (code === 'P0002') return reply({ error: 'Show not found' }, 404)
  if (code === 'PT409') return reply({ error: own ?? 'This changed since you opened it. Reload and try again.' }, 409)
  if (code === '23505') return reply({ error: 'That is already saved.' }, 409)
  if (code === '23503') return reply({ error: 'That item no longer exists. Reload and try again.' }, 409)
  if (code === '22023') return reply({ error: own ?? 'Invalid details' }, 400)
  if (code === '23514' || code === '22007' || code === '22008' || code === '22P02') return reply({ error: 'Invalid details' }, 400)
  return reply({ error: `Could not save the ${what}` }, 500)
}
