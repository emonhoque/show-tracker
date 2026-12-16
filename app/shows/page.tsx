'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Plus } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { ShowsToolbar } from '@/components/ShowsToolbar'
import { ShowCard } from '@/components/ShowCard'
import { SeriesCard } from '@/components/SeriesCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { AddShowModal } from '@/components/AddShowModal'
import { useShowManagement } from '@/components/ShowManagement'
import { PWAFeatures } from '@/components/PWAFeatures'
import { matchesAttendance, memberIdentityKey } from '@/lib/rsvp-attendance'
import type { MemberIdentity, Show, RSVPSummary } from '@/lib/types'
import { afterRsvp, type MyTicket } from '@/lib/tickets'
import { fetchShowRsvps } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import { useRouter, useSearchParams } from 'next/navigation'
import { ShowCalendar } from '@/components/ShowCalendar'
import { ReturnScroll } from '@/components/ReturnScroll'
import { isCalendarDay, parseMonth, showMonthOf } from '@/lib/show-calendar'
import { useInfiniteScroll } from '@/lib/useInfiniteScroll'
import { cameBackHere, listState, restoreScroll, useSaveOnLeave } from '@/lib/navigation-history'
import { PageMemoryContext, type PageMemory } from '@/lib/page-memory'
import { useToast } from '@/components/ui/toast'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { useIsClient, useIsOnline } from '@/lib/hooks/browser-state'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { useShowGrouping } from '@/lib/hooks/use-show-grouping'
import { groupForList } from '@/lib/series'
import { normalizeSearchText } from '@/lib/search'
import { Spinner } from '@/components/ui/spinner'
import './shows.css'

const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const emptyRsvps: RSVPSummary = { going: [], maybe: [], not_going: [] }
// A list request answered 401: the session ended, so the member signs in again instead of seeing an error.
const signInRequired = new Error('Sign in required')

interface Profile {
  id: string
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

/** What the list puts back when the member returns to it with Back (FC-048, QA-011). */
interface ShowsListState {
  tab: 'upcoming' | 'past'
  upcomingSearch: string
  pastSearch: string
  myRsvp: string
  upcomingSort: 'soonest' | 'latest'
  pastSort: 'soonest' | 'latest'
  status: string[]
  people: string[]
  expanded: string[]
  pastPages: number
  /** What the cards remember, such as which Compact rows are open. */
  cards?: Record<string, unknown>
  scrollY: number
}
/** Past pages of 20 are reloaded in one request on return, up to the route's limit of 100 shows. */
const PAST_PAGE = 20
const MAX_RESTORED_PAST = 100

export default function ShowsPage() {
  const mounted = useIsClient()
  const router = useRouter()
  // Read once, while the page first renders: only a return with Back restores (lib/navigation-history.ts).
  const [restored] = useState(() => typeof window === 'undefined' ? null : listState.take<ShowsListState>('shows', cameBackHere()))
  const restorePages = useRef(Math.min(restored?.pastPages ?? 1, MAX_RESTORED_PAST / PAST_PAGE))
  const restoreScrollY = useRef(restored?.scrollY ?? null)
  const [cardMemory] = useState<PageMemory>(() => new Map(Object.entries(restored?.cards ?? {})))
  const searchParams = useSearchParams()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>({ noCache: true })
  const [upcomingShows, setUpcomingShows] = useState<Show[]>([])
  const [pastShows, setPastShows] = useState<Show[]>([])
  // Other past dates of series that appear on the loaded pages (grouped view only; the list above, its pages and
  // its offsets are never changed by them). `pastSeriesTruncated`: the server could not return them all, so the
  // past list is shown ungrouped rather than with silently incomplete series cards.
  const [pastSeriesExtras, setPastSeriesExtras] = useState<Show[]>([])
  const [pastSeriesTruncated, setPastSeriesTruncated] = useState(false)
  const [expandedSeries, setExpandedSeries] = useState<Set<string>>(() => new Set(restored?.expanded ?? []))
  const [rsvpsData, setRsvpsData] = useState<Record<string, RSVPSummary>>({})
  const [selectedStatusFilters, setSelectedStatusFilters] = useState<Set<string>>(() => new Set(restored?.status ?? ['all']))
  const [selectedPeopleFilters, setSelectedPeopleFilters] = useState<Set<string>>(() => new Set(restored?.people ?? []))
  const [pastShowsPagination, setPastShowsPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
    hasNext: false,
    hasPrev: false
  })
  const [showAddModal, setShowAddModal] = useState(false)
  // Each list loads on its own, so a tab renders as soon as its own list has arrived.
  const [pending, setPending] = useState({ upcoming: true, past: true })
  const [loadError, setLoadError] = useState<'initial' | 'more' | null>(null)
  const activeRequest = useRef<AbortController | null>(null)
  const handledHash = useRef<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const isOffline = !useIsOnline()
  const [cacheVersion, setCacheVersion] = useState(0)

