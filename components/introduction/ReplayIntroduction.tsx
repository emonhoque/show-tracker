'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { PlayCircle } from 'lucide-react'
import { useIntroductionStatus } from '@/components/introduction/IntroductionStatus'
import { Button } from '@/components/ui/button'
import { isIntroductionFinished } from '@/lib/introduction-client'

/** Its code comes when the member asks to see it, not with Settings. */
const WelcomeIntroduction = dynamic(() => import('@/components/introduction/WelcomeIntroduction').then((module) => module.WelcomeIntroduction), { ssr: false })

/**
 * Settings → This app: watch the welcome walkthrough again (FT-0308, DEC-569). A replay is only a viewing. It never calls
 * the claim route (the one-time claim stays consumed, MIG-044), keeps nothing in the browser (MAINT-16) and changes nothing
 * stored: the same five steps, without the install offer, which Settings → This app already has on this page. The settings in it
 * are the member's own and save only when changed. Skip, Done and Escape simply close it and return focus to this button.
 * Offered only to a member who has been through the introduction; one who has not meets it first, on their own.
 */
export function ReplayIntroduction() {
  const status = useIntroductionStatus()
  const [open, setOpen] = useState(false)
  // Every viewing starts at the first step: the key remounts the walkthrough, which keeps its own step.
  const [viewing, setViewing] = useState(0)
  if (status !== 'consumed' && !isIntroductionFinished()) return null
  return (
    <section className="settings-item settings-signout" aria-labelledby="settings-replay-heading">
      <span className="settings-item-icon" aria-hidden="true"><PlayCircle /></span>
      <div className="settings-item-text settings-signout-text">
        <h3 id="settings-replay-heading" className="settings-item-title">Welcome tour</h3>
      </div>
      <Button type="button" variant="outline" onClick={() => { setViewing((n) => n + 1); setOpen(true) }}>
        <PlayCircle aria-hidden="true" />
        Replay the tour
      </Button>
      {viewing > 0 && <WelcomeIntroduction key={viewing} open={open} replay onClose={() => setOpen(false)} />}
    </section>
  )
}
