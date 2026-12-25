'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/PressLink'
import { useRouter } from 'next/navigation'
import { Check, Share, SquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BRAND_ICONS } from '@/lib/brand/assets'
import { recordInvitationShown, recordNeverAgain } from '@/lib/install/client'
import { installSteps } from '@/lib/install/copy'
import { useInstallEnvironment } from '@/lib/install/use-install'
import { AuthScreen } from '../AuthScreen'

const ICONS = [Share, SquarePlus, Check]

export function HomeScreenStep({ next }: { next: string }) {
  const router = useRouter()
  const environment = useInstallEnvironment()
  const [added, setAdded] = useState(false)
  // Offered where it can be done; anyone else who opens this address just goes on.
  const known = environment !== null
  const offered = environment?.platform === 'ios' && !environment.installedMode

  useEffect(() => {
    if (!known) return
    if (offered) recordInvitationShown() // counts as the app's one invitation to install, so Home does not repeat it
    else router.replace(next)
  }, [known, offered, next, router])

  if (!offered) return null
  const tile = (
    <div className="auth-app-tile">
      {/* eslint-disable-next-line @next/next/no-img-element -- the launcher icon itself, a fixed brand file */}
      <img src={BRAND_ICONS.any192} alt="" width={64} height={64} />
      <span>Show Tracker</span>
    </div>
  )
  if (added) {
    return (
      <AuthScreen title="Open it from your Home Screen" description="You’ll sign in once there, and the welcome continues in the app. You can close this page.">
        {tile}
        <Button asChild variant="ghost" className="w-full"><Link href={next} replace>Continue in the browser instead</Link></Button>
      </AuthScreen>
    )
  }
  return (
    <AuthScreen title="Add it to your Home Screen" description="Optional, and best on iPhone: reminders and offline Concert Day work in the app.">
      {tile}
      <ol className="auth-steps">
        {installSteps('ios')?.map((step, index) => {
          const Icon = ICONS[index]
          return <li key={step}><span>{step}</span>{Icon && <Icon aria-hidden="true" />}</li>
        })}
      </ol>
      <p className="text-center text-sm text-muted-foreground">Then open it from your Home Screen. You’ll sign in once there, and the welcome continues in the app.</p>
      <Button type="button" className="w-full" onClick={() => { recordNeverAgain(); setAdded(true); window.scrollTo?.({ top: 0 }) }}>I’ve added it</Button>
      <Button asChild variant="ghost" className="w-full"><Link href={next} replace>Not now</Link></Button>
    </AuthScreen>
  )
}
