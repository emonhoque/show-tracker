'use client'

import { ChevronDown, ChevronUp } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import type { Show } from '@/lib/types'

export type RsvpStatus = NonNullable<Show['myStatus']>

export const rsvpStatusOptions = [
  { value: 'going', label: 'Going', color: 'text-rsvp-going' },
  { value: 'maybe', label: 'Maybe', color: 'text-rsvp-maybe' },
  { value: 'not_going', label: 'Not Going', color: 'text-rsvp-not-going' },
] as const

interface ShowRsvpProps {
  isPast: boolean
  /** The signed-in member's current response, or null for none. */
  status: RsvpStatus | null
  loading?: boolean
  /** Called with the new status, or null to clear it. */
  onChange: (status: RsvpStatus | null) => void
  /** Compact rows add the expand/collapse control beside the RSVP buttons. */
  expand?: { collapsed: boolean; label: string; onToggle: () => void }
}

/**
 * The member's own RSVP control for a show: Going / Maybe / Not Going toggle
 * buttons (or the single "I was there!" toggle for past shows), the optional
 * compact-row expander, and the Clear link. The Clear link is always rendered
 * and only hidden (`visibility`) while there is nothing to clear, so choosing
 * a response never moves the buttons or changes the row's height. Used by
 * ShowCard and the dev-only UI Kit.
 */
export function ShowRsvp({ isPast, status, loading = false, onChange, expand }: ShowRsvpProps) {
  const hasStatus = status !== null
  return (
    <div className="show-rsvp">
      <div className="show-rsvp-main">
        {isPast ? (
          <ActionButton type="button" className="show-rsvp-button" data-status="going"
            aria-label="I was there" aria-pressed={status === 'going'} disabled={loading}
            onClick={() => onChange(status === 'going' ? null : 'going')}>
            {status === 'going' ? 'Was there' : 'I was there!'}
          </ActionButton>
        ) : (
          <div role="group" aria-label="Your RSVP" className="show-rsvp-options">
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
      <ActionButton type="button" variant="link"
        className={hasStatus ? 'show-clear' : 'show-clear invisible'}
        aria-hidden={hasStatus ? undefined : true}
        tabIndex={hasStatus ? undefined : -1}
        disabled={loading || !hasStatus}
        onClick={() => onChange(null)}>
        {isPast ? 'Clear attendance' : 'Clear RSVP'}
      </ActionButton>
    </div>
  )
}
