'use client'

import { useId, useState } from 'react'
import { MemberIdentity } from '@/components/MemberIdentity'
import { Button } from '@/components/ui/button'
import { memberIdentityKey, rsvpLabel, rsvpStatusOptions } from '@/lib/rsvp-attendance'
import { guestsText, totalGuests } from '@/lib/show-guests'
import type { RSVPSummary } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Who is going (or went). `summary` is one line of counts (history lists, MAINT-15 part B): the card's expand control
 * shows the names, as it does for `compact`.
 */
export function ShowAttendance({ rsvps, isPast, variant, arrivedIds, limit }: {
  rsvps: RSVPSummary
  isPast: boolean
  variant: 'summary' | 'compact' | 'detailed'
  /** Live Mode (FT-0320): members who pressed "I'm Here", marked in Going only. Display only: the order and the counts are untouched. */
  arrivedIds?: ReadonlySet<string>
  /** `detailed`: this many names first, across the answers in their order, then "Show all". The counts are always whole. */
  limit?: number
}) {
  const id = useId()
  const [all, setAll] = useState(false)
  const groups = rsvpStatusOptions.filter(({ value }) => rsvps[value].length > 0)

  if (variant === 'summary') {
    return (
      <p className="show-attendance" data-variant="summary">
        <span className="sr-only">{isPast ? 'Attendance: ' : 'Group RSVPs: '}</span>
        {groups.length === 0
          ? <span className="text-text-subtle">{isPast ? 'No attendance recorded' : 'No responses yet'}</span>
          : groups.map(({ value, color }, index) => (
            <span key={value}>
              {index > 0 && <span aria-hidden="true"> · </span>}
              <span className={cn('show-attendance-label', color)}>{rsvps[value].length} {rsvpLabel(value, isPast)}</span>
              {index < groups.length - 1 && <span className="sr-only">, </span>}
            </span>
          ))}
      </p>
    )
  }

  const total = groups.reduce((sum, { value }) => sum + rsvps[value].length, 0)
  const long = limit !== undefined && total > limit
  const room = groups.map((_, index) => (long && !all ? Math.max(0, limit - groups.slice(0, index).reduce((sum, { value }) => sum + rsvps[value].length, 0)) : Infinity))

  return (
    <div className="show-attendance" data-variant={variant} role="group" aria-label={isPast ? 'Attendance' : 'Group RSVPs'}>
      {groups.length === 0 ? (
        <p className="text-text-subtle">{isPast ? 'No attendance recorded' : 'No responses yet'}</p>
      ) : groups.map(({ value, color }, at) => {
        const members = rsvps[value]
        const labelId = `${id}-${value}`
        // Guests (FT-0315) are not members: their total sits beside the count, never inside it.
        const guests = value === 'going' ? totalGuests(members) : 0
        return (
          <div key={value} className="show-attendance-group">
            {/* The count and the guests share one line, on a phone too (the group stacks its heading above the names). */}
            <span className="show-attendance-heading">
              <span id={labelId} className={cn('show-attendance-label', color)}>
                {rsvpLabel(value, isPast)} ({members.length})
              </span>
              {guests > 0 && <span className="show-attendance-guests">+{guestsText(guests)}</span>}
            </span>
            {room[at] > 0 && <ul role="list" aria-labelledby={labelId} className="show-attendance-members">
              {members.slice(0, room[at]).map((member, index) => (
                <li key={`${memberIdentityKey(member)}:${index}`}>
                  {/* Ticket status is a plan for an upcoming show: Going and Maybe only, never on past shows. */}
                  <MemberIdentity member={member} size={variant} showTicket={!isPast && value !== 'not_going'} link={variant === 'detailed'}
                    arrived={value === 'going' && !!member.userId && !!arrivedIds?.has(member.userId)} />
                </li>
              ))}
            </ul>}
          </div>
        )
      })}
      {long && (
        <Button type="button" variant="ghost" size="sm" className="show-attendance-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${total} people`}
        </Button>
      )}
    </div>
  )
}
