import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { isDemoMode } from '@/lib/supabase/project-guard'
import Link from '@/components/PressLink'
import { MailCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatePanel } from '@/components/ui/state-panel'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthScreen } from '../AuthScreen'
import { ConfirmAgain } from './ConfirmAgain'

export const metadata: Metadata = { title: 'Check Your Email' }

export default async function VerifyEmail({ searchParams }: PageProps<'/auth/verify-email'>) {
  // Demo Mode (TD-01b): no sign-up, password or email flows; visitors choose a demo account on the sign-in page.
  if (isDemoMode()) redirect('/auth/login')
  const recovery = (await searchParams).purpose === 'recovery'
  // A signed-in member can ask for a reset link; their way back is Home.
  const signedIn = recovery && Boolean((await getAuthenticatedUser()).user)

  return (
    <AuthScreen title="Check your email" description={recovery
      ? 'If your email is registered, you will receive a password reset link.'
      : 'Open the confirmation link in your inbox to finish creating your account. It works once, for 1 hour.'}>
      {!recovery && <ConfirmAgain />}
      <StatePanel icon={MailCheck} title="Waiting for the email?" className="border-0 px-0 py-2"
        description="Check your spam or junk folder if the message hasn’t arrived.">
        <Button asChild variant="outline"><Link href={signedIn ? '/' : '/auth/login'}>{signedIn ? 'Back to Home' : 'Back to sign in'}</Link></Button>
      </StatePanel>
    </AuthScreen>
  )
}
