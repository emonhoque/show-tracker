import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { isDemoMode } from '@/lib/supabase/project-guard'
import Link from '@/components/PressLink'
import { Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatePanel } from '@/components/ui/state-panel'
import { passwordRefusals } from '@/lib/auth/password-policy'
import { getRecoverySession } from '@/lib/supabase/link-session'
import { AuthForm } from '../AuthForm'
import { AuthScreen } from '../AuthScreen'

export const metadata: Metadata = { title: 'Reset Password' }

export default async function ResetPassword({ searchParams }: PageProps<'/auth/reset-password'>) {
  // Demo Mode (TD-01b): no sign-up, password or email flows; visitors choose a demo account on the sign-in page.
  if (isDemoMode()) redirect('/auth/login')
  // Only a live recovery session (opened from the reset email) sees the form; an ordinary signed-in session does not.
  const { user } = await getRecoverySession()
  if (user) {
    const { error } = await searchParams
    return <AuthForm mode="reset" notice={typeof error === 'string' && Object.hasOwn(passwordRefusals, error) ? passwordRefusals[error as keyof typeof passwordRefusals] : undefined} />
  }

  return (
    <AuthScreen title="Open your reset email" description="Follow the link in your email to choose a new password.">
      <StatePanel icon={Mail} title="Need another link?" description="Request a fresh link if yours is missing or has expired."
        className="border-0 px-0 py-2">
        <Button asChild><Link href="/auth/forgot-password">Request a new link</Link></Button>
        <Button asChild variant="outline"><Link href="/auth/login">Back to sign in</Link></Button>
      </StatePanel>
    </AuthScreen>
  )
}