  const [upcomingSearchQuery, setUpcomingSearchQuery] = useState(restored?.upcomingSearch ?? '')
  const [pastSearchQuery, setPastSearchQuery] = useState(restored?.pastSearch ?? '')
  const [activeTab, setActiveTab] = useState<'upcoming' | 'past'>(restored?.tab ?? 'upcoming')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [myRsvpFilter, setMyRsvpFilter] = useState(restored?.myRsvp ?? 'all')
  const [upcomingSort, setUpcomingSort] = useState<'soonest' | 'latest'>(restored?.upcomingSort ?? 'soonest')
  const [pastSort, setPastSort] = useState<'soonest' | 'latest'>(restored?.pastSort ?? 'latest')
  const [isCompact, changeDensity] = useShowDensity()
  const [grouped, changeGrouped] = useShowGrouping()

  // Identity comes from the authenticated session, never localStorage
  // (P1-APP-10). proxy.ts already redirects an unauthenticated request to
  // /auth/login before this page is served; this fetch also covers a
  // session that expires after the page has loaded.

  const { showToast } = useToast()
  const management = useShowManagement({ onChanged: () => setCacheVersion(prev => prev + 1) })

  const fetchShows = useCallback(async (pastPage: number = 1, isLoadMore: boolean = false) => {
    if (isLoadMore && activeRequest.current) return
    activeRequest.current?.abort()
    const request = new AbortController()
    activeRequest.current = request
    const { signal } = request
    setLoadError(null)
    if (isLoadMore) {
      setLoadingMore(true)
    } else {
      setLoadingMore(false)
      setPending({ upcoming: true, past: true })
    }

    // Upcoming shows (with their RSVPs): initial load only.
    const loadUpcoming = async () => {
      const upcomingResponse = await fetch(`/api/shows/upcoming?v=${cacheVersion}`, {
        headers: { 'Cache-Control': 'no-cache' }, signal,
      })
      if (upcomingResponse.status === 401) throw signInRequired
      if (upcomingResponse.ok) {
        const upcomingData = await upcomingResponse.json()
        if (signal.aborted) return
        if (Array.isArray(upcomingData)) {
          setUpcomingShows(upcomingData)

          const newRsvpsData: Record<string, RSVPSummary> = {}
          upcomingData.forEach((show: Show & { rsvps?: RSVPSummary }) => {
            if (show.rsvps) newRsvpsData[show.id] = show.rsvps
          })
          setRsvpsData(prev => ({ ...prev, ...newRsvpsData }))
          setPending(prev => ({ ...prev, upcoming: false }))
        } else {
          throw new Error('Invalid upcoming shows response')
        }
      } else {
        throw new Error('Could not load upcoming shows')
      }
    }

    // Past shows, one page at a time.
    const loadPast = async () => {
      // Returning with Back: the pages the member had loaded come back in one request (FC-048, QA-011).
      const pages = !isLoadMore && pastPage === 1 ? restorePages.current : 1
      restorePages.current = 1
      const pastResponse = await fetch(`/api/shows/past?page=${pastPage}&limit=${PAST_PAGE * pages}&sort=${pastSort}&group=1&v=${cacheVersion}`, {
        headers: { 'Cache-Control': 'no-cache' }, signal,
      })
      if (pastResponse.status === 401) throw signInRequired
      if (pastResponse.ok) {
        const pastData = await pastResponse.json()
        if (signal.aborted) return
        if (pastData && Array.isArray(pastData.shows)) {
          if (isLoadMore) {
            // Append new shows to existing ones, filtering out duplicates
            setPastShows(prev => {
              const existingIds = new Set(prev.map((show: Show) => show.id))
              const newShows = pastData.shows.filter((show: Show) => !existingIds.has(show.id))
              return [...prev, ...newShows]
            })
          } else {
            // Replace shows on initial load
            setPastShows(pastData.shows)
          }
          const extras: Show[] = Array.isArray(pastData.seriesShows) ? pastData.seriesShows : []
          setPastSeriesExtras(prev => {
            if (!isLoadMore) return extras
            const known = new Set(prev.map((show: Show) => show.id))
            return [...prev, ...extras.filter((show: Show) => !known.has(show.id))]
          })
          setPastSeriesTruncated(prev => (isLoadMore && prev) || pastData.seriesShowsTruncated === true)
          // Restored pages are counted as pages of 20, so loading more continues where the member left off.
          setPastShowsPagination(pages > 1 ? {
            ...pastData.pagination, page: pages, limit: PAST_PAGE, totalPages: Math.ceil(pastData.pagination.total / PAST_PAGE),
            hasNext: pastData.pagination.total > PAST_PAGE * pages, hasPrev: true,
          } : pastData.pagination)
          
          // Extract RSVPs from shows
          const newRsvpsData: Record<string, RSVPSummary> = {}
          ;[...pastData.shows, ...extras].forEach((show: Show & { rsvps?: RSVPSummary }) => {
            if (show.rsvps) {
              newRsvpsData[show.id] = show.rsvps
            }
          })
          setRsvpsData(prev => ({ ...prev, ...newRsvpsData }))
          setPending(prev => ({ ...prev, past: false }))
        } else {
          throw new Error('Invalid past shows response')
        }
      } else {
        throw new Error('Could not load past shows')
      }
    }

    try {
      // The two lists are independent, so both requests start together (P9-27).
      await Promise.all(isLoadMore ? [loadPast()] : [loadUpcoming(), loadPast()])
    } catch (error) {
      if (!signal.aborted) {
        // One failure stands for the whole load: stop the other request, so a late answer cannot follow the error.
        request.abort()
        if (error === signInRequired) {
          router.push('/auth/login')
        } else {
          console.error('Error fetching shows:', error)
          setLoadError(isLoadMore ? 'more' : 'initial')
        }
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setLoadingMore(false)
        setPending({ upcoming: false, past: false })
      }
    }
  }, [cacheVersion, pastSort, router])

