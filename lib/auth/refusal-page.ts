import 'server-only'
import { redirect } from 'next/navigation'
import { couldNotCheck, heldState } from '@/lib/supabase/unchecked'
import { HELD_PATHS } from '@/lib/account-state'

/** For a page without a user: to sign in, for a suspended or leaving member the page that says so, or, when nobody could say who is asking, the error page with its "Try again". */
export function redirectSignedOut(supabase: object, to = '/auth/login'): never {
  if (couldNotCheck(supabase)) throw new Error('Your sign-in could not be checked.')
  const held = heldState(supabase)
  redirect(held ? HELD_PATHS[held] : to)
}
