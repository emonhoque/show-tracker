'use client'

// The Shows page only composes (DR-376): `useShowsFilters` holds the tab, searches and filters, `useShowLists` loads the
// lists and pages the past one, `useShowsView` derives what is displayed, `useShowsReturn` saves and restores the page on Back.
import { ShowsLoading } from '@/components/PageLoading'
import { Fragment, useState } from 'react'
import { CalendarDays, ListChecks, Plus } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { ShowsToolbar, ShowDensityControl } from '@/components/ShowsToolbar'
import { ShowCard } from '@/components/ShowCard'
import { monthHeadings, monthLabel, monthSummary, showMonthKey } from '@/lib/show-months'
import { SeriesCard } from '@/components/SeriesCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { ShowMonthIndex } from '@/components/ShowMonthIndex'
import { AddShowModal } from '@/components/AddShowModal'
import { useShowManagement } from '@/components/ShowManagement'
import { PWAFeatures } from '@/components/PWAFeatures'
import type { Show } from '@/lib/types'
import { showPath } from '@/lib/show-share'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ShowCalendar } from '@/components/ShowCalendar'
import { ReturnScroll } from '@/components/ReturnScroll'
import { isCalendarDay, parseMonth, showDay, showMonthOf, weekAnchor } from '@/lib/show-calendar'
import { PageMemoryContext } from '@/lib/page-memory'
import { useToast } from '@/components/ui/toast'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { useIsClient, useIsOnline } from '@/lib/hooks/browser-state'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { useShowGrouping } from '@/lib/hooks/use-show-grouping'
import { useShowsFilters } from '@/lib/hooks/use-shows-filters'
import { useProgressiveReveal } from '@/lib/hooks/use-progressive-reveal'
import { useShowLists } from '@/lib/hooks/use-show-lists'
import { useShowsView } from '@/lib/hooks/use-shows-view'
import { useShowsReturn } from '@/lib/hooks/use-shows-return'
import { useMonthJump } from '@/lib/hooks/use-month-jump'
import { useShowLinkTarget } from '@/lib/hooks/use-show-link-target'
import './shows.css'

