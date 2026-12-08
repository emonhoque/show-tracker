import Link from 'next/link'
import { Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatePanel } from '@/components/ui/state-panel'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { AuthForm } from '../AuthForm'
import { AuthScreen } from '../AuthScreen'

export default async function ResetPassword() {
  const { user } = await getAuthenticatedUser()
  if (user) return <AuthForm mode="reset" signedIn />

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
