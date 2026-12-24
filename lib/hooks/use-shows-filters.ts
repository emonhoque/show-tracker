'use client'

// The Shows list's own state: the tab, searches, filters, sorts and open series groups, and what is put back when the
// member returns with Back (FC-048, QA-011; DR-376). Fetching is `useShowLists`; saving on leave is `useShowsReturn`.

import { useState } from 'react'
import { useLeftAs } from '@/lib/navigation-history'
import type { PageMemory } from '@/lib/page-memory'
import {
  MAX_RESTORED_PAST, PAST_PAGE, parseTicketFilter, toggleStatusFilter, togglePersonFilter,
  type ShowListSort, type ShowListTab, type ShowsListState, type TicketFilter,
} from '@/lib/show-list-filters'

export function useShowsFilters() {
  // Read once, while the page first renders: only a return with Back restores (lib/navigation-history.ts).
  const { left: restored, known } = useLeftAs<ShowsListState>('shows')
  const [cardMemory] = useState<PageMemory>(() => new Map(Object.entries(restored?.cards ?? {})))
  const [activeTab, setActiveTab] = useState<ShowListTab>(restored?.tab ?? 'upcoming')
  const [upcomingSearchQuery, setUpcomingSearchQuery] = useState(restored?.upcomingSearch ?? '')
  const [pastSearchQuery, setPastSearchQuery] = useState(restored?.pastSearch ?? '')
  const [myRsvpFilter, setMyRsvpFilter] = useState(restored?.myRsvp ?? 'all')
  const [ticketFilter, setTicketFilter] = useState<TicketFilter>(() => parseTicketFilter(restored?.ticket))
  const [upcomingSort, setUpcomingSort] = useState<ShowListSort>(restored?.upcomingSort ?? 'soonest')
  const [pastSort, setPastSort] = useState<ShowListSort>(restored?.pastSort ?? 'latest')
  const [selectedStatusFilters, setSelectedStatusFilters] = useState<Set<string>>(() => new Set(restored?.status ?? ['all']))
  const [selectedPeopleFilters, setSelectedPeopleFilters] = useState<Set<string>>(() => new Set(restored?.people ?? []))
  const [expandedSeries, setExpandedSeries] = useState<Set<string>>(() => new Set(restored?.expanded ?? []))
  const [filtersOpen, setFiltersOpen] = useState(false)

  return {
    restored,
    /** False while the browser takes over what the server drew: nothing is saved yet (components/ReturningPage.tsx). */
    known,
    /** Past pages to load in the first request on a return, so the member's loaded pages come back at once. */
    restoredPastPages: Math.min(restored?.pastPages ?? 1, MAX_RESTORED_PAST / PAST_PAGE),
    cardMemory,
    activeTab, setActiveTab,
    upcomingSearchQuery, setUpcomingSearchQuery,
    pastSearchQuery, setPastSearchQuery,
    myRsvpFilter, setMyRsvpFilter,
    ticketFilter, setTicketFilter,
    upcomingSort, setUpcomingSort,
    pastSort, setPastSort,
    selectedStatusFilters, selectedPeopleFilters,
    expandedSeries, setExpandedSeries,
    filtersOpen, setFiltersOpen,
    handleStatusFilterToggle: (filter: string) => setSelectedStatusFilters(prev => toggleStatusFilter(prev, filter)),
    handlePeopleFilterToggle: (filter: string | null) => setSelectedPeopleFilters(prev => togglePersonFilter(prev, filter)),
    handleClearAllFilters: () => {
      setSelectedStatusFilters(new Set(['all']))
      setSelectedPeopleFilters(new Set())
    },
    toggleSeries: (key: string, expanded: boolean) => setExpandedSeries(prev => {
      const next = new Set(prev)
      if (expanded) next.add(key)
      else next.delete(key)
      return next
    }),
  }
}

export type ShowsFilters = ReturnType<typeof useShowsFilters>
