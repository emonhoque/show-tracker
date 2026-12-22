'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Bell, CalendarCheck, CalendarDays, ClipboardCheck, Disc3, House, Library, ListChecks,
  MapPin, MicVocal, Music, TicketCheck, Ticket, Trophy, User, UserPlus, UserRound, Wallet, type LucideIcon,
} from 'lucide-react'
import { AppearancePicker } from '@/components/AppearancePicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useExploreAvailable } from '@/components/explore/ExploreAvailability'
import { InstallButton, InstallSteps, useInstallAction } from '@/components/install/InstallAction'
import type { InstallEnvironment } from '@/lib/install/client'
import { INSTALL_LABEL, installSummary } from '@/lib/install/copy'
import { BrandMark } from '@/components/BrandMark'
import { PrivacyChoices, PushActivation, ReminderTimingChoice } from '@/components/introduction/IntroductionPreferences'
import '@/components/install/install.css'
import './introduction.css'

/*
 * The one-time welcome introduction (MAINT-16, DEC-278). Short steps in the shared sized dialog: centred from 640px, the
 * full-screen sheet below it. A member who has not been through the appearance step of required setup chooses their look
 * first; the others have just done so and are not asked again. Skip in the header at every step; Back and Continue (Get started on the last
 * step) in the pinned footer; Escape skips; an outside click does nothing. Every way out calls `onClose` once: the
 * introduction was consumed when it was claimed, so closing records nothing.
 *
 * Light and glanceable: text, icons and, on Welcome, a strip of the four navigation tabs (V2.1.6), so each step is read at a
 * glance and fits without scrolling. The copy describes implemented member features only (MAINT-16 §5): no administrator tools, nothing deferred,
 * and nothing that only works once the owner activates it (the calendar subscription, notification delivery, push). It points at where
 * things are rather than documenting them (V2.1 reconciliation): every personal or privacy-sensitive item is called optional.
 */

type Point = { icon: LucideIcon; text: string; /** Welcome only: the navigation tab this point is about (drawn in the strip above the points). */ title?: string }
export type IntroductionStep = {
  id: 'appearance' | 'welcome' | 'shows' | 'today' | 'music' | 'collection' | 'finish'
  title: string
  description: string
  points: readonly Point[]
}

/**
 * Every step, in order (FT-0328, DEC-694): six, with the look first for a member who has not chosen it during setup. The third and
 * fifth steps carry optional preference controls, the last one installation and push where they apply. Advanced choices stay in Settings.
 */
