import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signInNotChecked } from '@/lib/auth/refusal'
import { readJournalAccess } from '@/lib/journal/server/access.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

/** Answers of the Journal's routes are the member's own: never stored by the browser or on the way. */
export const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** What the editor says for each refusal. The browser goes by `code`. */
const REFUSALS = {
  off: [403, 'The Journal is turned off at the moment.'],
  not_found: [404, 'This card does not exist.'],
  invalid: [400, 'Something in this card could not be read.'],
  revision: [409, 'This card was changed in another window or on another device.'],
  conflict: [409, 'This photo could not be sent. Try again.'],
  missing_photos: [409, 'Some photos have to be sent again.'],
  not_attended: [409, 'A card is for a show you went to.'],
  card_exists: [409, 'You already have a card for this show.'],
  member_full: [409, 'Your Journal is full. Words and layout can still be saved. Remove a photo to add another.'],
  store_full: [409, 'No new photos can be added at the moment. Words and layout can still be saved.'],
  too_large: [413, 'This photo is too large.'],
  not_a_jpeg: [400, 'This photo could not be read.'],
  not_received: [400, 'The photo did not arrive. Try again.'],
  too_many_waiting: [429, 'Too many photos are waiting to be saved. Save this card first.'],
} as const satisfies Record<string, readonly [number, string]>
export type RefusalCode = keyof typeof REFUSALS

export const refuse = (code: RefusalCode, more: Record<string, unknown> = {}) => reply({ error: REFUSALS[code][1], code, ...more }, REFUSALS[code][0])

/**
 * One request of a signed-in member. `needsAccess` refuses while the Journal is off for them; without it the database decides, so that a save
 * whose answer got lost is still answered after an administrator turned the Journal off. Only the class of an error is logged: a message could
 * hold a member's words.
 */
export async function journalRoute(what: string, needsAccess: boolean, run: (db: SupabaseClient, userId: string) => Promise<NextResponse>): Promise<NextResponse> {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    if (needsAccess && await readJournalAccess(supabase) === 'off') return refuse('off')
    return await run(supabase, user.id)
  } catch (error) {
    const cause = (error as { cause?: { code?: string; statusCode?: string } })?.cause
    console.error(`Error in the Journal, ${what}:`, error instanceof Error ? error.name : 'unexpected', cause?.code ?? cause?.statusCode ?? '')
    return reply({ error: 'Something went wrong. Try again.' }, 500)
  }
}
