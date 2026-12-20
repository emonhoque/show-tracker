'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Bell, CalendarCheck, CalendarDays, ClipboardCheck, Compass, Disc3, House, Library, ListChecks,
  MapPin, Search, TicketCheck, Ticket, Trophy, UserPlus, UserRound, Wallet, type LucideIcon,
} from 'lucide-react'
import { AppearancePicker } from '@/components/AppearancePicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InstallButton, InstallSteps, useInstallAction } from '@/components/install/InstallAction'
import type { InstallEnvironment } from '@/lib/install/client'
import { INSTALL_LABEL, installSummary } from '@/lib/install/copy'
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
 * Text and icons only: no pictures of the interface, so each step is read at a glance and fits without scrolling (owner
 * acceptance). The copy describes implemented member features only (MAINT-16 §5): no administrator tools, nothing deferred,
 * and nothing that only works once the owner activates it (the calendar subscription, notification delivery, push). It points at where
 * things are rather than documenting them (V2.1 reconciliation): every personal or privacy-sensitive item is called optional.
 */

type Point = { icon: LucideIcon; text: string }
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
    description: 'Show Tracker is where the group keeps track of its live music. Here’s a quick look around.',
    points: [
      { icon: House, text: 'Home brings together your next show, what’s coming up, recent badges, new music and anything waiting for you.' },
      { icon: Compass, text: 'Get around with Home, Shows, Music and Profile: along the top on a computer, along the bottom on phones and tablets.' },
      { icon: Search, text: 'Search shows, artists, venues, groups and members with the search button, or press Ctrl+K (⌘K on a Mac).' },
    ],
  },
  {
    id: 'shows',
    title: 'Shows and attendance',
    description: 'Plan what’s next and keep an accurate record of the shows you’ve been to.',
    points: [
      { icon: CalendarCheck, text: 'Answer Going, Maybe or Not going for upcoming shows. After a show, I went records that you were there.' },
      { icon: TicketCheck, text: 'Mark your ticket as secured or not yet. Others see only that status; how you got in stays private.' },
      { icon: UserPlus, text: 'Going with friends? Add a guest count. It’s only a number beside your name and never counts as attendance.' },
      { icon: ListChecks, text: 'On a past show, the Artists Seen button lets you choose which artists and sets you actually saw.' },
    ],
  },
  {
    id: 'today',
    title: 'Concert Day, Festival Mode and notifications',
    description: 'Show Tracker keeps the details of a show close when it matters, and can remind you.',
    points: [
      { icon: MapPin, text: 'On the day of a show you’re Going to, a tab for it appears in the navigation, with your ticket, who’s going, the schedule, a checklist and how to get there. Festivals get a schedule you can plan from.' },
      { icon: Bell, text: 'Notifications, in your account menu, keeps what happened: badges you earn, show changes and reminders. Settings lets you choose what it records.' },
      { icon: ClipboardCheck, text: 'After a show, an optional card on Home asks which sets you saw. Closing it changes nothing.' },
    ],
  },
  {
    id: 'music',
    title: 'Music, discovery and calendar',
    description: 'Keep up with new releases, and find your way around the group’s shows.',
    points: [
      { icon: Disc3, text: 'Music shows new releases from every artist the group tracks, and anyone can track an artist. A collaboration appears once and on every artist it credits.' },
      { icon: Library, text: 'Artists, venues and groups such as tours and festivals have their own pages with show history and statistics.' },
      { icon: CalendarDays, text: 'Switch Shows to Calendar to browse by month or week, with your Going and Maybe shows marked.' },
      { icon: UserRound, text: 'Open a member’s profile to see their shows, and how many you’ve been to together.' },
    ],
  },
  {
    id: 'collection',
    title: 'Your collection, Recap and privacy',
    description: 'Profile is where your own history lives, and Recap tells its story. You decide what others see.',
    points: [
      { icon: Ticket, text: 'My Shows lists the shows you’ve marked, upcoming and past.' },
      { icon: Wallet, text: 'Spending adds up what you’ve recorded, hidden until you choose to reveal it. Merch keeps a catalogue of what you’ve bought, with photos.' },
      { icon: Trophy, text: 'Badges mark milestones in your live music history, and Recap tells the story of a year or All time.' },
    ],
  },
  {
    id: 'finish',
    title: 'Install the app and finish',
    description: 'You’re all set. Everything here, and more, is in Settings, in your account menu. Account also has Replay the tour.',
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
  const steps = introductionSteps(chooseAppearance)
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
              <ul className="intro-points">
                {step.points.map(({ icon: Icon, text }) => (
                  <li key={text}>
                    <span className="intro-point-icon" aria-hidden="true"><Icon /></span>
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            )}
            {step.id === 'today' && <ReminderTimingChoice />}
            {step.id === 'collection' && <PrivacyChoices />}
            {step.id === 'finish' && (
              <div className="intro-finish">
                {install ? <><p className="intro-preference-title">{INSTALL_LABEL}</p><p className="intro-preference-note">{installSummary(install.platform)}</p><IntroductionInstall environment={install} /></> : <><p className="intro-preference-title">Install the app</p><p className="intro-preference-note">Show Tracker installs from a phone or tablet browser (Share or the browser menu, then Add to Home Screen) and from Chrome or Edge on a computer. It is already installed here, or this browser does not offer it. You can try again any time from Settings → Account.</p></>}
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
