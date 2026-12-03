'use client'

import { ActionButton } from '@/components/ui/button'
import { formatNameForDisplay } from '@/lib/validation'

interface RSVPFilterProps {
  selectedStatusFilters: Set<string>
  selectedPeopleFilters: Set<string>
  availableAttendees: string[]
  onStatusFilterToggle: (filter: string) => void
  onPeopleFilterToggle: (filter: string) => void
  onClearAllFilters: () => void
}

const statuses = [
  ['all', 'All statuses'], ['going', 'Going'], ['maybe', 'Maybe'], ['not_going', 'Not Going'],
]

export function RSVPFilter({
  selectedStatusFilters,
  selectedPeopleFilters,
  availableAttendees,
  onStatusFilterToggle,
  onPeopleFilterToggle,
  onClearAllFilters,
}: RSVPFilterProps) {
  const active = !selectedStatusFilters.has('all') || !selectedPeopleFilters.has('all')
  return (
    <section aria-labelledby="group-rsvp-heading" className="space-y-3 rounded-control border bg-card p-3">
      <h2 id="group-rsvp-heading" className="text-sm font-label">Group RSVP filters</h2>
      <fieldset>
        <legend className="mb-2 text-sm font-label">Status</legend>
        <div className="flex flex-wrap gap-1.5">
          {statuses.map(([status, label]) => (
            <ActionButton key={status} type="button"
              variant={selectedStatusFilters.has(status) ? 'default' : 'outline'}
              aria-pressed={selectedStatusFilters.has(status)} onClick={() => onStatusFilterToggle(status)}>
              {label}
            </ActionButton>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-label">People</legend>
        <div className="flex flex-wrap gap-1.5">
          <ActionButton type="button" variant={selectedPeopleFilters.has('all') ? 'default' : 'outline'}
            aria-pressed={selectedPeopleFilters.has('all')} onClick={() => onPeopleFilterToggle('all')}>
            Everyone
          </ActionButton>
          {availableAttendees.map((attendee) => (
            <ActionButton key={attendee} type="button"
              variant={selectedPeopleFilters.has(attendee) ? 'default' : 'outline'}
              aria-pressed={selectedPeopleFilters.has(attendee)} onClick={() => onPeopleFilterToggle(attendee)}>
              {formatNameForDisplay(attendee)}
            </ActionButton>
          ))}
        </div>
      </fieldset>
      {active && <ActionButton type="button" variant="ghost" onClick={onClearAllFilters}>Clear group filters</ActionButton>}
    </section>
  )
}
