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
import { ListedShowCard, type ListedShowActions } from '@/components/ListedShowCard'
import { monthHeadings, monthLabel, monthSummary, showMonthKey } from '@/lib/show-months'
import { SeriesCard } from '@/components/SeriesCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { ShowMonthIndex } from '@/components/ShowMonthIndex'
import { AddShowDialog } from '@/components/ShowForms'
import { useShowManagement } from '@/components/ShowManagement'
import { PWAFeatures } from '@/components/PWAFeatures'
import type { Show } from '@/lib/types'
import Link from '@/components/PressLink'
import { useRouter, useSearchParams } from 'next/navigation'
import { ShowCalendar } from '@/components/ShowCalendar'
import { ReturnScroll } from '@/components/ReturnScroll'
import { isCalendarDay, parseMonth, weekAnchor, appDay, appMonthOf } from '@/lib/show-calendar'
import { PageMemoryContext } from '@/lib/page-memory'
import { useToast } from '@/components/ui/toast'
import { mayWith, profileAccess } from '@/lib/permissions'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { useIsClient, useIsOnline, useMediaQuery } from '@/lib/hooks/browser-state'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { useShowGrouping } from '@/lib/hooks/use-show-grouping'
import { useShowsFilters } from '@/lib/hooks/use-shows-filters'
import { ReturningPage } from '@/components/ReturningPage'
import { useOpensDrawn } from '@/lib/page-answers'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { useProgressiveReveal } from '@/lib/hooks/use-progressive-reveal'
import { useStableActions } from '@/lib/hooks/use-stable-actions'
import { useShowLists } from '@/lib/hooks/use-show-lists'
import { useShowsView } from '@/lib/hooks/use-shows-view'
import type { ShowListItem } from '@/lib/series'
import { useShowsReturn } from '@/lib/hooks/use-shows-return'
import { useMonthJump } from '@/lib/hooks/use-month-jump'
import { useShowLinkTarget } from '@/lib/hooks/use-show-link-target'
import './shows.css'

/** The items that fill the first screen, from the least height each can have, and one more. */
function firstScreen(items: readonly ShowListItem[], compact: boolean, wide: boolean, height: number) {
  let room = height
  const fits = items.findIndex((item) => (room -= item.kind === 'series' ? 90 : compact ? 88 : wide ? 260 : 340) <= 0)
  return (fits < 0 ? items.length : fits + 1) + 1
}

/** What the server draws for: a tall phone. */
const PHONE_HEIGHT = 900

export default function ShowsPage() {
  return <ReturningPage pageKey="shows"><ShowsLists /></ReturningPage>
}

