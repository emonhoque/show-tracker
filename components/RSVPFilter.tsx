'use client'

import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { memberIdentityKey, sameNameDetails } from '@/lib/rsvp-attendance'
import type { MemberIdentity } from '@/lib/types'
import { useId } from 'react'

interface RSVPFilterProps {
  selectedStatusFilters: Set<string>
  selectedPeopleFilters: Set<string>
  availableAttendees: MemberIdentity[]
  onStatusFilterToggle: (filter: string) => void
  onPeopleFilterToggle: (filter: string | null) => void
  onClearAllFilters: () => void
}

const statuses = [
  ['all', 'All statuses'], ['going', 'Going'], ['maybe', 'Maybe'], ['not_going', 'Not going'],
]

export function RSVPFilter({
  selectedStatusFilters,
  selectedPeopleFilters,
  availableAttendees,
  onStatusFilterToggle,
  onPeopleFilterToggle,
  onClearAllFilters,
}: RSVPFilterProps) {
  const headingId = useId()
  const details = sameNameDetails(availableAttendees)
  const active = !selectedStatusFilters.has('all') || selectedPeopleFilters.size > 0
  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-card border bg-card p-3">
      <h2 id={headingId} className="text-sm font-label">Group RSVP filters</h2>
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
          <FilterChip selected={selectedPeopleFilters.size === 0} onClick={() => onPeopleFilterToggle(null)}>
            Everyone
          </FilterChip>
          {availableAttendees.map((attendee) => {
            const key = memberIdentityKey(attendee)
            return (
              <FilterChip key={key} selected={selectedPeopleFilters.has(key)} onClick={() => onPeopleFilterToggle(key)}>
                {attendee.displayName}{details.has(key) && <span className="font-normal opacity-80">{details.get(key)}</span>}
              </FilterChip>
            )
          })}
        </ChipGroup>
      </fieldset>
      {active && <Button type="button" variant="ghost" onClick={onClearAllFilters}>Clear group filters</Button>}
    </section>
  )
}
