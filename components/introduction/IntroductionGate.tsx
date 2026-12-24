'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import dynamic from 'next/dynamic'
import { DEMO_UI } from '@/lib/demo/presentation'
import { automaticInvitationAllowed, installEnvironment, recordInvitationShown, type InstallEnvironment } from '@/lib/install/client'
import { claimIntroduction, finishIntroduction, isIntroductionFinished } from '@/lib/introduction-client'
import { isModalBusy } from '@/lib/modal-busy'
import { isUsernameGatedRequest } from '@/lib/username-gate'

/** Shown once in an account's life, so its code comes only when this session is the one to show it. */
const loadWelcome = () => import('@/components/introduction/WelcomeIntroduction').then((module) => module.WelcomeIntroduction)
const WelcomeIntroduction = dynamic(loadWelcome, { ssr: false })

/**
 * Presents the one-time introduction (MAINT-16, DEC-278). The root layout mounts this only for a signed-in account whose
 * introduction has never been offered. It claims on a page the onboarding gate covers (never `/auth/*`, `/dev`,
 * `/offline`), so required onboarding always comes first, and opens only after this session won the claim and nothing
 * modal or unsaved is in the way. Closing it records nothing: the claim already consumed it for good.
 */
export function IntroductionGate() {
  const pathname = usePathname()
  const eligible = isUsernameGatedRequest('GET', pathname)
  const [claimed, setClaimed] = useState(false)
  const [open, setOpen] = useState(false)
  // FC-054: whether the last step offers installation, decided once as the introduction opens (the step list stays fixed). On an iPhone
  // or iPad it was offered before the welcome, as the last part of setting up (app/auth/home-screen).
  const [install, setInstall] = useState<InstallEnvironment | null>(null)

  useEffect(() => {
    if (!eligible || claimed || isIntroductionFinished()) return
    let active = true
    // Beside the claim, not after it: this account has not been offered the welcome, so the claim is nearly always won.
    void loadWelcome().catch(() => {})
    void claimIntroduction().then((outcome) => {
      if (!active || outcome !== 'claimed') return
      setClaimed(true)
    })
    return () => { active = false }
  }, [eligible, claimed, pathname])

  // Wait for any open dialog or unsaved form, as the achievement celebration does.
  useEffect(() => {
    if (!claimed || open || isIntroductionFinished()) return
    const release = () => {
      if (isModalBusy()) return false
      const environment = installEnvironment()
      setInstall(environment.platform !== 'ios' && automaticInvitationAllowed({ demo: DEMO_UI }) ? environment : null)
      setOpen(true)
      return true
    }
    if (release()) return
    const timer = window.setInterval(() => { if (release()) window.clearInterval(timer) }, 1000)
    return () => window.clearInterval(timer)
  }, [claimed, open])

  if (!claimed) return null
  return (
    <WelcomeIntroduction
      open={open}
      install={install}
      onInstallStepShown={() => { recordInvitationShown() }}
      onClose={() => {
        // Stays mounted, closed, so the dialog can animate out and return focus.
        finishIntroduction()
        setOpen(false)
      }}
    />
  )
}
