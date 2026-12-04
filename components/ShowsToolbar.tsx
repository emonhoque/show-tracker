'use client'

import { ListFilter } from 'lucide-react'
import { useId } from 'react'
import { ActionButton } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { RSVPFilter } from '@/components/RSVPFilter'
import type { MemberIdentity } from '@/lib/types'

export type ShowSort = 'soonest' | 'latest'

interface ShowsToolbarProps {
  /** Past shows are listed (changes the sort wording and hides Group RSVP). */
  viewingPast: boolean
  searchQuery: string
  onSearchChange: (value: string) => void
  myRsvpFilter: string
  onMyRsvpFilterChange: (value: string) => void
  sort: ShowSort
  onSortChange: (value: ShowSort) => void
  /** Whether the secondary filters (mobile) / group RSVP panel (desktop) are open. */
  filtersOpen: boolean
  onFiltersOpenChange: (open: boolean) => void
  filtersActive: boolean
  hasGroupFilters: boolean
  isCompact: boolean
  onCompactChange: (compact: boolean) => void
  selectedStatusFilters: Set<string>
  selectedPeopleFilters: Set<string>
  availableAttendees: MemberIdentity[]
  onStatusFilterToggle: (filter: string) => void
  onPeopleFilterToggle: (filter: string | null) => void
  onClearAllFilters: () => void
}

/**
 * The Shows toolbar: Upcoming/Past tabs, the shared SearchField, RSVP and sort
 * selects, the Group RSVP panel and the Detailed/Compact switch, laid out by
 * `.show-toolbar` (app/shows/shows.css). Render it inside a `<Tabs>` root (the
 * view tabs are Radix triggers). Used by the Shows page and the dev-only UI Kit,
 * so the kit shows the real toolbar, not a copy.
 */
export function ShowsToolbar({
  viewingPast,
  searchQuery,
  onSearchChange,
  myRsvpFilter,
  onMyRsvpFilterChange,
  sort,
  onSortChange,
  filtersOpen,
  onFiltersOpenChange,
  filtersActive,
  hasGroupFilters,
  isCompact,
  onCompactChange,
  selectedStatusFilters,
  selectedPeopleFilters,
  availableAttendees,
  onStatusFilterToggle,
  onPeopleFilterToggle,
  onClearAllFilters,
}: ShowsToolbarProps) {
  const filtersId = useId()
  const groupId = useId()
  // Each breakpoint keeps its layout switch in keyboard order. Both instances share the same value.
  const densityControl = (className: string) => (
    <SegmentedControl label="Show layout" value={isCompact ? 'compact' : 'detailed'}
      onValueChange={(value) => onCompactChange(value === 'compact')}
      options={[{ value: 'detailed', label: 'Detailed' }, { value: 'compact', label: 'Compact' }]}
      className={className} />
  )

  return (
    <div className="show-toolbar">
      <TabsList aria-label="Upcoming or past shows">
        <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
        <TabsTrigger value="past">Past</TabsTrigger>
      </TabsList>
      <SearchField
        value={searchQuery}
        onValueChange={onSearchChange}
        label="Search shows"
        placeholder="Search shows, artists, venues…"
        wrapperClassName="show-search"
      />
      <div className="show-mobile-actions">
        {densityControl('show-density-mobile')}
        <ActionButton type="button" className="show-filter-trigger" aria-expanded={filtersOpen}
          aria-controls={filtersId} aria-label={filtersActive ? 'Filters, active filters' : undefined}
          onClick={() => onFiltersOpenChange(!filtersOpen)}>
          <ListFilter aria-hidden="true" />
          Filters
          {filtersActive && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
        </ActionButton>
      </div>
      <div id={filtersId} className="show-filter-panel" data-open={filtersOpen ? '' : undefined}>
        <NativeSelect aria-label="Filter by your RSVP" value={myRsvpFilter} onChange={(event) => onMyRsvpFilterChange(event.target.value)} wrapperClassName="show-select show-select-rsvp">
          <option value="all">All RSVPs</option>
          <option value="going">Going</option>
          <option value="maybe">Maybe</option>
          <option value="not_going">Not Going</option>
          <option value="none">No response</option>
        </NativeSelect>
        <NativeSelect aria-label="Sort shows" value={sort} wrapperClassName="show-select show-select-sort" onChange={(event) => {
          onSortChange(event.target.value === 'latest' ? 'latest' : 'soonest')
        }}>
          <option value="soonest">Date: {viewingPast ? 'earliest' : 'soonest'} first</option>
          <option value="latest">Date: latest first</option>
        </NativeSelect>
        {!viewingPast && (
          <ActionButton type="button" className="show-filter-trigger show-filter-trigger-desktop"
            aria-expanded={filtersOpen} aria-controls={groupId} onClick={() => onFiltersOpenChange(!filtersOpen)}
            aria-label={hasGroupFilters ? 'Group RSVP, active group filters' : undefined}>
            <ListFilter aria-hidden="true" />
            Group RSVP
            {hasGroupFilters && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
          </ActionButton>
        )}
        {densityControl('show-density-desktop')}
        {!viewingPast && (
            <div className="shows-group-panel" id={groupId} hidden={!filtersOpen}>
              <RSVPFilter
                selectedStatusFilters={selectedStatusFilters}
                selectedPeopleFilters={selectedPeopleFilters}
                availableAttendees={availableAttendees}
                onStatusFilterToggle={onStatusFilterToggle}
                onPeopleFilterToggle={onPeopleFilterToggle}
                onClearAllFilters={onClearAllFilters}
              />
            </div>
        )}
      </div>
    </div>
  )
}
