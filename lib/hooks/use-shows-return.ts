'use client'

// Return navigation for the Shows list (FC-048, QA-011; DR-221): what the member was looking at is saved when they leave,
// and put back, scroll included, when they come back with Back. The calendar view keeps its own state in the URL.

import { useCallback, useEffect, useRef } from 'react'
import { restoreScroll, useSaveOnLeave } from '@/lib/navigation-history'
import type { ShowsListState } from '@/lib/show-list-filters'
import type { ShowsFilters } from '@/lib/hooks/use-shows-filters'

interface UseShowsReturnOptions {
  filters: ShowsFilters
  /** Past pages loaded so far, so a return reloads as many. */
  pastPages: number
  /** Items of the list that are on the page. */
  shown: number
  /** Saving is off while the calendar view shows. */
  enabled: boolean
  /** The tab the member is on has its list and the profile: the saved position can be put back. */
  listReady: boolean
}

export function useShowsReturn({ filters, pastPages, shown, enabled, listReady }: UseShowsReturnOptions) {
  const {
    restored, cardMemory, activeTab, upcomingSearchQuery, pastSearchQuery, myRsvpFilter, ticketFilter, upcomingSort, pastSort,
    selectedStatusFilters, selectedPeopleFilters, expandedSeries,
  } = filters
  const restoreScrollY = useRef(restored?.scrollY ?? null)
  const snapshot = useCallback((scrollY: number): ShowsListState => ({
    tab: activeTab, upcomingSearch: upcomingSearchQuery, pastSearch: pastSearchQuery, myRsvp: myRsvpFilter, ticket: ticketFilter,
    upcomingSort, pastSort, status: [...selectedStatusFilters], people: [...selectedPeopleFilters], expanded: [...expandedSeries],
    pastPages, cards: Object.fromEntries(cardMemory), shown, scrollY,
  }), [activeTab, upcomingSearchQuery, pastSearchQuery, myRsvpFilter, ticketFilter, upcomingSort, pastSort, selectedStatusFilters,
    selectedPeopleFilters, expandedSeries, pastPages, cardMemory, shown])
  useSaveOnLeave('shows', snapshot, enabled)
  useEffect(() => {
    if (!listReady || restoreScrollY.current === null) return
    restoreScroll(restoreScrollY.current)
    restoreScrollY.current = null
  }, [listReady])
}
