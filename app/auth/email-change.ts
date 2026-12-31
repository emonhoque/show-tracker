'use server'

import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { PAGE_NOT_NAMED, pageNames } from '@/lib/auth/page-member.server'
import { RECENT_SIGN_IN_MS, signedInWithin } from '@/lib/auth/session-kind'

/**
 * Changing the sign-in email (FT-0353, DEC-718). It uses Auth's own Secure email change and nothing of ours: `updateUser({ email })`
 * from the member's existing session sends a confirmation link to the current address and one to the new address, and the address
 * changes only after both are opened (`/auth/confirm` handles them). The address changes only after both links are opened. WS-Q (Q-01, DEC-755) adds one check before the links are sent: the member must have signed in with a
 * password or a provider within the last 30 minutes (lib/auth/session-kind.ts, read from the sign-in's own time, which a token refresh does not change);
 * otherwise they are asked to sign in again. No new authentication mechanism, and the dual confirmation is unchanged.
 * The account, its roles and its claimed history are untouched; nothing here reads or writes the database.
 */

const emailField = z.string().trim().toLowerCase().email().max(254)

const signInAgainNotice = 'For your security, sign in again before changing your email address. You need to have signed in within the last 30 minutes.'

export type EmailChangeView =
  | { demo: true; email: null; pending: null; recent: true }
  | { demo: false; email: string | null; pending: string | null; recent: boolean }

export type EmailChangeResult = { ok: boolean; message: string; pending: string | null; signInAgain?: boolean }

const demoNotice = 'Changing the email address is not available in the demo. No email is ever sent.'

/** The address the member signs in with, and the new one waiting for confirmation, if any. */
export async function readEmailChange(): Promise<EmailChangeView> {
  if (isDemoMode()) return { demo: true, email: null, pending: null, recent: true }
  const { supabase, user } = await getAuthenticatedUser()
  const recent = user ? signedInWithin((await supabase.auth.getClaims()).data?.claims, RECENT_SIGN_IN_MS) : false
  return { demo: false, email: user?.email ?? null, pending: user?.new_email ?? null, recent }
}

/** Asks Auth to start the change. Nothing from Auth's error text is shown; an address that cannot be used is never named as taken (E-9). */
export async function requestEmailChange(_: EmailChangeResult | null, form: FormData): Promise<EmailChangeResult> {
  if (isDemoMode()) return { ok: false, message: demoNotice, pending: null }
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return { ok: false, message: 'Sign in again to change your email address.', pending: null }
  if (!await pageNames(user.id)) return { ok: false, message: PAGE_NOT_NAMED, pending: null }
  // The server decides; the dialog's early notice is only a courtesy. Checked before the address is even read.
  if (!signedInWithin((await supabase.auth.getClaims()).data?.claims, RECENT_SIGN_IN_MS)) return { ok: false, message: signInAgainNotice, pending: user.new_email ?? null, signInAgain: true }
  const parsed = emailField.safeParse(form.get('email'))
  if (!parsed.success) return { ok: false, message: 'Enter a valid email address.', pending: user.new_email ?? null }
  if (parsed.data === user.email?.toLowerCase()) return { ok: false, message: 'That is already your email address.', pending: user.new_email ?? null }
  const { data, error } = await supabase.auth.updateUser({ email: parsed.data })
  if (error) {
    const pending = user.new_email ?? null
    if (error.code === 'over_email_send_rate_limit' || error.status === 429) {
      return { ok: false, message: 'A confirmation was sent a moment ago. Wait a minute, then try again.', pending }
    }
    if (error.code === 'email_address_invalid' || error.code === 'validation_failed') return { ok: false, message: 'Enter a valid email address.', pending }
    if (error.code === 'email_exists' || error.code === 'email_address_not_authorized') {
      return { ok: false, message: 'That address cannot be used. Try a different one.', pending }
    }
    return { ok: false, message: 'Could not start the change. Try again later.', pending }
  }
  return { ok: true, message: 'Confirmation links are on their way.', pending: data.user?.new_email ?? parsed.data }
}
