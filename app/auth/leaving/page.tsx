import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ReloadButton } from '@/components/accounts/ReloadButton'
import { accountHolder, readAccountStatus } from '@/lib/accounts/holder.server'
import { deletionDay } from '@/lib/accounts/status'
import { HELD_PATHS } from '@/lib/account-state'
import { AuthScreen } from '../AuthScreen'
import { Leaving } from './Leaving'

export const metadata: Metadata = { title: 'Account Deletion' }

/** The one page of a member whose account is scheduled to be deleted (lib/account-state.ts). Whoever opens it without that goes on their way. */
export default async function LeavingPage() {
  const holder = await accountHolder()
  if (!holder.user) {
    if (holder.suspended) redirect(HELD_PATHS.suspended)
    if (!holder.unavailable) redirect('/auth/login')
  } else if (!holder.leaving) redirect('/auth/leaving/return')
  const status = holder.user ? await readAccountStatus(holder.supabase) : null
  if (!holder.user || !status?.deletion) {
    return <AuthScreen title="Your account" description="Your account could not be loaded. Nothing has changed."><ReloadButton /></AuthScreen>
  }
  const { by_member: byMember, due_at: due, waits, held } = status.deletion
  return (
    <AuthScreen title={held ? 'The deletion of your account is on hold' : waits ? 'Your account is scheduled to be deleted' : `Your account will be deleted on ${deletionDay(due)}`} description={held
      ? `Nothing is deleted until an administrator has reviewed it. You get an email with the new date first, at least 7 days ahead.${byMember ? ' If you want to keep your account, or already chose to, keep it now.' : ''}`
      : byMember
      ? 'You asked for this. Until then nothing is deleted, other members can’t see you, and you can change your mind.'
      : waits ? 'An administrator decided this, and you appealed. Nothing is deleted while your appeal is open. After the answer you have at least 7 days.'
        : 'An administrator decided this. Until then nothing is deleted, and other members can’t see you.'}>
      <Leaving member={holder.user.id} status={status} />
    </AuthScreen>
  )
}
