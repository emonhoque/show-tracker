'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useIntroductionStatus } from '@/components/introduction/IntroductionStatus'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useToast } from '@/components/ui/toast'
import { BRAND_ICONS } from '@/lib/brand/assets'
import { DEMO_UI } from '@/lib/demo/presentation'
import {
  automaticInvitationAllowed, canRecordInvitation, recordInvitationShown, recordNeverAgain, recordNotNow, type InstallEnvironment,
} from '@/lib/install/client'
import { INSTALL_LABEL, installSummary } from '@/lib/install/copy'
import { useInstallEnvironment } from '@/lib/install/use-install'
import { isModalBusy } from '@/lib/modal-busy'
import { InstallButton, InstallSteps, useInstallAction, type InstallResult } from './InstallAction'
import './install.css'

/*
 * The one-time Home invitation for members who already finished onboarding (FC-054, DEC-503). Decided once per page
 * lifetime (module state): it appears on the first eligible Home view and stays on Home while this page lives until it is
 * answered. It is recorded as seen (starting the 90-day wait, like Not now) only once it is actually on screen: at least
 * half of it in view, in a tab that is showing. Never in the same page lifetime as the one-time introduction (whose last
 * step offers installation), never while a dialog or unsaved form is open (it waits), and only where installing can
 * actually start: see `automaticInvitationAllowed`.
 */
type HomeInvitationState = 'undecided' | 'visible' | 'closed'
let pageState: HomeInvitationState = 'undecided'
let seenRecorded = false

/** Tests only. */
export function resetHomeInvitationForTests() { pageState = 'undecided'; seenRecorded = false }

export function HomeInstallInvitation() {
  const environment = useInstallEnvironment()
  const introduction = useIntroductionStatus()
  const [visible, setVisible] = useState(pageState === 'visible')

  useEffect(() => {
    // Only an account whose introduction was already consumed before this page loaded: a pending introduction is
    // presented in this page lifetime and offers installation itself; an unknown status offers nothing.
    if (!environment || pageState !== 'undecided' || introduction !== 'consumed') return
    const decide = () => {
      if (pageState !== 'undecided') return true
      if (!automaticInvitationAllowed({ demo: DEMO_UI })) return false
      if (isModalBusy()) return false
      // Storage that refuses writes could not record it, and it would then appear on every visit: not shown.
      if (!canRecordInvitation()) { pageState = 'closed'; return true }
      pageState = 'visible'
      setVisible(true)
      return true
    }
    if (decide()) return
    // Wait for an open dialog or unsaved form to finish, or for Chromium to make its install prompt available.
    const timer = window.setInterval(() => { if (decide()) window.clearInterval(timer) }, 1000)
    return () => window.clearInterval(timer)
  }, [environment, introduction])

  if (!visible || !environment) return null
  return (
    <SeenOnScreen onSeen={() => {
      if (seenRecorded) return
      seenRecorded = true
      recordInvitationShown()
    }}>
      <InstallInvitationCard environment={environment} onClose={() => { pageState = 'closed'; setVisible(false) }} />
    </SeenOnScreen>
  )
}

/**
 * Calls `onSeen` once its content is actually on screen: at least half of it in the viewport while the tab is showing.
 * Without IntersectionObserver, a showing tab counts as seen.
 */
export function SeenOnScreen({ onSeen, children }: { onSeen: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const seen = useRef(onSeen)
  useEffect(() => { seen.current = onSeen })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    let inView = typeof IntersectionObserver === 'undefined'
    let done = false
    const check = () => {
      if (done || !inView || document.visibilityState !== 'visible') return
      done = true
      seen.current()
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      inView = entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)
      check()
    }, { threshold: [0, 0.5, 1] })
    observer?.observe(element)
    document.addEventListener('visibilitychange', check)
    check()
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return <div ref={ref} className="install-card-frame">{children}</div>
}

/** The card itself; also rendered by the UI Kit with any environment. */
export function InstallInvitationCard({ environment, onClose }: { environment: InstallEnvironment; onClose: () => void }) {
  const { showToast } = useToast()
  const [stepsShown, setStepsShown] = useState(false)

  const close = () => {
    // The card disappears under the pointer or focus: hand focus back to the page, not the document body.
    const main = document.getElementById('main-content')
    onClose()
    main?.focus({ preventScroll: true })
  }
  const onResult = (result: InstallResult) => {
    if (result === 'instructions') { setStepsShown(true); return }
    if (result === 'accepted') {
      showToast({ type: 'success', title: 'Installing Show Tracker', description: 'When it’s ready, open it from your Home Screen, dock or app list.' })
    } else {
      recordNotNow() // the browser's own dialog was dismissed: the same as Not now
    }
    close()
  }
  const action = useInstallAction(environment, onResult)

  return (
    <Card className="install-card" role="region" aria-labelledby="install-card-title">
      <div className="install-card-head">
        {/* The launcher icon itself (DEC-500 D-3): what installing puts on the Home Screen, dock or desktop. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed 48 px brand file, precached by the service worker */}
        <img className="install-tile" src={BRAND_ICONS.any192} alt="" width={48} height={48} />
        <div className="install-card-text">
          <h2 id="install-card-title" className="install-card-title">{INSTALL_LABEL}</h2>
          <p className="install-card-summary">{installSummary(environment.platform)}</p>
        </div>
      </div>
      <InstallSteps action={action} />
      <div className="install-card-actions">
        {stepsShown
          ? <Button type="button" onClick={close}>Done</Button>
          : <InstallButton action={action} />}
        <Button type="button" variant="outline" onClick={() => { recordNotNow(); close() }}>Not now</Button>
        <Button type="button" variant="ghost" onClick={() => { recordNeverAgain(); close() }}>Don’t ask again</Button>
      </div>
    </Card>
  )
}
