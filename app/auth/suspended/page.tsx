import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { heldState } from '@/lib/supabase/unchecked'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { passHash } from '@/lib/accounts/pass.server'
import { accountStatusSchema } from '@/lib/accounts/schemas.server'
import { deletionDay, type AccountStatus } from '@/lib/accounts/status'
import { HELD_PATHS } from '@/lib/account-state'
import { AuthScreen } from '../AuthScreen'
import { Suspended } from './Suspended'

export const metadata: Metadata = { title: 'Account Suspended' }

/** The state of the account this browser holds a pass for, or null: no pass, one that ran out, or an account that is not suspended any more. */
async function passStatus(): Promise<AccountStatus | null> {
  const pass = isDemoMode() ? null : await passHash()
  if (!pass) return null
  const { data } = await createSupabaseAdminClient().rpc('appeal_status', { p_pass_sha256: pass })
  return accountStatusSchema.nullable().catch(null).parse(data ?? null)
}

/**
 * Where a suspended member lands, or anybody whose sign-in failed. It says nothing about a particular account until a code from its mailbox
 * was entered, and after a failed sign-in it doesn't claim to know. A member who is signed in goes Home.
 */
export default async function SuspendedPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { supabase, user } = await getAuthenticatedUser()
  if (user) redirect('/')
  if (heldState(supabase) === 'leaving') redirect(HELD_PATHS.leaving)
  const status = await passStatus()
  const { deletion } = status ?? {}
  const unsure = !status && (await searchParams).from === 'sign-in'
  return (
    <AuthScreen title={unsure ? 'Appeal a suspension' : 'Your account is suspended'} description={unsure
      ? 'If your account was suspended, you can’t use Show Tracker right now. Nothing you saved was deleted, and you can appeal the decision.' : !status
      ? 'You can’t use Show Tracker right now. Nothing you saved was deleted. If you think this is a mistake, you can appeal the decision.'
      : !deletion ? 'You can’t use Show Tracker right now. Nothing you saved was deleted.'
        : deletion.held && !deletion.waits ? `${deletion.by_member ? 'You also asked for your account to be deleted.' : 'An administrator also scheduled your account to be deleted.'} That is on hold until an administrator has reviewed it. You get an email with the date before anything is deleted.`
        : deletion.by_member ? `You also asked for your account to be deleted. That happens on ${deletionDay(deletion.due_at)}.`
          : deletion.waits ? 'An administrator also scheduled your account to be deleted. Nothing is deleted while your appeal is open.'
            : `An administrator also scheduled your account to be deleted on ${deletionDay(deletion.due_at)}.`}>
      <Suspended status={status} />
    </AuthScreen>
  )
}
