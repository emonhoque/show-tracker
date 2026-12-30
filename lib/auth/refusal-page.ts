import 'server-only'
import { redirect } from 'next/navigation'
import { couldNotCheck, isSuspended } from '@/lib/supabase/unchecked'
import { SUSPENDED_PATH } from '@/lib/suspended'

/** For a page without a user: to sign in, for a suspended member the page that says so, or, when nobody could say who is asking, the error page with its "Try again". */
export function redirectSignedOut(supabase: object, to = '/auth/login'): never {
  if (couldNotCheck(supabase)) throw new Error('Your sign-in could not be checked.')
  redirect(isSuspended(supabase) ? SUSPENDED_PATH : to)
}
