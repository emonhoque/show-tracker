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
  /** Called with the new status, or null to clear it. */
  onChange: (status: RsvpStatus | null) => void
  /** Compact rows add the expand/collapse control beside the RSVP buttons. */
  expand?: { collapsed: boolean; label: string; onToggle: () => void }
  /** Ticket question and personal ticket status (Phase 4A), shown beneath the buttons. */
  children?: React.ReactNode
}

/**
 * The member's own RSVP control for a show: Going / Maybe / Not Going toggle
 * buttons (or the single "I was there!" toggle for past shows) and the optional
 * compact-row expander. Selecting the pressed button clears the response.
 */
export function ShowRsvp({ isPast, status, loading = false, onChange, expand, children }: ShowRsvpProps) {
  const hintId = useId()
  return (
    <div className="show-rsvp">
      <div className="show-rsvp-main">
        <span id={hintId} className="sr-only">Select the active response again to clear it.</span>
        {isPast ? (
          <ActionButton type="button" className="show-rsvp-button" data-status="going"
            aria-label="I was there" aria-pressed={status === 'going'} aria-describedby={hintId} disabled={loading}
            onClick={() => onChange(status === 'going' ? null : 'going')}>
            {status === 'going' ? 'Was there' : 'I was there!'}
          </ActionButton>
        ) : (
          <div role="group" aria-label="Your RSVP" aria-describedby={hintId} className="show-rsvp-options">
            {rsvpStatusOptions.map(({ value, label }) => (
              <ActionButton type="button" key={value} data-status={value} className="show-rsvp-button"
                aria-pressed={status === value} disabled={loading}
                onClick={() => onChange(status === value ? null : value)}>
                {label}
              </ActionButton>
            ))}
          </div>
        )}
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
