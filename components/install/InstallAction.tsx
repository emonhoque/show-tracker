'use client'

import { useId, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { promptInstall, type InstallEnvironment } from '@/lib/install/client'
import { INSTALL_LABEL, installSteps } from '@/lib/install/copy'

export type InstallResult = 'accepted' | 'dismissed' | 'instructions'

/**
 * The Install Show Tracker action shared by the Home invitation, the introduction and Settings (FC-054). Where the browser
 * has captured an install prompt, the button opens the browser's own dialog; otherwise it reveals that platform's steps
 * (or, if a prompt vanished before use, the generic Chromium steps). `onResult` reports what happened, once per press.
 */
export function useInstallAction(environment: InstallEnvironment, onResult?: (result: InstallResult) => void) {
  const stepsId = useId()
  const [stepsOpen, setStepsOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [fallback, setFallback] = useState(false)
  const native = environment.platform === 'chromium' && environment.canPrompt && !fallback
  const steps = installSteps(environment.platform)

  const install = async () => {
    if (native) {
      setPending(true)
      const outcome = await promptInstall()
      setPending(false)
      if (outcome === 'unavailable') {
        setFallback(true)
        setStepsOpen(true)
        onResult?.('instructions')
        return
      }
      onResult?.(outcome)
      return
    }
    setStepsOpen(true)
    onResult?.('instructions')
  }

  return { install, pending, native, stepsOpen, stepsId, steps }
}

export function InstallButton({ action, variant = 'default' }: {
  action: ReturnType<typeof useInstallAction>
  variant?: 'default' | 'outline'
}) {
  return (
    <Button type="button" variant={variant} disabled={action.pending} onClick={() => void action.install()}
      aria-expanded={action.native ? undefined : action.stepsOpen} aria-controls={action.native ? undefined : action.stepsId}>
      <Download aria-hidden="true" />
      {INSTALL_LABEL}
    </Button>
  )
}

/** The numbered steps, hidden until asked for (always in the document, so the button's `aria-controls` resolves). */
export function InstallSteps({ action }: { action: ReturnType<typeof useInstallAction> }) {
  if (!action.steps) return null
  return (
    <ol id={action.stepsId} className="install-steps" aria-label="How to install Show Tracker" hidden={!action.stepsOpen}>
      {action.steps.map((step) => <li key={step}>{step}</li>)}
    </ol>
  )
}
