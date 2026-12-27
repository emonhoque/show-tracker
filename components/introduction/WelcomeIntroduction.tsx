'use client'

import { useEffect, useRef, useState, type ComponentType } from 'react'
import { ArrowLeft, ArrowRight, Bell, CalendarPlus, Compass, Music, Route, Settings, TicketCheck, User, type LucideIcon } from 'lucide-react'
import { AppearancePicker } from '@/components/AppearancePicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useExploreAvailable } from '@/components/explore/ExploreAvailability'
import { InstallButton, InstallSteps, useInstallAction } from '@/components/install/InstallAction'
import { DEMO_UI } from '@/lib/demo/presentation'
import type { InstallEnvironment } from '@/lib/install/client'
import { INSTALL_LABEL } from '@/lib/install/copy'
import { localDay } from '@/lib/welcome/sample'
import { FeatureChoice, NotificationsHere, ReminderTimingChoice } from '@/components/introduction/IntroductionPreferences'
import { HistorySample, MusicSample, NightSample, NOTHING_TRIED, PlansSample, YoursSample, type SampleProps, type Tried } from '@/components/introduction/WelcomeSamples'
import '@/components/install/install.css'
import './introduction.css'

/*
 * The one-time welcome (MAINT-16, DEC-278; five steps since DEC-827 and DEC-828): from planning a night to keeping it, with
 * something to try in every step. The samples change nothing of the member's (WelcomeSamples.tsx). The settings in steps 2 and
 * 5 are the member's own, headed as such, and save only when changed.
 *
 * Skip in the header at every step; Back and Continue in the pinned footer; Escape skips; an outside click does nothing.
 * Every way out calls `onClose` once: the welcome was consumed when it was claimed, so closing records nothing.
 */

export type IntroductionStep = {
  id: 'plans' | 'night' | 'music' | 'history' | 'yours'
  title: string
  description: string
  also: readonly { icon: LucideIcon; text: string }[]
  note?: string
  sample: ComponentType<SampleProps>
}

export const INTRODUCTION_STEPS: readonly IntroductionStep[] = [
  {
    id: 'plans',
    title: 'Say Going, and Home builds around it',
    description: 'A show or a festival: your next one leads Home, with the countdown, who’s going and your ticket.',
    also: [
      { icon: TicketCheck, text: 'Shows has every plan, by list or calendar' },
      { icon: Route, text: 'Tours and festivals have pages of their own' },
    ],
    note: 'The examples in this welcome use real artists, venues and festivals with sample answers, tickets and figures. Trying them changes nothing of yours.',
    sample: PlansSample,
  },
  {
    id: 'night',
    title: 'On the night, it’s all in one place',
    description: 'On the day, a Concert tab opens with your ticket, the times and a checklist. Festivals get Festival Mode, with your own plan.',
    also: [{ icon: Bell, text: 'Reminders, and word when a time or venue changes' }],
    sample: NightSample,
  },
  {
    id: 'music',
    title: 'Follow the music, count who you saw',
    description: 'Track artists for their new releases. After a show, tick who you saw, and your bucket list keeps the ones still to see.',
    also: [{ icon: Music, text: 'Music has every release from tracked artists' }],
    sample: MusicSample,
  },
  {
    id: 'history',
    title: 'Every night you were there, collected',
    description: 'Your Passport, badges, goals and Recap fill in from the shows you mark. Goals and your bucket list are yours alone.',
    also: [{ icon: User, text: 'All of it lives in Profile' }],
    sample: HistorySample,
  },
  {
    id: 'yours',
    title: 'Make it yours',
    description: 'Tickets, spending and merch stay with each show, and amounts are hidden until you reveal them. Keep what you use, and pick a look.',
    also: [{ icon: Settings, text: 'Replay this welcome any time in Settings' }],
    sample: YoursSample,
  },
]

const YOUR_SETTINGS = 'Your settings · saved to your account'

function IntroductionInstall({ environment }: { environment: InstallEnvironment }) {
  const [installedNow, setInstalledNow] = useState(false)
  const action = useInstallAction(environment, (result) => { if (result === 'accepted') setInstalledNow(true) })
  return (
    <section className="intro-install" aria-label={INSTALL_LABEL}>
      <p className="intro-preference-note">Its own window or icon, like any other app. Optional, and you can do it any time from Settings → This app.</p>
      {installedNow
        ? <p role="status">Installing. When it’s ready, open Show Tracker from your Home Screen, dock or app list.</p>
        : <InstallButton action={action} variant="outline" />}
      <InstallSteps action={action} />
    </section>
  )
}

