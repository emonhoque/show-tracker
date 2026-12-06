import { useId } from 'react'
import { MemberIdentity } from '@/components/MemberIdentity'
import { memberIdentityKey, rsvpStatusOptions } from '@/lib/rsvp-attendance'
import type { RSVPSummary } from '@/lib/types'
import { cn } from '@/lib/utils'

export function ShowAttendance({ rsvps, isPast, variant }: {
  rsvps: RSVPSummary
  isPast: boolean
  variant: 'compact' | 'detailed'
}) {
  const id = useId()
  const groups = rsvpStatusOptions.filter(({ value }) => rsvps[value].length > 0)

  return (
    <div className="show-attendance" data-variant={variant} role="group" aria-label={isPast ? 'Attendance' : 'Group RSVPs'}>
      {groups.length === 0 ? (
        <p className="text-text-subtle">{isPast ? 'No attendance recorded' : 'No responses yet'}</p>
      ) : groups.map(({ value, label, color }) => {
        const members = rsvps[value]
        const labelId = `${id}-${value}`
        return (
          <div key={value} className="show-attendance-group">
            <span id={labelId} className={cn('show-attendance-label', color)}>
              {isPast && value === 'going' ? 'Went' : label} ({members.length})
            </span>
            <ul role="list" aria-labelledby={labelId} className="show-attendance-members">
              {members.map((member, index) => (
                <li key={`${memberIdentityKey(member)}:${index}`}>
                  {/* Ticket status is a plan for an upcoming show: Going and Maybe only, never on past shows. */}
                  <MemberIdentity member={member} size={variant} showTicket={!isPast && value !== 'not_going'} link={variant === 'detailed'} />
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}