  // Fetch shows straight away, alongside the profile. Each API route verifies the session itself (a 401 goes to sign-in),
  // so waiting for the profile first only delayed the lists (P9-27).
  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (active) void fetchShows()
    })
    return () => {
      active = false
      activeRequest.current?.abort()
    }
  }, [fetchShows])

  // Legacy links (`/shows#show-<uuid>`, DEC-130): select the right tab, scroll to the card and highlight it. A target
  // that is in none of the loaded lists (a past show on a page not loaded yet, or one that was deleted) opens its
  // canonical show page instead of failing silently.
  const loading = pending.upcoming || pending.past
  useEffect(() => {
    if (loading || loadError) return
    function followShowLink(event?: Event) {
      const hash = window.location.hash
      if (!hash.startsWith('#show-')) return
      // Follow each link once: a later refresh of the lists (an RSVP, say) must not re-expand a group the member collapsed.
      if (!event && handledHash.current === hash) return
      handledHash.current = hash
      const id = hash.slice(6)
      // Past dates that arrived only to complete a series card exist on the page only inside that card.
      const inPast = pastShows.find(show => show.id === id)
        ?? (grouped && !pastSeriesTruncated ? pastSeriesExtras.find(show => show.id === id) : undefined)
      const inUpcoming = upcomingShows.find(show => show.id === id)
      const target = inPast ?? inUpcoming
      if (inPast) setActiveTab('past')
      else if (inUpcoming) setActiveTab('upcoming')
      // A show inside a collapsed series card: expand its group first so the card exists to scroll to.
      if (target?.series_id) setExpandedSeries(prev => new Set(prev).add(`${inPast ? 'past' : 'upcoming'}:${target.series_id}`))
      if (target) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' })
        }))
        return
      }
      if (uuidPattern.test(id)) {
        router.replace(showPath(id))
        return
      }
      requestAnimationFrame(() => {
        document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' })
      })
    }
    const pending = requestAnimationFrame(() => followShowLink())
    window.addEventListener('hashchange', followShowLink)
    return () => {
      cancelAnimationFrame(pending)
      window.removeEventListener('hashchange', followShowLink)
    }
  }, [loading, loadError, upcomingShows, pastShows, pastSeriesExtras, pastSeriesTruncated, grouped, router])

  const availableAttendees = useMemo(() => {
    const attendees = new Map<string, MemberIdentity>()
    for (const show of upcomingShows) {
      for (const group of Object.values(rsvpsData[show.id] ?? emptyRsvps)) {
        for (const member of group) attendees.set(memberIdentityKey(member), member)
      }
    }
    return Array.from(attendees.values()).sort((a, b) => a.displayName.localeCompare(b.displayName))
  }, [upcomingShows, rsvpsData])

  const filteredUpcomingShows = useMemo(() => upcomingShows.filter(show =>
    matchesAttendance(rsvpsData[show.id] ?? emptyRsvps, selectedStatusFilters, selectedPeopleFilters),
  ), [upcomingShows, rsvpsData, selectedStatusFilters, selectedPeopleFilters])

  // Filter functions
  const handleStatusFilterToggle = (filter: string) => {
    setSelectedStatusFilters(prev => {
      const newFilters = new Set(prev)
      
      if (filter === 'all') {
        return new Set(['all'])
      } else {
        newFilters.delete('all')
        
        if (newFilters.has(filter)) {
          newFilters.delete(filter)
          if (newFilters.size === 0) {
            return new Set(['all'])
          }
        } else {
          newFilters.add(filter)
        }
      }
      
      return newFilters
    })
  }

  const handlePeopleFilterToggle = (filter: string | null) => {
    setSelectedPeopleFilters(prev => {
      if (filter === null) return new Set()
      const next = new Set(prev)
      if (!next.delete(filter)) next.add(filter)
      return next
    })
  }

  const handleClearAllFilters = () => {
    setSelectedStatusFilters(new Set(['all']))
    setSelectedPeopleFilters(new Set())
  }

  const filterBySearch = (shows: Show[], query: string): Show[] => {
    const q = normalizeSearchText(query)
    if (!q) return shows
    return shows.filter(show =>
      [show.title, show.city, show.venue].some(field => normalizeSearchText(field).includes(q)) ||
      show.show_artists?.some(a => normalizeSearchText(a.artist).includes(q))
    )
  }

  const handleShowAdded = async () => {
    // Show success toast
    showToast({
      title: 'Show added',
      type: 'success',
      duration: 4000
    })
    
    // Invalidate cache and refresh data
    setCacheVersion(prev => prev + 1)
  }


  const loadMorePastShows = useCallback(() => {
    if (pastShowsPagination.hasNext && !loadingMore) {
      fetchShows(pastShowsPagination.page + 1, true)
    }
  }, [pastShowsPagination.hasNext, pastShowsPagination.page, loadingMore, fetchShows])

  // Infinite scroll for past shows
  const { sentinelRef } = useInfiniteScroll({
    hasMore: activeTab === 'past' && pastShowsPagination.hasNext && !loadError,
    isLoading: pending.past || loadingMore,
    onLoadMore: loadMorePastShows
  })

  // Return navigation (FC-048, QA-011): what the member was looking at is saved when they leave, and put back, scroll
  // included, when they come back with Back. The calendar view keeps its own state in the URL.
  const snapshot = useCallback((scrollY: number): ShowsListState => ({
    tab: activeTab, upcomingSearch: upcomingSearchQuery, pastSearch: pastSearchQuery, myRsvp: myRsvpFilter,
    upcomingSort, pastSort, status: [...selectedStatusFilters], people: [...selectedPeopleFilters], expanded: [...expandedSeries],
    pastPages: pastShowsPagination.page, cards: Object.fromEntries(cardMemory), scrollY,
  }), [activeTab, upcomingSearchQuery, pastSearchQuery, myRsvpFilter, upcomingSort, pastSort, selectedStatusFilters,
    selectedPeopleFilters, expandedSeries, pastShowsPagination.page, cardMemory])
  useSaveOnLeave('shows', snapshot, searchParams.get('view') !== 'calendar')
  const activeListReady = Boolean(profile) && !(activeTab === 'past' ? pending.past : pending.upcoming)
  useEffect(() => {
    if (!activeListReady || restoreScrollY.current === null) return
    restoreScroll(restoreScrollY.current)
    restoreScrollY.current = null
  }, [activeListReady])

  const updateRSVPs = async (showId: string, status: Show['myStatus']) => {
    // Selecting Not Going resets the shared ticket status and reopens the ticket question on the server, in the RSVP's own transaction (DEC-126, DEC-129).
    const updateStatus = (shows: Show[]) => shows.map(show => show.id === showId ? afterRsvp(show, status ?? null) : show)
    setUpcomingShows(updateStatus)
    setPastShows(updateStatus)
    setPastSeriesExtras(updateStatus)
    await refreshAttendance(showId)
  }

  // A saved ticket record replaces the member's own copy on the card, and the group list is re-read so the
  // community indicator beside their name matches. Nothing here touches the RSVP.
  const updateTicket = async (showId: string, myTicket: MyTicket) => {
    setUpcomingShows(shows => shows.map(show => show.id === showId ? { ...show, myTicket } : show))
    await refreshAttendance(showId)
  }

  const refreshAttendance = async (showId: string) => {
    const data = await fetchShowRsvps(showId)
    if (data) setRsvpsData(prev => ({ ...prev, [showId]: data }))
  }

  const handleDuplicateShow = async (duplicatedShow: Show) => {
    // Add the duplicated show to the upcoming shows list
    setUpcomingShows(prev => [duplicatedShow, ...prev])
    
    // Show success toast
    showToast({
      title: 'Show duplicated',
      description: `Created a copy of “${duplicatedShow.title}”.`,
      type: 'success',
      duration: 4000
    })
  }

  // Calendar view (Phase 5B): the view, the month and the chosen day live in the URL so Back from a show page returns to them.
  const calendarView = searchParams.get('view') === 'calendar'
  const calendarMonth = parseMonth(searchParams.get('month')) ? searchParams.get('month')! : showMonthOf(new Date())
  const dayParam = searchParams.get('day')
  const calendarDay = isCalendarDay(dayParam) && dayParam.startsWith(calendarMonth) ? dayParam : null
  const openCalendar = (month: string, day: string | null) =>
    router.replace(`/shows?view=calendar&month=${month}${day ? `&day=${day}` : ''}`, { scroll: false })
  const changeView = (value: string) => {
    if (value === 'calendar') {
      if (!calendarView) router.replace('/shows?view=calendar', { scroll: false })
      return
    }
    setActiveTab(value === 'past' ? 'past' : 'upcoming')
    if (calendarView) router.replace('/shows', { scroll: false })
  }

  // The page renders once mounted (proxy.ts already gates unauthenticated requests to this route before it's served).
  // A tab's cards wait for their own list and for the profile, which decides the administrator controls on each card.
  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  const showLoading = !mounted
  const viewingPast = activeTab === 'past'
  const listLoading = !profile || (viewingPast ? pending.past : pending.upcoming)
  const searchQuery = viewingPast ? pastSearchQuery : upcomingSearchQuery
  const sort = viewingPast ? pastSort : upcomingSort
  const setSearchQuery = viewingPast ? setPastSearchQuery : setUpcomingSearchQuery
  // Past dates that complete a series card come with the grouped view only; they never enter the ungrouped list.
  const groupingActive = grouped && !(viewingPast && pastSeriesTruncated)
  const pageIds = new Set(pastShows.map(show => show.id))
  const pastSource = groupingActive
    ? [...pastShows, ...pastSeriesExtras.filter(show => !pageIds.has(show.id))]
    : pastShows
  const shows = viewingPast ? pastSource : filteredUpcomingShows
  const displayShows = filterBySearch(shows, searchQuery).filter(show =>
    myRsvpFilter === 'all' || (myRsvpFilter === 'none' ? !show.myStatus : show.myStatus === myRsvpFilter),
  )
  // Date order, then id (the server's own tie-break), so a series date fetched early sits where it belongs.
  const direction = sort === 'soonest' ? 1 : -1
  if (!viewingPast || groupingActive) {
    displayShows.sort((a, b) => (Date.parse(a.date_time) - Date.parse(b.date_time)) * direction || a.id.localeCompare(b.id))
  }
  // Filters and search apply to individual shows first; only then are the matching dates grouped (DEC-130). A date
  // that is on the list only to complete a series card is never a card of its own.
  const items = groupForList(displayShows, groupingActive)
    .filter(item => item.kind === 'series' || !viewingPast || pageIds.has(item.show.id))
  const shownCount = items.reduce((total, item) => total + (item.kind === 'series' ? item.shows.length : 1), 0)
  const countText = shownCount === 0
    ? `No ${activeTab} shows match your search and filters.${viewingPast && pastShowsPagination.hasNext ? ' Load more to look through older shows.' : ''}`
    : `${shownCount} ${activeTab} show${shownCount === 1 ? '' : 's'}${viewingPast && pastShowsPagination.hasNext ? ' loaded' : ''}`
  // A festival in progress has days on both tabs; its cards then make no claim about the whole festival.
  const otherTabSeries = new Set((viewingPast ? upcomingShows : [...pastShows, ...pastSeriesExtras]).map(show => show.series_id))
  const hasGroupFilters = !selectedStatusFilters.has('all') || selectedPeopleFilters.size > 0
  const filtersActive = myRsvpFilter !== 'all' || (!viewingPast && hasGroupFilters)
  const toggleSeries = (key: string, expanded: boolean) => setExpandedSeries(prev => {
    const next = new Set(prev)
    if (expanded) next.add(key)
    else next.delete(key)
    return next
  })
  const renderCard = (show: Show, inSeries: boolean) => (
    <ShowCard key={show.id} show={show} isPast={viewingPast}
      rsvps={rsvpsData[show.id] ?? emptyRsvps}
      isAdmin={profile?.is_admin ?? false}
      onEdit={management.editShow}
      onDelete={(showId) => management.requestDelete({ id: showId, title: show.title })}
      onRSVPUpdate={(status) => updateRSVPs(show.id, status)}
      onTicketUpdate={(ticket) => updateTicket(show.id, ticket)}
      onDuplicate={handleDuplicateShow}
      onAddMerch={viewingPast ? management.addMerch : undefined}
      compact={isCompact}
      detailHref={showPath(show)}
      hideSeries={inSeries}
    />
  )

  return (
    <main id="main-content" tabIndex={-1} className="show-page">
      {showLoading ? (
        <>
          <PageTitleBar title="Shows" />
          <div className="grid min-h-[50dvh] place-items-center py-8" role="status">
            <div className="text-center">
              <Spinner size="lg" className="mx-auto" />
              <p className="mt-2 text-muted-foreground">Loading…</p>
            </div>
          </div>
        </>
      ) : (
        <>
      <PageTitleBar
        title="Shows"
        actions={<Button type="button" onClick={() => setShowAddModal(true)}><Plus aria-hidden="true" />Add show</Button>}
      />
      {isOffline && <Alert tone="warning" className="mb-3">You’re offline. Some features may be unavailable.</Alert>}

      <Tabs value={calendarView ? 'calendar' : activeTab} onValueChange={changeView}>
        <ShowsToolbar
          viewingPast={viewingPast}
          viewingCalendar={calendarView}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          myRsvpFilter={myRsvpFilter}
          onMyRsvpFilterChange={setMyRsvpFilter}
          sort={sort}
          onSortChange={viewingPast ? setPastSort : setUpcomingSort}
          filtersOpen={filtersOpen}
          onFiltersOpenChange={setFiltersOpen}
          filtersActive={filtersActive}
          hasGroupFilters={hasGroupFilters}
          isCompact={isCompact}
          onCompactChange={changeDensity}
          grouped={grouped}
          onGroupedChange={changeGrouped}
          selectedStatusFilters={selectedStatusFilters}
          selectedPeopleFilters={selectedPeopleFilters}
          availableAttendees={availableAttendees}
          onStatusFilterToggle={handleStatusFilterToggle}
          onPeopleFilterToggle={handlePeopleFilterToggle}
          onClearAllFilters={handleClearAllFilters}
        />

        {calendarView ? (
          <TabsContent value="calendar">
            {/* The month and day are in the address; only the position needs remembering. */}
            <ReturnScroll pageKey="calendar" />
            <ShowCalendar month={calendarMonth} day={calendarDay}
              onMonthChange={(month) => openCalendar(month, null)}
              onDayChange={(day) => openCalendar(calendarMonth, day)} />
          </TabsContent>
        ) : (
        <TabsContent value={activeTab}>
          {listLoading ? (
            <div className="show-list mt-4" aria-label="Loading shows">
              {[0, 1, 2].map(index => <ShowCardSkeleton key={index} compact={isCompact} />)}
            </div>
          ) : loadError ? (
            <div role="alert" className="mt-4 flex items-center gap-3">
              <p className="text-sm text-muted-foreground">Could not load {loadError === 'more' ? 'more shows' : 'shows'}.</p>
              <Button type="button" variant="outline" size="sm"
                onClick={() => void (loadError === 'more' ? loadMorePastShows() : fetchShows())}>Try again</Button>
            </div>
          ) : null}
          {!listLoading && loadError !== 'initial' && (
            <>
              <p role="status" className="show-result">{countText}</p>
              {viewingPast && grouped && pastSeriesTruncated && (
                <p className="show-result">Some groups have too many past shows to display together, so past shows are listed one by one.</p>
              )}
              <PageMemoryContext value={cardMemory}>
                <div className="show-list">
                  {items.map(item => item.kind === 'series' ? (
                    <SeriesCard key={`series-${item.series.id}`} series={item.series} shows={item.shows} isPast={viewingPast}
                      filtered={filtersActive || searchQuery.trim().length > 0}
                      split={otherTabSeries.has(item.series.id)}
                      expanded={expandedSeries.has(`${activeTab}:${item.series.id}`)}
                      onExpandedChange={(expanded) => toggleSeries(`${activeTab}:${item.series.id}`, expanded)}
                      renderShow={(show) => renderCard(show, true)} />
                  ) : renderCard(item.show, false))}
                </div>
              </PageMemoryContext>
              {viewingPast && (
                <div ref={sentinelRef} className="my-4 flex justify-center">
                  {pastShowsPagination.hasNext && (
                    <Button type="button" variant="outline" onClick={loadMorePastShows} disabled={loadingMore}>
                      {loadingMore ? 'Loading more shows…' : 'Load more shows'}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </TabsContent>
        )}
      </Tabs>

      {/* Add Show Modal */}
      <AddShowModal
        open={showAddModal}
        onOpenChange={setShowAddModal}
        onShowAdded={handleShowAdded}
      />

      {management.dialogs}

      {/* PWA Features */}
      <PWAFeatures onRefresh={fetchShows} />
        </>
      )}
    </main>
  )
}
