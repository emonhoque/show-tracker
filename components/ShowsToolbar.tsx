'use client'

import { LayoutList, List, ListFilter } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { ActionButton } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { Switch } from '@/components/ui/form'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { RSVPFilter } from '@/components/RSVPFilter'
import { rsvpLabel } from '@/lib/rsvp-attendance'
import { TICKET_FILTERS, parseTicketFilter, type TicketFilter } from '@/lib/show-list-filters'
import type { MemberIdentity } from '@/lib/types'

export type ShowSort = 'soonest' | 'latest'

interface ShowsToolbarProps {
  /** Past shows are listed (changes the sort wording and limits Group RSVP to Upcoming). */
  viewingPast: boolean
  /** The Calendar tab is selected: only the view tabs apply to it (search, filters and layout belong to the lists). */
  viewingCalendar?: boolean
  searchQuery: string
  onSearchChange: (value: string) => void
  myRsvpFilter: string
  onMyRsvpFilterChange: (value: string) => void
  /**
   * The member's own ticket status, Upcoming only (FT-0061, DEC-601): the control is not rendered on Past. Optional so a
   * screen that has no ticket data can leave it out.
   */
  ticketFilter?: TicketFilter
  onTicketFilterChange?: (value: TicketFilter) => void
  sort: ShowSort
  onSortChange: (value: ShowSort) => void
  /** Whether the secondary filters (mobile) / group RSVP panel (desktop) are open. */
  filtersOpen: boolean
  onFiltersOpenChange: (open: boolean) => void
  filtersActive: boolean
  hasGroupFilters: boolean
  /** Device-local "Group related shows" display option (Filters > Display options). Not a filter. */
  grouped: boolean
  onGroupedChange: (grouped: boolean) => void
  selectedStatusFilters: Set<string>
  selectedPeopleFilters: Set<string>
  availableAttendees: MemberIdentity[]
  onStatusFilterToggle: (filter: string) => void
  onPeopleFilterToggle: (filter: string | null) => void
  onClearAllFilters: () => void
  /** What belongs to the list below: its count, its layout switch. Not shown with the calendar. */
  children?: ReactNode
}

/**
 * The Shows toolbar: Upcoming/Past tabs, the shared SearchField, RSVP and sort
 * selects, the Group RSVP panel and, as children, the list's own line (its count
 * and the Detailed/Compact switch), laid out by `.show-toolbar` (app/shows/shows.css). Render it inside a `<Tabs>` root (the
 * view tabs are Radix triggers). Used by the Shows page and the dev-only UI Kit,
 * so the kit shows the real toolbar, not a copy.
 */
