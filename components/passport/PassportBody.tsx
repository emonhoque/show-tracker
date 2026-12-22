import { PassportFailure } from '@/components/passport/PassportFailure'
import { PassportViews } from '@/components/passport/PassportViews'
import { readPassportPage, type PassportPageData } from '@/lib/passport.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

/** The member's own Passport, read on the server with their own session. Nothing is requested by the browser. */
export async function PassportBody() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return null
  let data: PassportPageData
  try { data = await readPassportPage(supabase, user, new Date()) } catch { return <PassportFailure /> }
  return <PassportViews accountId={user.id} {...data} />
}
