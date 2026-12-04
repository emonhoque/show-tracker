import Link from 'next/link'
import { MailCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatePanel } from '@/components/ui/state-panel'
import { AuthScreen } from '../AuthScreen'

export default async function VerifyEmail({ searchParams }: PageProps<'/auth/verify-email'>) {
  const recovery = (await searchParams).purpose === 'recovery'

  return (
    <AuthScreen title="Check your email" description={recovery
      ? 'If your email is registered, you will receive a password reset link.'
      : 'Open the confirmation link in your inbox to finish creating your account.'}>
      <StatePanel icon={MailCheck} title="Waiting for the email?" className="border-0 px-0 py-2"
        description="Check your spam or junk folder if the message hasn’t arrived.">
        <Button asChild variant="outline"><Link href="/auth/login">Back to sign in</Link></Button>
      </StatePanel>
    </AuthScreen>
  )
}
