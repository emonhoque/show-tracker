'use client'

import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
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
    <section aria-labelledby="group-rsvp-heading" className="space-y-3 rounded-card border bg-card p-3">
      <h2 id="group-rsvp-heading" className="text-sm font-label">Group RSVP filters</h2>
      <fieldset>
        <legend className="mb-2 text-sm font-label">Status</legend>
        <ChipGroup label="Status">
          {statuses.map(([status, label]) => (
            <FilterChip key={status} selected={selectedStatusFilters.has(status)} onClick={() => onStatusFilterToggle(status)}>
              {label}
            </FilterChip>
          ))}
        </ChipGroup>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-label">People</legend>
        <ChipGroup label="People">
          <FilterChip selected={selectedPeopleFilters.has('all')} onClick={() => onPeopleFilterToggle('all')}>
            Everyone
          </FilterChip>
          {availableAttendees.map((attendee) => (
            <FilterChip key={attendee} selected={selectedPeopleFilters.has(attendee)} onClick={() => onPeopleFilterToggle(attendee)}>
              {formatNameForDisplay(attendee)}
            </FilterChip>
          ))}
        </ChipGroup>
      </fieldset>
      {active && <Button type="button" variant="ghost" onClick={onClearAllFilters}>Clear group filters</Button>}
    </section>
  )
}
