'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { AppearancePicker } from '@/components/AppearancePicker'
import { Button } from '@/components/ui/button'
import { AuthScreen } from './AuthScreen'

/**
 * Required account setup in two steps (MAINT-16 owner corrections): appearance first, then what the account still
 * needs (`children`: the profile form, or the username form). The appearance step is the shared picker, which applies
 * and saves a choice immediately; Continue writes nothing, so a member's existing preference stays as it is. Both
 * steps stay mounted, so nothing typed is lost going back.
 */
export function OnboardingFlow({ title, description, footer, children }: {
  title: string
  description: string
  /** Under both steps: the way out (LeaveSetup). */
  footer?: ReactNode
  children: ReactNode
}) {
  const [step, setStep] = useState<1 | 2>(1)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)

  useEffect(() => {
    if (!moved.current) return
    headingRef.current?.focus({ preventScroll: true })
    window.scrollTo?.({ top: 0 })
  }, [step])

  const go = (next: 1 | 2) => {
    moved.current = true
    setStep(next)
  }

  return (
    <AuthScreen onboarding headingRef={headingRef} progress={`Step ${step} of 2`}
      title={step === 1 ? 'Choose your look' : title}
      description={step === 1
        ? 'Pick a color theme and light, dark or system appearance. It applies right away, and you can change it any time in Settings.'
        : description}>
      <div className="auth-step" hidden={step !== 1}>
        <AppearancePicker variant="compact" />
        <div className="flex justify-end pt-1">
          <Button type="button" className="w-full sm:w-auto sm:min-w-56" onClick={() => go(2)}>
            Continue<ArrowRight aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="auth-step" hidden={step !== 2}>
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={() => go(1)}>
            <ArrowLeft aria-hidden="true" />Back to appearance
          </Button>
        </div>
        {children}
      </div>
      {footer}
    </AuthScreen>
  )
}