export const INTRODUCTION_STEPS: readonly IntroductionStep[] = [
  {
    id: 'appearance',
    title: 'Choose your look',
    description: 'Pick a theme and light, dark or system. It saves right away; change it any time in Settings.',
    points: [],
  },
  {
    id: 'welcome',
    title: 'Welcome to Show Tracker',
    description: 'Show Tracker is where the group keeps track of its live music. Four tabs get you around, and the search button finds shows, artists, venues, groups and members.',
    points: [
      { icon: House, title: 'Home', text: 'Your next show and what’s new.' },
      { icon: TicketCheck, title: 'Shows', text: 'Plan ahead and keep your record.' },
      { icon: Music, title: 'Music', text: 'New releases from tracked artists.' },
      { icon: User, title: 'Profile', text: 'Your history, badges and Recap.' },
    ],
  },
  {
    id: 'shows',
    title: 'Shows and attendance',
    description: 'Plan what’s next and keep an accurate record of the shows you’ve been to.',
    points: [
      { icon: CalendarCheck, title: 'Your plans', text: 'Answer Going, Maybe or Not going on upcoming shows. After a show, I went records that you were there.' },
      { icon: TicketCheck, title: 'Tickets', text: 'Mark your ticket as secured or not yet. Others see only that status.' },
      { icon: UserPlus, title: 'Guests', text: 'Add a guest count when you bring friends. It never counts as attendance.' },
      { icon: ListChecks, title: 'Artists seen', text: 'On a past show, the Artists Seen button lets you choose which artists and sets you actually saw.' },
    ],
  },
  {
    id: 'today',
    title: 'Concert Day, Festival Mode and notifications',
    description: 'Show Tracker keeps the details of a show close when it matters, and can remind you.',
    points: [
      { icon: MapPin, title: 'Concert Day', text: 'On the day of a show you’re Going to, a tab for it appears in the navigation, with your ticket, who’s going, the schedule, a checklist and how to get there.' },
      { icon: CalendarDays, title: 'Festival Mode', text: 'Festivals get a schedule you can plan from.' },
      { icon: Bell, title: 'Notifications', text: 'In your account menu, Notifications keeps badges you earn, show changes and reminders.' },
      { icon: ClipboardCheck, title: 'After a show', text: 'An optional card on Home asks which sets you saw. Closing it changes nothing.' },
    ],
  },
  {
    id: 'music',
    title: 'Music, discovery and calendar',
    description: 'Keep up with new releases, and find your way around the group’s shows.',
    points: [
      { icon: Disc3, title: 'Music', text: 'Music shows new releases from every artist the group tracks, and anyone can track an artist.' },
      { icon: Library, title: 'Pages', text: 'Artists, venues and groups such as tours and festivals each have a page with their shows and statistics.' },
      { icon: CalendarDays, title: 'Calendar', text: 'Switch Shows to Calendar to browse by month or week, with your Going and Maybe shows marked.' },
      { icon: UserRound, title: 'Members', text: 'Open a member’s profile to see their shows, and how many you’ve been to together.' },
    ],
  },
  {
    id: 'collection',
    title: 'Your collection, Recap and privacy',
    description: 'Profile is where your own history lives, and Recap tells its story. You decide what others see.',
    points: [
      { icon: Ticket, title: 'My Shows', text: 'My Shows lists the shows you’ve marked, upcoming and past.' },
      { icon: Wallet, title: 'Spending', text: 'Spending adds up what you’ve recorded, hidden until you choose to reveal it.' },
      { icon: Wallet, title: 'Merch', text: 'Merch keeps a catalogue of what you’ve bought, with photos.' },
      { icon: Trophy, title: 'Badges and Recap', text: 'Badges mark your milestones, and Recap tells the story of a year or All time.' },
    ],
  },
  {
    id: 'finish',
    title: 'Install the app and finish',
    description: 'You’re all set. Settings, in your account menu, holds all of this, and Account has Replay the tour.',
    points: [],
  },
]

export const introductionSteps = (chooseAppearance: boolean): readonly IntroductionStep[] =>
  chooseAppearance ? INTRODUCTION_STEPS : INTRODUCTION_STEPS.filter((step) => step.id !== 'appearance')

function IntroductionInstall({ environment }: { environment: InstallEnvironment }) {
  const [installedNow, setInstalledNow] = useState(false)
  const action = useInstallAction(environment, (result) => { if (result === 'accepted') setInstalledNow(true) })
  return (
    <div className="intro-install">
      {installedNow
        ? <p role="status">Installing. When it’s ready, open Show Tracker from your Home Screen, dock or app list.</p>
        : <InstallButton action={action} variant="outline" />}
      <InstallSteps action={action} />
      <p className="intro-install-note">You can install it any time from Settings → Account.</p>
    </div>
  )
}

