'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CircleCheck, Hourglass, Link as LinkIcon, MailCheck, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatePanel } from '@/components/ui/state-panel'
import type { Invitation } from '@/lib/auth/invitation.server'
import { EnterCode } from '../EnterCode'
import { ResendEmail } from '../ResendEmail'

const signIn = (label: string, variant?: 'outline') => <Button asChild variant={variant}><Link href="/auth/login">{label}</Link></Button>

function Panel({ icon, title, description, children }: { icon: LucideIcon; title: string; description: string; children: ReactNode }) {
  return (
    <section className="auth-screen">
      <StatePanel icon={icon} title={title} titleAs="h1" description={description} className="border-0 px-0 py-2">{children}</StatePanel>
    </section>
  )
}

/** An invitation link that cannot create an account any more: what happened to it, and what to do instead. */
export function InvitationState({ invitation }: { invitation: Invitation }) {
  if (invitation.state === 'invalid') {
    return (
      <Panel icon={LinkIcon} title="This link isn’t complete"
        description="Open the invitation email again and tap Accept invitation. Copying the link by hand can cut it short, and a newer invitation replaces an older one.">
        {signIn('Back to sign in', 'outline')}
      </Panel>
    )
  }
  if (invitation.state === 'pending') return <FinishJoining email={invitation.email} />
  if (invitation.state === 'used') {
    return (
      <Panel icon={CircleCheck} title="You’ve already joined" description={`This invitation was used to create the account for ${invitation.email}. Sign in with it.`}>
        {signIn('Sign in')}
        <Button asChild variant="outline"><Link href="/auth/forgot-password">Forgot your password?</Link></Button>
      </Panel>
    )
  }
  if (invitation.state === 'expired') {
    return (
      <Panel icon={Hourglass} title="This invitation has expired"
        description={`It was open until ${invitation.openUntil}. Ask ${invitation.inviter ?? 'an administrator'} to send a new one; it takes them a moment.`}>
        {signIn('Back to sign in', 'outline')}
      </Panel>
    )
  }
  return (
    <Panel icon={X} title="This invitation was withdrawn" description="An administrator cancelled it. If you think that’s a mistake, ask them for a new one.">
      {signIn('Back to sign in', 'outline')}
    </Panel>
  )
}

/** The account exists but its address was never confirmed, and the invitation is used up: another code finishes it. */
function FinishJoining({ email }: { email: string }) {
  const [sent, setSent] = useState(false)
  if (sent) return <EnterCode email={email} purpose="signup" />
  return (
    <Panel icon={MailCheck} title="Finish joining" description={`You started creating the account for ${email} but haven’t confirmed it yet. We’ll send a new code to that address.`}>
      <ResendEmail email={email} purpose="signup" label="Send a new code" onSent={() => setSent(true)} primary />
      {signIn('Sign in instead', 'outline')}
    </Panel>
  )
}
