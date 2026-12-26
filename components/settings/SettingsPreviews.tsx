'use client'

import { BrandMark } from '@/components/BrandMark'
import { useIsClient } from '@/lib/hooks/browser-state'
import './settings-board.css'

/*
 * What a choice does, drawn above it (FT-0387): the lock screen, an amount, a line of names, a calendar day and a phone with no signal.
 * Every drawing is an example with made-up words, never the member's own data, and follows the choice as it is changed. The controls beside
 * it say the same in words, so for assistive technology it is one labelled picture.
 */
function Preview({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="settings-preview" role="img" aria-label={`Example: ${label}`}>{children}</div>
}

const Nothing = ({ children }: { children: React.ReactNode }) => <span className="settings-preview-none">{children}</span>

export function PushPreview({ on, details }: { on: boolean; details: boolean }) {
  const [title, body] = details ? ['Tonight: your next show', 'Doors at 7 PM'] : ['Show Tracker', 'Something is waiting for you']
  return (
    <Preview label={on ? `a push on the lock screen says “${title}. ${body}”.` : 'nothing is pushed to this device.'}>
      <span className="settings-preview-clock">6:02</span>
      {on
        ? <span className="settings-preview-push"><BrandMark /><span><b>{title}</b>{body}</span></span>
        : <Nothing>Nothing is pushed to this device</Nothing>}
    </Preview>
  )
}

export function SpendingPreview({ shown }: { shown: boolean }) {
  return (
    <Preview label={shown ? 'an amount on My Shows is shown.' : 'an amount on My Shows is covered.'}>
      <span className="settings-preview-line">
        <b>Concert ticket</b>
        <span className="settings-preview-amount">$ {shown ? '42.00' : <span className="fin-mask fin-mask-sm" />}</span>
      </span>
    </Preview>
  )
}

export function NamePreview({ included }: { /** null while the choice is unknown. */ included: boolean | null }) {
  return (
    <Preview label={included === null ? 'the names on show artwork.' : included ? 'show artwork lists Avery, you, Sam and 3 more.' : 'show artwork lists Avery, Sam and 4 more.'}>
      <span className="settings-preview-line">
        <span className="settings-preview-poster" />
        <span><b>Going</b>{included === null ? '…' : included ? <>Avery, <u>You</u>, Sam +3 more</> : 'Avery, Sam +4 more'}</span>
      </span>
    </Preview>
  )
}

/** Today, as a page of a calendar. The browser fills it in: the server does not know the member's day. */
export function CalendarDay() {
  const today = useIsClient() ? new Date() : null
  return <span className="settings-day" aria-hidden="true"><i>{today?.toLocaleDateString('en-US', { month: 'short' }) ?? '\u00a0'}</i>{today?.getDate() ?? '\u00a0'}</span>
}

export function CalendarPreview({ on }: { on: boolean }) {
  return (
    <Preview label={on ? 'a show you are going to stands in your calendar.' : 'your calendar has nothing from Show Tracker.'}>
      <span className="settings-preview-line">
        <CalendarDay />
        {on ? <span className="settings-preview-event"><b>Your next show</b>7 PM at the venue</span> : <Nothing>Nothing from Show Tracker</Nothing>}
      </span>
    </Preview>
  )
}

export function OfflinePreview({ saved }: { saved: boolean }) {
  return (
    <Preview label={saved ? 'without a signal, your next show is still there to read.' : 'without a signal, there are no shows to read.'}>
      <span className="settings-preview-signal">No signal</span>
      {saved
        ? <span className="settings-preview-line"><span className="settings-preview-poster" /><span><b>Your next show</b>Set times, plans and checklist</span></span>
        : <Nothing>No shows to read</Nothing>}
    </Preview>
  )
}
