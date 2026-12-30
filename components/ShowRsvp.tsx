'use client'

import { ChevronDown, ChevronUp } from 'lucide-react'
import { useId } from 'react'
import { ActionButton } from '@/components/ui/button'
import { rsvpStatusOptions } from '@/lib/rsvp-attendance'
import type { Show } from '@/lib/types'

export type RsvpStatus = NonNullable<Show['myStatus']>

interface ShowRsvpProps {
  isPast: boolean
  /** The signed-in member's current response, or null for none. */
  status: RsvpStatus | null
  loading?: boolean
  /** The show's title, so a screen reader can tell one list row's controls from the next. */
  title?: string
  /** Called with the new status, or null to clear it. */
  onChange: (status: RsvpStatus | null) => void
  /** Compact rows add the expand/collapse control beside the RSVP buttons. */
  expand?: { collapsed: boolean; label: string; onToggle: () => void }
  /** The show's direct actions, on the same line as the answer when they fit (the card's action bar, FT-0376). */
  actions?: React.ReactNode
  /** The show was cancelled: the answer is told, and there is nothing to choose (FT-0293). */
  closed?: boolean
  /** Ticket question and personal ticket status (Phase 4A), shown beneath the buttons. */
  children?: React.ReactNode
}

/**
 * The member's own RSVP control for a show: Going / Maybe / Not going toggle
 * buttons (or the single "I went" toggle for past shows) and the optional
 * compact-row expander. Selecting the pressed button clears the response.
 */
export function ShowRsvp({ isPast, status, loading = false, title, onChange, actions, expand, closed = false, children }: ShowRsvpProps) {
  const hintId = useId()
  // While an answer is saved the buttons ignore a press but are not disabled, so the pressed one keeps the keyboard focus.
  const choose = (next: RsvpStatus | null) => { if (!loading) onChange(next) }
  return (
    <div className="show-rsvp">
      <div className="show-rsvp-main">
        {!closed && <span id={hintId} className="sr-only">Select the active response again to clear it.</span>}
        {closed ? (
          <p className="show-rsvp-closed">{status ? `Your answer was ${rsvpStatusOptions.find(({ value }) => value === status)!.label}` : 'No answer from you'}</p>
        ) : isPast ? (
          <ActionButton type="button" className="show-rsvp-button" data-status="going"
            aria-label="I went" aria-pressed={status === 'going'} aria-describedby={hintId} aria-disabled={loading || undefined}
            onClick={() => choose(status === 'going' ? null : 'going')}>
            {status === 'going' ? 'Went' : 'I went'}
          </ActionButton>
        ) : (
          <div role="group" aria-label={title ? `Your RSVP for ${title}` : 'Your RSVP'} aria-describedby={hintId} className="show-rsvp-options">
            {rsvpStatusOptions.map(({ value, label }) => (
              <ActionButton type="button" key={value} data-status={value} className="show-rsvp-button"
                aria-pressed={status === value} aria-disabled={loading || undefined}
                onClick={() => choose(status === value ? null : value)}>
                {label}
              </ActionButton>
            ))}
          </div>
        )}
        {actions}
        {expand && (
          <ActionButton type="button" iconOnly className="show-expand" aria-expanded={!expand.collapsed}
            aria-label={expand.label} onClick={expand.onToggle}>
            {expand.collapsed ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
          </ActionButton>
        )}
      </div>
      {children}
    </div>
  )
}
