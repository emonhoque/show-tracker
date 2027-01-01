'use client'

// What the Shows list displays (DR-376): the loaded lists put through the search and filters, ordered, grouped into
// series cards and counted. Pure derivation from `useShowsFilters` and `useShowLists`; it holds no state of its own.

import { useMemo } from 'react'
import { goesAhead } from '@/lib/show-lifecycle'
import { offWords, showCounts } from '@/lib/show-lifecycle-text'
import { matchesAttendance, memberIdentityKey } from '@/lib/rsvp-attendance'
import { filterBySearch, matchesMyRsvp, matchesTicketFilter } from '@/lib/show-list-filters'
import { countMonths, monthsAfterAnswers, type MonthCount } from '@/lib/show-months'
import { groupForList } from '@/lib/series'
import type { MemberIdentity, RSVPSummary, Show } from '@/lib/types'
import type { ShowsFilters } from '@/lib/hooks/use-shows-filters'
import type { ShowLists } from '@/lib/hooks/use-show-lists'

const emptyRsvps: RSVPSummary = { going: [], maybe: [], not_going: [] }

export function useShowsView(filters: ShowsFilters, lists: ShowLists, grouped: boolean) {
  const { upcomingShows, pastShows, pastSeriesExtras, pastSeriesTruncated, rsvpsData, pastShowsPagination, pastMonths } = lists
  const { selectedStatusFilters, selectedPeopleFilters, ticketFilter, myRsvpFilter, activeTab } = filters

  const availableAttendees = useMemo(() => {
    const attendees = new Map<string, MemberIdentity>()
    for (const show of upcomingShows) {
      for (const group of Object.values(rsvpsData[show.id] ?? emptyRsvps)) {
        for (const member of group) attendees.set(memberIdentityKey(member), member)
      }
    }
    return Array.from(attendees.values()).sort((a, b) => a.displayName.localeCompare(b.displayName))
  }, [upcomingShows, rsvpsData])

  // The group RSVP chips and the member's own ticket filter belong to the Upcoming list only (DEC-601).
  const filteredUpcomingShows = useMemo(() => upcomingShows.filter(show =>
    matchesAttendance(rsvpsData[show.id] ?? emptyRsvps, selectedStatusFilters, selectedPeopleFilters) &&
    matchesTicketFilter(show, ticketFilter),
  ), [upcomingShows, rsvpsData, selectedStatusFilters, selectedPeopleFilters, ticketFilter])

  const viewingPast = activeTab === 'past'
  const searchQuery = viewingPast ? filters.pastSearchQuery : filters.upcomingSearchQuery
  const sort = viewingPast ? filters.pastSort : filters.upcomingSort
  // Past dates that complete a series card come with the grouped view only; they never enter the ungrouped list.
  const groupingActive = grouped && !(viewingPast && pastSeriesTruncated)
  const pageIds = new Set(pastShows.map(show => show.id))
  const pastSource = groupingActive
    ? [...pastShows, ...pastSeriesExtras.filter(show => !pageIds.has(show.id))]
    : pastShows
  const shows = viewingPast ? pastSource : filteredUpcomingShows
  const found = filterBySearch(shows, searchQuery).filter(show => matchesMyRsvp(show, myRsvpFilter))
  // Upcoming lists the shows that take place; postponed and cancelled ones come after them, apart and uncounted (FT-0293).
  const displayShows = viewingPast ? found : found.filter(goesAhead)
  const pending = viewingPast ? [] : found.filter(show => !goesAhead(show)).sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
  // Date order, then id (the server's own tie-break), so a series date fetched early sits where it belongs.
  const direction = sort === 'soonest' ? 1 : -1
  if (!viewingPast || groupingActive) {
    displayShows.sort((a, b) => (!viewingPast ? Number(Boolean(b.ongoingUntil)) - Number(Boolean(a.ongoingUntil)) : 0)
      || (Date.parse(a.date_time) - Date.parse(b.date_time)) * direction || a.id.localeCompare(b.id))
  }
  // What each month of the whole list holds, in its direction. Upcoming is all here; Past comes counted from the server, since
  // most of it is not loaded. Null when that read failed and more is still to load: a count of part of a month would be wrong.
  const latestFirst = sort === 'latest'
  const matches = (show: Show) => filterBySearch([show], searchQuery).length > 0 && matchesMyRsvp(show, myRsvpFilter)
  const months: MonthCount[] | null = viewingPast && pastMonths.counts
    ? monthsAfterAnswers(pastMonths.counts, [...pastShows, ...pastSeriesExtras.filter(show => !pageIds.has(show.id))], pastMonths.answered, matches, latestFirst)
    : viewingPast && pastShowsPagination.hasNext ? null : countMonths(displayShows, latestFirst)
  // Filters and search apply to individual shows first; only then are the matching dates grouped (DEC-130). A date
  // that is on the list only to complete a series card is never a card of its own.
  const items = groupForList(displayShows, groupingActive)
    .filter(item => item.kind === 'series' || !viewingPast || pageIds.has(item.show.id))
  const shownCount = items.reduce((total, item) => total + (item.kind === 'series' ? item.shows.length : 1), 0)
  const moreToLoad = viewingPast && pastShowsPagination.hasNext
  // The whole list's total where its months are known; otherwise what is loaded, and it says so.
  // Postponed and cancelled shows are on the list, marked, and named apart in its count: the number and what is listed agree (FT-0293).
  const counts = !viewingPast ? { ...showCounts(pending), shows: shownCount }
    : months && shownCount > 0 ? { shows: months.reduce((sum, month) => sum + month.shows, 0), cancelled: months.reduce((sum, month) => sum + (month.cancelled ?? 0), 0) }
    : showCounts(items.flatMap(item => (item.kind === 'series' ? item.shows : [item.show])))
  const total = counts.shows, off = offWords(counts), andOff = off && `, ${off}`
  // In parts, because the tab's name is left out where the line is short (the selected tab says it).
  const countText = shownCount === 0
    ? { start: moreToLoad ? `No ${activeTab} shows match your search and filters. Load more to look through older shows.` : `No ${activeTab} shows${andOff}`, tab: '', end: '' }
    : total === 0 ? { start: off, tab: ` ${activeTab}`, end: ` show${shownCount === 1 ? '' : 's'}` }
    : { start: String(total), tab: ` ${activeTab}`, end: ` show${total === 1 ? '' : 's'}${moreToLoad && !months ? ' loaded' : ''}${andOff}` }
  // A festival in progress has days on both tabs; its cards then make no claim about the whole festival.
  const otherTabSeries = new Set((viewingPast ? upcomingShows : [...pastShows, ...pastSeriesExtras]).map(show => show.series_id))
  const hasGroupFilters = !selectedStatusFilters.has('all') || selectedPeopleFilters.size > 0
  const filtersActive = myRsvpFilter !== 'all' || (!viewingPast && (hasGroupFilters || ticketFilter !== 'all'))

  return {
    viewingPast, searchQuery, sort, items, pending, countText, otherTabSeries, hasGroupFilters, filtersActive,
    availableAttendees, groupingActive, emptyRsvps, months,
  }
}
