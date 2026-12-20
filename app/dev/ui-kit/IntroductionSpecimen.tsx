'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { introductionSteps, WelcomeIntroduction } from '@/components/introduction/WelcomeIntroduction'
import type { InstallEnvironment } from '@/lib/install/client'

/**
 * The real one-time introduction (MAINT-16) opened on any step, with no claim and no request: the kit only previews the
 * dialog, with every step including the appearance one and the install block of the last step (FC-054, shown with the iPhone
 * steps). In the `introduction` frame, `?step=N` (1 to 8) opens it on that step, for fixed-width review.
 */
const SAMPLE_INSTALL: InstallEnvironment = { platform: 'ios', installedMode: false, canPrompt: false, installedHere: false }
const STEPS = introductionSteps(true)

export function IntroductionSpecimen() {
  const requested = Number(useSearchParams().get('step'))
  const initial = Number.isInteger(requested) && requested >= 1 && requested <= STEPS.length ? requested - 1 : null
  const [view, setView] = useState({ open: initial !== null, step: initial ?? 0, opened: 0 })
  return (
    <div className="flex flex-wrap gap-2">
      {STEPS.map((step, i) => (
        <Button key={step.id} type="button" variant="outline" size="sm" onClick={() => setView((v) => ({ open: true, step: i, opened: v.opened + 1 }))}>
          {i + 1}. {step.title}
        </Button>
      ))}
      <WelcomeIntroduction
        key={view.opened}
        chooseAppearance
        install={SAMPLE_INSTALL}
        open={view.open}
        initialStep={view.step}
        onClose={() => setView((v) => ({ ...v, open: false }))}
      />
    </div>
  )
}