interface Profile {
  id: string
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

export default function ShowsPage() {
  const mounted = useIsClient()
  const router = useRouter()
  const searchParams = useSearchParams()
  // Identity comes from the authenticated session, never localStorage (P1-APP-10). proxy.ts already redirects an
  // unauthenticated request to /auth/login before this page is served; each list request also covers a session that
  // expires after the page has loaded.
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>({ noCache: true })
  const filters = useShowsFilters()
  const [grouped, changeGrouped] = useShowGrouping()
  const [isCompact, changeDensity] = useShowDensity()
  const viewingPast = filters.activeTab === 'past'
  const { showToast } = useToast()
  const lists = useShowLists({
    pastSort: filters.pastSort, restoredPastPages: filters.restoredPastPages, viewingPast,
    pastSearch: filters.pastSearchQuery, pastRsvp: filters.myRsvpFilter,
    onSignInRequired: () => router.push('/auth/login'),
    onRefreshFailed: () => showToast({ title: 'Could not refresh the list', description: 'What you see may be out of date. Check your connection and reload the page.', type: 'error', duration: 6000 }),
  })
  const view = useShowsView(filters, lists, grouped)
  const calendarView = searchParams.get('view') === 'calendar'
  useShowsReturn({
    filters, pastPages: lists.pastShowsPagination.page, enabled: !calendarView,
    listReady: Boolean(profile) && !(viewingPast ? lists.pending.past : lists.pending.upcoming),
  })
  const loading = lists.pending.upcoming || lists.pending.past
  useShowLinkTarget({
    ready: !loading && !lists.loadError,
    upcomingShows: lists.upcomingShows, pastShows: lists.pastShows, pastSeriesExtras: lists.pastSeriesExtras,
    pastSeriesTruncated: lists.pastSeriesTruncated, grouped,
    setActiveTab: filters.setActiveTab, setExpandedSeries: filters.setExpandedSeries,
  })
  const [showAddModal, setShowAddModal] = useState(false)
  const isOffline = !useIsOnline()
  const management = useShowManagement({ onChanged: lists.invalidate, isAdmin: profile?.is_admin ?? false })

  const handleShowAdded = async () => {
    showToast({ title: 'Show added', type: 'success', duration: 4000 })
    // Invalidate cache and refresh data
    lists.invalidate()
  }

  const handleDuplicateShow = async (duplicatedShow: Show) => {
    lists.addUpcomingShow(duplicatedShow)
    showToast({
      title: 'Show duplicated',
      description: `Created a copy of “${duplicatedShow.title}”.`,
      type: 'success',
      duration: 4000,
    })
  }

  // Calendar view (Phase 5B): the view, the month and the chosen day live in the URL so Back from a show page returns to them.
  const calendarMonth = parseMonth(searchParams.get('month')) ? searchParams.get('month')! : showMonthOf(new Date())
  const dayParam = searchParams.get('day')
  // The week view (FT-0054) is `span=week` with the day it is anchored on; the month and day of the month view are unchanged.
  const calendarSpan = searchParams.get('span') === 'week' ? 'week' : 'month'
  const calendarDay = isCalendarDay(dayParam) && (calendarSpan === 'week' || dayParam.startsWith(calendarMonth)) ? dayParam : null
  const openCalendar = (month: string, day: string | null) =>
    router.replace(`/shows?view=calendar&month=${month}${day ? `&day=${day}` : ''}`, { scroll: false })
  const calendarShownMonth = calendarSpan === 'week' ? weekAnchor(calendarMonth, calendarDay, showDay(new Date())).slice(0, 7) : calendarMonth
  const openWeek = (day: string) => router.replace(`/shows?view=calendar&span=week&day=${day}`, { scroll: false })
  const changeView = (value: string) => {
    if (value === 'calendar') {
      if (!calendarView) router.replace('/shows?view=calendar', { scroll: false })
      return
    }
    filters.setActiveTab(value === 'past' ? 'past' : 'upcoming')
    if (calendarView) router.replace('/shows', { scroll: false })
  }

  // The upcoming tab shows its cards in batches (nothing is left out: the rest follows the scroll, or the button). Past shows
  // are already paged, and a list returned to with Back is shown whole so the saved position exists.
  const { count: revealed, remaining: hiddenCount, all: revealAll, through: revealThrough, sentinelRef: revealRef } = useProgressiveReveal(view.items.length, Boolean(filters.restored))
  const shownItems = viewingPast ? view.items : view.items.slice(0, revealed)
  // The month index is Upcoming's alone (DEC-785): that list is all here, so going to a month reads nothing.
  const monthJump = useMonthJump({
    items: view.items, shown: shownItems.length, showThrough: revealThrough,
    expandedSeries: filters.expandedSeries, setExpandedSeries: filters.setExpandedSeries,
    // `/shows?month=2027-03` (Home's month links) opens the list at that month; Back returns to where the member was instead.
    arrival: !calendarView && !filters.restored && parseMonth(searchParams.get('month')) ? searchParams.get('month') : null,
    ready: Boolean(profile) && !viewingPast && !lists.pending.upcoming && !lists.loadError,
  })
  // FT-0356: a heading before the first item of each month, read from the list as rendered (a series card sits under the month of its first date).
  const monthKeys = monthHeadings(shownItems, item => showMonthKey(item.kind === 'series' ? item.shows[0] : item.show))
  const monthCounts = new Map(view.months?.map(count => [count.month, monthSummary(count, viewingPast)]))
  // The page renders once mounted (proxy.ts already gates unauthenticated requests to this route before it's served).
  // A tab's cards wait for their own list and for the profile, which decides the administrator controls on each card.
  if (profileFailed) return <ProfileLoadError page="Shows" onRetry={retryProfile} />

  const showLoading = !mounted
  const { searchQuery, sort, items, countText, otherTabSeries, hasGroupFilters, filtersActive, availableAttendees, emptyRsvps } = view
  const { activeTab, cardMemory, expandedSeries } = filters
  const { loadError, loadMorePastShows, fetchShows, sentinelRef, pastShowsPagination, loadingMore, pastSeriesTruncated } = lists
  // A failed past-only read never hides a loaded Upcoming list.
  const listFailed = loadError === 'initial' || (loadError === 'past' && viewingPast)
  const listLoading = !profile || (viewingPast ? lists.pending.past : lists.pending.upcoming)
  const clearList = () => {
    if (viewingPast) filters.setPastSearchQuery('')
    else {
      filters.setUpcomingSearchQuery('')
      filters.setTicketFilter('all')
      filters.handleClearAllFilters()
    }
    filters.setMyRsvpFilter('all')
  }
  const renderCard = (show: Show, inSeries: boolean) => (
    <ShowCard key={show.id} show={show} isPast={viewingPast}
      rsvps={lists.rsvpsData[show.id] ?? emptyRsvps}
      isAdmin={profile?.is_admin ?? false}
      onEdit={management.editShow}
      onDelete={(showId) => management.requestDelete({ ...show, id: showId })}
      onRSVPUpdate={(status) => lists.updates.updateRsvp(show.id, status)}
      onTicketUpdate={(ticket) => lists.updates.updateTicket(show.id, ticket)}
      onGuestsUpdate={(guests) => lists.updates.updateGuests(show.id, guests)}
      onDuplicate={handleDuplicateShow}
      onAddMerch={viewingPast ? management.addMerch : undefined}
      compact={isCompact}
      detailHref={showPath(show)}
      hideSeries={inSeries}
      dateColumn={inSeries ? 'month' : 'day'}
    />
  )

  return (
    <main id="main-content" tabIndex={-1} className="show-page">
      {showLoading ? (
        <>
          <PageTitleBar title="Shows" />
          <ShowsLoading />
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
          onSearchChange={viewingPast ? filters.setPastSearchQuery : filters.setUpcomingSearchQuery}
          myRsvpFilter={filters.myRsvpFilter}
          onMyRsvpFilterChange={filters.setMyRsvpFilter}
          ticketFilter={filters.ticketFilter}
          onTicketFilterChange={filters.setTicketFilter}
          sort={sort}
          onSortChange={viewingPast ? filters.setPastSort : filters.setUpcomingSort}
          filtersOpen={filters.filtersOpen}
          onFiltersOpenChange={filters.setFiltersOpen}
          filtersActive={filtersActive}
          hasGroupFilters={hasGroupFilters}
          grouped={grouped}
          onGroupedChange={changeGrouped}
          selectedStatusFilters={filters.selectedStatusFilters}
          selectedPeopleFilters={filters.selectedPeopleFilters}
          availableAttendees={availableAttendees}
          onStatusFilterToggle={filters.handleStatusFilterToggle}
          onPeopleFilterToggle={filters.handlePeopleFilterToggle}
          onClearAllFilters={filters.handleClearAllFilters}
        >
          {/* The switch is on screen from the first render (with the count beside it once the list is in), so nothing shifts when the list loads. */}
          <div className="show-result-row">
            <div className="show-result-line">
              {!listLoading && !listFailed
                ? <p role="status" className="show-result">{countText.start}<span className="show-result-tab">{countText.tab}</span>{countText.end}</p>
                : <span className="show-result" />}

              {!viewingPast && view.months && !listLoading && !listFailed && <ShowMonthIndex months={view.months} onGoTo={monthJump.goTo} />}
            </div>

            {viewingPast && (
              <Button asChild variant="outline" className="show-history-link">
                <Link href="/shows/history" title="Mark the past shows you went to"><ListChecks aria-hidden="true" />Mark attendance</Link>
              </Button>
            )}

            <ShowDensityControl isCompact={isCompact} onCompactChange={changeDensity} />
          </div>
        </ShowsToolbar>

        {calendarView ? (
          <TabsContent value="calendar">
            {/* The month and day are in the address; only the position needs remembering. */}
            <ReturnScroll pageKey="calendar" />
            <ShowCalendar month={calendarShownMonth} day={calendarDay} span={calendarSpan}
              onSpanChange={(span, anchor) => (span === 'week' ? openWeek(anchor!) : openCalendar(anchor!.slice(0, 7), null))}
              onWeekChange={openWeek}
              onMonthChange={(month) => openCalendar(month, null)}
              onDayChange={(day) => openCalendar(calendarMonth, day)} />
          </TabsContent>
        ) : (
        <TabsContent value={activeTab}>
          {listLoading ? (
            <div className="show-list mt-4" aria-label="Loading shows">
              {[0, 1, 2].map(index => <ShowCardSkeleton key={index} compact={isCompact} />)}
            </div>
          ) : listFailed ? (
            <ErrorState className="mt-4" title="Could not load shows" description="Check your connection and try again." onRetry={() => void fetchShows()} />
          ) : items.length === 0 && !(viewingPast && pastShowsPagination.hasNext) ? (
            filtersActive || searchQuery.trim()
              ? <EmptyState plain icon={CalendarDays} title="No shows match" description="Try a different search or filter."
                  actionLabel="Clear search and filters" onAction={clearList} />
              : viewingPast
                ? <EmptyState plain icon={CalendarDays} title="No past shows yet" description="A show moves here once it is over." />
                : <EmptyState plain icon={CalendarDays} title="No upcoming shows yet" description="Add the first one and everyone can answer." actionLabel="Add show" onAction={() => setShowAddModal(true)} />
          ) : null}
          {!listLoading && !listFailed && (
            <>
              {viewingPast && grouped && pastSeriesTruncated && (
                <p className="show-result">Some groups have too many past shows to display together, so past shows are listed one by one.</p>
              )}
              <PageMemoryContext value={cardMemory}>
                <div className="show-list">
                  {shownItems.map((item, index) => (
                    <Fragment key={item.kind === 'series' ? `series-${item.series.id}` : item.show.id}>
                      {monthKeys[index] && (
                        <h2 className="show-month" data-month={monthKeys[index]}>
                          {monthLabel(monthKeys[index])}
                          {monthCounts.has(monthKeys[index]) && <span className="show-month-stats"> · {monthCounts.get(monthKeys[index])}</span>}
                        </h2>
                      )}
                      {item.kind === 'series' ? (
                        <SeriesCard series={item.series} shows={item.shows} isPast={viewingPast}
                          filtered={filtersActive || searchQuery.trim().length > 0}
                          split={otherTabSeries.has(item.series.id)}
                          expanded={expandedSeries.has(`${activeTab}:${item.series.id}`)}
                          onExpandedChange={(expanded) => filters.toggleSeries(`${activeTab}:${item.series.id}`, expanded)}
                          renderShow={(show) => renderCard(show, true)} />
                      ) : renderCard(item.show, false)}
                    </Fragment>
                  ))}
                </div>
              </PageMemoryContext>
              {!viewingPast && hiddenCount > 0 && (
                <div ref={revealRef} className="my-4 flex justify-center">
                  <Button type="button" variant="outline" onClick={revealAll}>
                    Show all {items.length} upcoming ({hiddenCount} more)
                  </Button>
                </div>
              )}
              {viewingPast && (
                <div ref={sentinelRef} className="my-4 grid justify-items-center gap-3">
                  {loadError === 'more' && <Alert tone="danger">Could not load more shows. Check your connection and try again.</Alert>}
                  {pastShowsPagination.hasNext && (
                    <Button type="button" variant="outline" onClick={loadMorePastShows} loading={loadingMore}>
                      {loadingMore ? 'Loading more shows…' : loadError === 'more' ? 'Try again' : 'Load more shows'}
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
      <PWAFeatures onRefresh={lists.refresh} />
        </>
      )}
    </main>
  )
}