export function ShowsToolbar({
  viewingPast,
  viewingCalendar = false,
  searchQuery,
  onSearchChange,
  myRsvpFilter,
  onMyRsvpFilterChange,
  ticketFilter = 'all',
  onTicketFilterChange,
  sort,
  onSortChange,
  filtersOpen,
  onFiltersOpenChange,
  filtersActive,
  hasGroupFilters,
  grouped,
  onGroupedChange,
  selectedStatusFilters,
  selectedPeopleFilters,
  availableAttendees,
  onStatusFilterToggle,
  onPeopleFilterToggle,
  onClearAllFilters,
  children,
}: ShowsToolbarProps) {
  const filtersId = useId()
  const groupId = useId()
  const groupedLabelId = useId()
  return (
    <div className="show-toolbar">
      <TabsList aria-label="Show views">
        <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
        <TabsTrigger value="past">Past</TabsTrigger>
        <TabsTrigger value="calendar">Calendar</TabsTrigger>
      </TabsList>
      {!viewingCalendar && <>
      <SearchField
        value={searchQuery}
        onValueChange={onSearchChange}
        label="Search shows"
        placeholder="Search shows, artists, venues…"
        wrapperClassName="show-search"
      />
      <div className="show-mobile-actions">
        <ActionButton type="button" className="show-filter-trigger" aria-expanded={filtersOpen}
          aria-controls={filtersId} aria-label={filtersActive ? 'Filters, active filters' : undefined}
          onClick={() => onFiltersOpenChange(!filtersOpen)}>
          <ListFilter aria-hidden="true" />
          <span className="show-filter-label">Filters</span>
          {filtersActive && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
        </ActionButton>
      </div>
      <div id={filtersId} className="show-filter-panel" data-open={filtersOpen ? '' : undefined}>
        <NativeSelect aria-label="Filter by your RSVP" value={myRsvpFilter} onChange={(event) => onMyRsvpFilterChange(event.target.value)} wrapperClassName="show-select show-select-rsvp">
          <option value="all">All RSVPs</option>
          <option value="going">{rsvpLabel('going', viewingPast)}</option>
          <option value="maybe">{rsvpLabel('maybe', viewingPast)}</option>
          <option value="not_going">{rsvpLabel('not_going', viewingPast)}</option>
          <option value="none">No response</option>
        </NativeSelect>
        {!viewingPast && onTicketFilterChange && (
          <NativeSelect aria-label="Filter by your ticket" value={ticketFilter} wrapperClassName="show-select show-select-ticket"
            onChange={(event) => onTicketFilterChange(parseTicketFilter(event.target.value))}>
            {TICKET_FILTERS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
        )}
        <NativeSelect aria-label="Sort shows" value={sort} wrapperClassName="show-select show-select-sort" onChange={(event) => {
          onSortChange(event.target.value === 'latest' ? 'latest' : 'soonest')
        }}>
          <option value="soonest">Date: {viewingPast ? 'earliest' : 'soonest'} first</option>
          <option value="latest">Date: latest first</option>
        </NativeSelect>
        <ActionButton type="button" className="show-filter-trigger show-filter-trigger-desktop"
          aria-expanded={filtersOpen} aria-controls={groupId} onClick={() => onFiltersOpenChange(!filtersOpen)}
          aria-label={hasGroupFilters ? 'Filters, active group filters' : undefined}>
          <ListFilter aria-hidden="true" />
          Filters
          {hasGroupFilters && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
        </ActionButton>
        <div className="shows-group-panel" id={groupId} hidden={!filtersOpen}>
          {!viewingPast && (
            <RSVPFilter
              selectedStatusFilters={selectedStatusFilters}
              selectedPeopleFilters={selectedPeopleFilters}
              availableAttendees={availableAttendees}
              onStatusFilterToggle={onStatusFilterToggle}
              onPeopleFilterToggle={onPeopleFilterToggle}
              onClearAllFilters={onClearAllFilters}
            />
          )}
          <div className="shows-display-options" role="group" aria-labelledby={`${groupedLabelId}-heading`}>
            <h3 id={`${groupedLabelId}-heading`} className="shows-display-heading">Display options</h3>
            <div className="shows-display-row">
              <span id={groupedLabelId}>
                Group related shows
                <span className="shows-display-hint">Shows in the same group appear as one card. Saved on this device.</span>
              </span>
              <Switch checked={grouped} onCheckedChange={onGroupedChange} aria-labelledby={groupedLabelId} />
            </div>
          </div>
        </div>
      </div>
      {children}
      </>}
    </div>
  )
}

/** The Detailed / Compact switch: words at the trailing edge of the list's own line, and on phones icons beside the search and Filters. */
export function ShowDensityControl({ isCompact, onCompactChange }: { isCompact: boolean; onCompactChange: (compact: boolean) => void }) {
  return (
    <SegmentedControl label="Show layout" value={isCompact ? 'compact' : 'detailed'}
      onValueChange={(value) => onCompactChange(value === 'compact')}
      options={[
        { value: 'detailed', label: 'Detailed', icon: <LayoutList aria-hidden="true" className="sm:hidden" /> },
        { value: 'compact', label: 'Compact', icon: <List aria-hidden="true" className="sm:hidden" /> },
      ]}
      hideLabelOnMobile
      className="show-density" />
  )
}