function ShowsLists() {
  const mounted = useIsClient()
  const drawn = useOpensDrawn()
  const router = useRouter()
  const searchParams = useSearchParams()
  // Only the administrator status is needed here, which the layout read for this session. proxy.ts already redirects an
  // unauthenticated request to /auth/login before this page is served; each list request also covers a session that
  // expires after the page has loaded.
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus()
  const filters = useShowsFilters()
  const [grouped, changeGrouped] = useShowGrouping()
  const [isCompact, changeDensity] = useShowDensity()
  const viewingPast = filters.activeTab === 'past'
  const { showToast } = useToast()
  const calendarView = searchParams.get('view') === 'calendar'
  const lists = useShowLists({
    enabled: !calendarView,
    pastSort: filters.pastSort, restoredPastPages: filters.restoredPastPages, viewingPast,
    pastSearch: filters.pastSearchQuery, pastRsvp: filters.myRsvpFilter,
    onSignInRequired: () => router.push('/auth/login'),
    onRefreshFailed: () => showToast({ title: 'Could not refresh the list', description: 'What you see may be out of date. Check your connection and reload the page.', type: 'error', duration: 6000 }),
  })
  const view = useShowsView(filters, lists, grouped)
  const wide = useMediaQuery('(min-width: 760px)')
  // The first screen of cards is drawn at once and the rest follows it (use-progressive-reveal.ts). The Upcoming tab goes on in batches;
  // past shows are already paged. A list returned to with Back is as long as it was, so the saved position exists.
  const { count: revealed, remaining: hiddenCount, all: revealAll, through: revealThrough, sentinelRef: revealRef } = useProgressiveReveal(view.items.length, {
    list: filters.activeTab, first: firstScreen(view.items, isCompact, wide, mounted ? window.innerHeight : PHONE_HEIGHT), whole: viewingPast, restored: filters.restored ? filters.restored.shown ?? Number.POSITIVE_INFINITY : null,
  })
  const shownItems = view.items.slice(0, revealed)
  useShowsReturn({
    filters, pastPages: lists.pastShowsPagination.page, shown: revealed, enabled: !calendarView && filters.known,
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
  const addMounted = useOnceOpen(showAddModal)
  const isOffline = !useIsOnline()
  const access = profileAccess(profile), mayRecycle = mayWith(access, 'shows.recycle')
  const management = useShowManagement({ onChanged: lists.invalidate, mayRecycle, mayGroup: mayWith(access, 'groups.manage') })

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

  const cardActions: ListedShowActions = useStableActions({
    edit: management.editShow, remove: management.requestDelete, changeStatus: management.changeStatus, addMerch: management.addMerch, duplicated: handleDuplicateShow,
    updateRsvp: lists.updates.updateRsvp, updateTicket: lists.updates.updateTicket, updateGuests: lists.updates.updateGuests,
  })

  // Calendar view (Phase 5B): the view, the month and the chosen day live in the URL so Back from a show page returns to them.
  const calendarMonth = parseMonth(searchParams.get('month')) ? searchParams.get('month')! : appMonthOf(new Date())
  const dayParam = searchParams.get('day')
  // The week view (FT-0054) is `span=week` with the day it is anchored on; the month and day of the month view are unchanged.
  const calendarSpan = searchParams.get('span') === 'week' ? 'week' : 'month'
  const calendarDay = isCalendarDay(dayParam) && (calendarSpan === 'week' || dayParam.startsWith(calendarMonth)) ? dayParam : null
  // Changing the view, the month or the day stays on this page: the address follows at once, without a trip to the server.
  const showAddress = (address: string) => window.history.replaceState(null, '', address)
  const openCalendar = (month: string, day: string | null) =>
    showAddress(`/shows?view=calendar&month=${month}${day ? `&day=${day}` : ''}`)
  const calendarShownMonth = calendarSpan === 'week' ? weekAnchor(calendarMonth, calendarDay, appDay(new Date())).slice(0, 7) : calendarMonth
  const openWeek = (day: string) => showAddress(`/shows?view=calendar&span=week&day=${day}`)
  const changeView = (value: string) => {
    if (value === 'calendar') {
      if (!calendarView) showAddress('/shows?view=calendar')
      return
    }
    filters.setActiveTab(value === 'past' ? 'past' : 'upcoming')
    if (calendarView) showAddress('/shows')
  }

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
  // The page renders at once on a phone, and once mounted elsewhere (`useOpensDrawn`; proxy.ts already gates unauthenticated requests to this route before it's served).
  // A tab's cards wait for their own list and for the profile, which decides the administrator controls on each card.
  if (profileFailed) return <ProfileLoadError page="Shows" onRetry={retryProfile} />

  const showLoading = calendarView ? !mounted : !drawn
  // Drawn without knowing this device's layout and grouping: out of sight where they differ from what the server assumes (lib/device-choices.ts).
  const undecided = mounted ? undefined : 'cards'
  const { searchQuery, sort, items, pending, countText, otherTabSeries, hasGroupFilters, filtersActive, availableAttendees, emptyRsvps } = view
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
    <ListedShowCard key={show.id} show={show} isPast={viewingPast} rsvps={lists.rsvpsData[show.id] ?? emptyRsvps}
      isAdmin={profile?.is_admin ?? false} mayRecycle={mayRecycle} compact={isCompact} inSeries={inSeries} wide={wide} actions={cardActions} />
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
          <div className="show-result-row" data-undecided={undecided}>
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
          ) : items.length === 0 && pending.length === 0 && !(viewingPast && pastShowsPagination.hasNext) ? (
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
                <div className="show-list" data-undecided={undecided}>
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
              {pending.length > 0 && hiddenCount === 0 && (
                <PageMemoryContext value={cardMemory}>
                  <section aria-labelledby="shows-pending" className="show-list" data-undecided={undecided}>
                    <h2 id="shows-pending" className="show-month">Postponed and cancelled</h2>
                    {pending.map(show => renderCard(show, true))}
                  </section>
                </PageMemoryContext>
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
      {addMounted && <AddShowDialog
        open={showAddModal}
        onOpenChange={setShowAddModal}
        onShowAdded={handleShowAdded}
      />}

      {management.dialogs}

      {/* PWA Features */}
      <PWAFeatures onRefresh={lists.refresh} />
        </>
      )}
    </main>
  )
}
