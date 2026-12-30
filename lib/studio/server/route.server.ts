import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signInNotChecked } from '@/lib/auth/refusal'
import type { AvailableFeature } from '@/lib/feature-access'
import { readMyFeatures } from '@/lib/feature-access.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

/** Answers of Studio's routes are the member's own: never stored by the browser or on the way. */
export const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** The browser goes by `code` and has the words for it (lib/studio/problems.ts). */
const REFUSALS = {
  off: [403, 'This feature is currently unavailable.'],
  other_member: [403, 'Someone else is signed in now.'],
  not_found: [404, 'This does not exist.'],
  invalid: [400, 'Something in this could not be read.'],
  revision: [409, 'This was changed in another window or on another device.'],
  not_attended: [409, 'A stub is for a show you went to.'],
  exists: [409, 'This show already has a stub.'],
  full: [409, 'You have as many festivals as can be kept.'],
} as const satisfies Record<string, readonly [number, string]>
export type RefusalCode = keyof typeof REFUSALS
export const refuse = (code: RefusalCode, more: Record<string, unknown> = {}) => reply({ error: REFUSALS[code][1], code, ...more }, REFUSALS[code][0])

/**
 * One request of a signed-in member. `needs` refuses while that is off for them; without it the database decides, so that a save whose
 * answer got lost is still answered after an administrator turned it off. Only the class of an error is logged: a message could hold a
 * member's words.
 */
export async function studioRoute(what: string, needs: AvailableFeature | null, run: (db: SupabaseClient, userId: string) => Promise<NextResponse>): Promise<NextResponse> {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    if (needs && (await readMyFeatures(supabase))[needs] === 'off') return refuse('off')
    return await run(supabase, user.id)
  } catch (error) {
    const cause = (error as { cause?: { code?: string } })?.cause
    console.error(`Error in Studio, ${what}:`, error instanceof Error ? error.name : 'unexpected', cause?.code ?? '')
    return reply({ error: 'Something went wrong. Try again.' }, 500)
  }
}
