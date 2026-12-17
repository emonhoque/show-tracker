import 'server-only'
import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

/*
 * Shared by the event companion routes (FT-0171). Identity is always the session; every write runs on the member's own
 * session client, so the grants, the row-level security policies and the administrator checks inside the database
 * functions decide what is allowed. No service role is used anywhere in the companion.
 */

export const NO_STORE = { 'Cache-Control': 'private, no-store' }

export const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE })

export async function companionSession() {
  const { supabase, user } = await getAuthenticatedUser()
  return user ? { supabase, userId: user.id } : null
}

export async function jsonBody(request: Request): Promise<unknown | undefined> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}

/**
 * What a route answers when the database refuses. The functions' own messages for 22023 and PT409 are written for people
 * and carry no data, so they are shown; everything else gets a fixed message. Only the code is logged.
 */
export function companionFailure(error: { code?: string; message?: string } | null, what: string) {
  const code = error?.code
  console.error(`Companion ${what} failed:`, code ?? 'unknown')
  if (code === '42501') return reply({ error: 'Only administrators can change this.' }, 403)
  if (code === 'P0002') return reply({ error: 'Show not found' }, 404)
  if (code === 'PT409') return reply({ error: error?.message || 'This changed since you opened it. Reload and try again.' }, 409)
  if (code === '23505') return reply({ error: 'That is already saved.' }, 409)
  if (code === '23503') return reply({ error: 'That item no longer exists. Reload and try again.' }, 409)
  if (code === '22023') return reply({ error: error?.message || 'Invalid details' }, 400)
  if (code === '23514' || code === '22007' || code === '22008' || code === '22P02') return reply({ error: 'Invalid details' }, 400)
  return reply({ error: `Could not save the ${what}` }, 500)
}