export function WelcomeIntroduction({ open, onClose, chooseAppearance = false, initialStep = 0, install = null, onInstallStepShown, replay = false }: {
  open: boolean
  /** Called once for Get started, Skip or Escape. */
  onClose: () => void
  /** Start with the appearance step (this member has not chosen their look during setup). */
  chooseAppearance?: boolean
  /** UI Kit only: start on another step. */
  initialStep?: number
  /** Offer installation as the last step (FC-054), for this environment; null leaves the step out. */
  install?: InstallEnvironment | null
  /** Called once, the first time the install step is shown (the gate records the offer). */
  onInstallStepShown?: () => void
  /** A viewing again from Settings (FT-0308): focus returns to the control that opened it, not the page's main content. */
  replay?: boolean
}) {
  const explore = useExploreAvailable()
  // Explore Show Tracker is mentioned once, on the last step, and only while it has a guide for this member (WS-K).
  const steps = introductionSteps(chooseAppearance).map((step) => (explore && step.id === 'finish' ? { ...step, description: `${step.description} Explore Show Tracker, in the same menu, has short guides to what the app can do.` } : step))
  const last = steps.length - 1
  const [index, setIndex] = useState(() => Math.min(Math.max(initialStep, 0), last))
  const [announce, setAnnounce] = useState('')
  const continueRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const step = steps[index]
  const position = `Step ${index + 1} of ${steps.length}`
  const installShown = useRef(false)
  useEffect(() => {
    if (!open || step.id !== 'finish' || install === null || installShown.current) return
    installShown.current = true
    onInstallStepShown?.()
  }, [open, step.id, install, onInstallStepShown])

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
            </div>
            {step.points.length > 0 && (
              <>
                {step.id === 'welcome' && (
                  <ul className="intro-tabs" aria-hidden="true">
                    {step.points.map(({ icon: Icon, title }, index) => (
                      <li key={title} data-current={index === 0 ? '' : undefined}><Icon />{title}</li>
                    ))}
                  </ul>
                )}
                {step.id === 'shows' && (
                  <div className="intro-choices" aria-hidden="true"><span data-on="">Going</span><span>Maybe</span><span>Not going</span></div>
                )}
                {step.id === 'today' && (
                  <ul className="intro-tabs" data-count="5" aria-hidden="true">
                    {([[House, 'Home'], [TicketCheck, 'Shows'], [MicVocal, 'Concert'], [Music, 'Music'], [User, 'Profile']] as const).map(([Icon, label]) => (
                      <li key={label} data-current={label === 'Concert' ? '' : undefined}>
                        {label === 'Concert' ? <span className="intro-tabs-circle"><Icon /></span> : <Icon />}
                        {label}
                      </li>
                    ))}
                  </ul>
                )}
                {step.id === 'collection' && (
                  <dl className="intro-figures" aria-hidden="true">
                    <div><dd>17</dd><dt>Shows</dt></div><div><dd>12</dd><dt>Artists</dt></div><div><dd>7</dd><dt>Venues</dt></div>
                  </dl>
                )}
                {step.id === 'music' && (
                  <div className="intro-week" aria-hidden="true">
                    {[['M', 6], ['T', 7], ['W', 8], ['T', 9], ['F', 10], ['S', 11], ['S', 12]].map(([day, date]) => (
                      <span key={date} data-mark={date === 8 ? 'going' : date === 11 ? 'maybe' : undefined}><small>{day}</small>{date}</span>
                    ))}
                  </div>
                )}
                <ul className="intro-points">
                  {step.points.map(({ icon: Icon, text, title }) => (
                    <li key={text}>
                      <span className="intro-point-icon" aria-hidden="true"><Icon /></span>
                      <span>{title && <strong className="intro-point-title">{title}</strong>}{text}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {step.id === 'today' && <ReminderTimingChoice />}
            {step.id === 'collection' && <PrivacyChoices />}
            {step.id === 'finish' && (
              <div className="intro-finish">
                <div className="intro-app" aria-hidden="true"><BrandMark className="size-14" /><span>Show Tracker</span></div>
                {install ? <><p className="intro-preference-title">{INSTALL_LABEL}</p><p className="intro-preference-note">{installSummary(install.platform)}</p><IntroductionInstall environment={install} /></> : <><p className="intro-preference-title">Install the app</p><p className="intro-preference-note">On a phone, use Share or the browser menu, then Add to Home Screen; on a computer, use Chrome or Edge. It may already be installed here.</p></>}
                <PushActivation />
              </div>
            )}
            {step.id === 'appearance' && (
              <div className="intro-appearance">
                <AppearancePicker variant="compact" headingId="intro-appearance-heading" />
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
            {index === last ? 'Get started' : <>Continue<ArrowRight aria-hidden="true" /></>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
