'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { INTRODUCTION_STEPS, WelcomeIntroduction } from '@/components/introduction/WelcomeIntroduction'

/**
 * The real one-time introduction (MAINT-16) opened on any step, with no claim and no request: the kit only previews the
 * dialog, with every step including the appearance one. In the `introduction` frame, `?step=N` (1 to 7) opens it on that
 * step, for fixed-width review.
 */
export function IntroductionSpecimen() {
  const requested = Number(useSearchParams().get('step'))
  const initial = Number.isInteger(requested) && requested >= 1 && requested <= INTRODUCTION_STEPS.length ? requested - 1 : null
  const [view, setView] = useState({ open: initial !== null, step: initial ?? 0, opened: 0 })
  return (
    <div className="flex flex-wrap gap-2">
      {INTRODUCTION_STEPS.map((step, i) => (
        <Button key={step.id} type="button" variant="outline" size="sm" onClick={() => setView((v) => ({ open: true, step: i, opened: v.opened + 1 }))}>
          {i + 1}. {step.title}
        </Button>
      ))}
      <WelcomeIntroduction
        key={view.opened}
        chooseAppearance
        open={view.open}
        initialStep={view.step}
        onClose={() => setView((v) => ({ ...v, open: false }))}
      />
    </div>
  )
}
