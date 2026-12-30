import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { isSuspended } from '@/lib/supabase/unchecked'
import { AuthScreen } from '../AuthScreen'
import { LeaveSuspended } from './LeaveSuspended'

export const metadata: Metadata = { title: 'Account Suspended' }

/** Where a suspended member lands from everywhere (lib/suspended.ts). Once an administrator has lifted the suspension, opening it again leads Home. */
export default async function Suspended() {
  const { supabase, user } = await getAuthenticatedUser()
  if (user) redirect('/')
  return (
    <AuthScreen title="Your account is suspended" description="You can’t use Show Tracker right now. Nothing you saved was deleted. If you think this is a mistake, contact an administrator.">
      <LeaveSuspended signedIn={isSuspended(supabase)} />
    </AuthScreen>
  )
}