export function WelcomeIntroduction({ open, onClose, initialStep = 0, install = null, onInstallStepShown, replay = false }: {
  open: boolean
  /** Called once for Go to Home, Skip or Escape. */
  onClose: () => void
  /** UI Kit only: start on another step. */
  initialStep?: number
  /** Offer installation on the last step (FC-054), for this environment; null leaves it out. */
  install?: InstallEnvironment | null
  /** Called once, the first time installation is offered (the gate records the offer). */
  onInstallStepShown?: () => void
  /** A viewing again from Settings (FT-0308): focus returns to the control that opened it, not the page's main content. */
  replay?: boolean
}) {
  const explore = useExploreAvailable()
  const steps = INTRODUCTION_STEPS
  const last = steps.length - 1
  const [index, setIndex] = useState(() => Math.min(Math.max(initialStep, 0), last))
  const [announce, setAnnounce] = useState('')
  // What was tried in the samples: kept while this is open, so going back finds it, and never anywhere else.
  const [tried, setTried] = useState<Tried>(NOTHING_TRIED)
  const [today] = useState(() => localDay())
  const continueRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const step = steps[index]
  const position = `Step ${index + 1} of ${steps.length}`
  const installShown = useRef(false)
  useEffect(() => {
    if (!open || index !== last || install === null || installShown.current) return
    installShown.current = true
    onInstallStepShown?.()
  }, [open, index, last, install, onInstallStepShown])

  // After a step change: start the new step at its top, keep focus on a control that still exists (Back disappears on
  // the first step), and announce the step. The dialog's own name announces the first step when it opens.
  useEffect(() => {
    if (!moved.current) return
    bodyRef.current?.scrollTo?.({ top: 0 })
    if (index === 0) continueRef.current?.focus()
    setAnnounce(`${position}: ${step.title}`)
  }, [index, position, step.title])

  const go = (next: number) => {
    moved.current = true
    setIndex(Math.min(Math.max(next, 0), last))
  }
  const Sample = step.sample
  // Explore Show Tracker is mentioned once, on the last step, and only while it has a guide for this member (WS-K).
  const also = [
    ...step.also,
    // The subscription's link is a credential, so the welcome only says that there is one (FT-0399): it is made in Settings or on the
    // calendar, and nothing is asked of the server for this line. The demo has no subscriptions.
    ...(!DEMO_UI && step.id === 'plans' ? [{ icon: CalendarPlus, text: 'Shows you mark Going can appear in your own calendar' }] : []),
    ...(explore && index === last ? [{ icon: Compass, text: 'Explore Show Tracker, in your account menu, has short guides' }] : []),
  ]

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent
        size="complex"
        showCloseButton={false}
        className="intro-dialog"
        data-step={step.id}
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          continueRef.current?.focus()
        }}
        // Nothing had focus when the introduction opened by itself, so return focus to the page's main content rather
        // than leaving it on the document body.
        onCloseAutoFocus={(event) => {
          if (replay) return
          const main = document.getElementById('main-content')
          if (!main) return
          event.preventDefault()
          main.focus({ preventScroll: true })
        }}
      >
        <DialogHeader className="intro-header">
          <div className="intro-progress">
            <p className="intro-progress-label">{position}</p>
            <ol className="intro-progress-track" aria-hidden="true">
              {steps.map((item, i) => (
                <li key={item.id} data-state={i < index ? 'done' : i === index ? 'current' : 'upcoming'} />
              ))}
            </ol>
          </div>
          <Button type="button" variant="ghost" className="intro-skip" aria-label="Skip introduction" onClick={onClose}>
            Skip
          </Button>
        </DialogHeader>

        <DialogBody ref={bodyRef} className="intro-body">
          <div key={step.id} className="intro-step" data-step={step.id}>
            <div className="intro-copy">
              <DialogTitle className="intro-title">{step.title}</DialogTitle>
              <DialogDescription className="intro-description">
                {step.description}
              </DialogDescription>
              <ul className="intro-also" aria-label="Also">
                {also.map(({ icon: Icon, text }) => <li key={text}><Icon aria-hidden="true" />{text}</li>)}
              </ul>
              {step.note && <p className="intro-note">{step.note}</p>}
            </div>
            <Sample tried={tried} today={today} change={(patch) => setTried((now) => ({ ...now, ...patch }))} />
            {step.id === 'night' && (
              <div className="intro-settings">
                <p className="sample-label">{YOUR_SETTINGS}</p>
                <ReminderTimingChoice />
                <NotificationsHere />
              </div>
            )}
            {step.id === 'yours' && (
              <div className="intro-settings">
                <p className="sample-label">{YOUR_SETTINGS}</p>
                <FeatureChoice />
                <div className="intro-appearance">
                  <AppearancePicker variant="compact" headingId="intro-appearance-heading" />
                </div>
                {install && <IntroductionInstall environment={install} />}
              </div>
            )}
          </div>
          <p className="sr-only" aria-live="polite">{announce}</p>
        </DialogBody>

        <DialogFooter className="intro-footer">
          {index > 0 && (
            <Button type="button" variant="outline" onClick={() => go(index - 1)}>
              <ArrowLeft aria-hidden="true" />
              Back
            </Button>
          )}
          <Button ref={continueRef} type="button" onClick={() => (index === last ? onClose() : go(index + 1))}>
            {index < last ? <>Continue<ArrowRight aria-hidden="true" /></> : replay ? 'Done' : 'Go to Home'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
