'use client'

// Loading the Shows list (DR-376): the upcoming and past lists, the past list's paging, the attendance that comes with
// each show, and the updates after an RSVP or a saved ticket. What is filtered and shown is `useShowsView`.

import { useCallback, useEffect, useRef, useState } from 'react'
import { showUpdates } from '@/lib/show-client'
import { MAX_RESTORED_PAST, PAST_PAGE, pastRequests } from '@/lib/show-list-filters'
import type { MonthCount } from '@/lib/show-months'
import type { Show, RSVPSummary } from '@/lib/types'
import { useInfiniteScroll } from '@/lib/useInfiniteScroll'
import type { ShowListSort } from '@/lib/show-list-filters'

// A list request answered 401: the session ended, so the member signs in again instead of seeing an error.
const signInRequired = new Error('Sign in required')

interface UseShowListsOptions {
  pastSort: ShowListSort
  /** Pages of past shows the first request covers: more than one only when the member returns with Back. */
  restoredPastPages: number
  /** The session ended (a 401). */
  onSignInRequired: () => void
  /** The lists on screen could not be read again; they stay as they are. */
  onRefreshFailed: () => void
  /** The Past tab is showing: only then does scrolling to the end load the next page. */
  viewingPast: boolean
  /** What the Past tab is searched and narrowed by: the server applies it to the whole past history before paging (FT-0345). */
  pastSearch: string
  pastRsvp: string
}

const firstPage = { page: 1, limit: PAST_PAGE, total: 0, totalPages: 0, hasNext: false, hasPrev: false }

export function useShowLists({ pastSort, restoredPastPages, onSignInRequired, onRefreshFailed, viewingPast, pastSearch, pastRsvp }: UseShowListsOptions) {
  const [upcomingShows, setUpcomingShows] = useState<Show[]>([])
  const [pastShows, setPastShows] = useState<Show[]>([])
  // Other past dates of series that appear on the loaded pages (grouped view only; the list above, its pages and
  // its offsets are never changed by them). `pastSeriesTruncated`: the server could not return them all, so the
  // past list is shown ungrouped rather than with silently incomplete series cards.
  const [pastSeriesExtras, setPastSeriesExtras] = useState<Show[]>([])
  const [pastSeriesTruncated, setPastSeriesTruncated] = useState(false)
  const [rsvpsData, setRsvpsData] = useState<Record<string, RSVPSummary>>({})
  const [pastShowsPagination, setPastShowsPagination] = useState(firstPage)
  // What every month of the past list holds, from the server with the first page, and the answer each loaded show had then
  // (an answer given since moves the counts, `monthsAfterAnswers`). Null when the server could not read it.
  const [pastMonths, setPastMonths] = useState<{ counts: MonthCount[] | null; answered: ReadonlyMap<string, Show['myStatus'] & string | null> }>({ counts: null, answered: new Map() })
  // Each list loads on its own, so a tab renders as soon as its own list has arrived.
  const [pending, setPending] = useState({ upcoming: true, past: true })
  const [loadError, setLoadError] = useState<'initial' | 'past' | 'more' | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [cacheVersion, setCacheVersion] = useState(0)
  const activeRequest = useRef<AbortController | null>(null)
  const restorePages = useRef(restoredPastPages)
  // The next read replaces lists that are on screen: they stay there until it answers, so nobody loses their place.
  const quiet = useRef(false)
  // Whether the Upcoming list has arrived since it was last asked for: a past-only read that replaces a full one must fetch it too.
  const upcomingArrived = useRef(false)
  // The search waits for a pause in typing; the list is then read again from the first page with it (the upcoming list is not).
  const [typed, setTyped] = useState(pastSearch.trim())
  useEffect(() => {
    const wanted = pastSearch.trim()
    if (wanted === typed) return
    const timer = setTimeout(() => setTyped(wanted), 300)
    return () => clearTimeout(timer)
  }, [pastSearch, typed])
  const pastQuery = useRef({ search: typed, rsvp: pastRsvp })
  const signIn = useRef(onSignInRequired)
  const refreshFailed = useRef(onRefreshFailed)
  useEffect(() => { signIn.current = onSignInRequired; refreshFailed.current = onRefreshFailed })

  // `through`: the last past page wanted; `loaded`: the pages already on the list (0 reads it from the start).
  const fetchShows = useCallback(async (through: number = 1, isLoadMore: boolean = false, pastOnly: boolean = false, loaded: number = 0) => {
    if (isLoadMore && activeRequest.current) return
    const keepShown = quiet.current
    quiet.current = false
    if (!isLoadMore && !pastOnly) upcomingArrived.current = false
    const both = !isLoadMore && !upcomingArrived.current
    activeRequest.current?.abort()
    const request = new AbortController()
    activeRequest.current = request
    const { signal } = request
    setLoadError(null)
    if (isLoadMore) {
      setLoadingMore(true)
    } else {
      setLoadingMore(false)
      if (!keepShown) setPending({ upcoming: both, past: true })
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
          upcomingArrived.current = true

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

    // Past shows: one page, or as few requests as hold every page wanted.
    const readPast = async ({ page, limit }: { page: number; limit: number }) => {
      const pastResponse = await fetch(`/api/shows/past?page=${page}&limit=${limit}&sort=${pastSort}&group=1${page === 1 ? '&months=1' : ''}&v=${cacheVersion}${pastQuery.current.search ? `&search=${encodeURIComponent(pastQuery.current.search)}` : ''}${pastQuery.current.rsvp !== 'all' ? `&rsvp=${encodeURIComponent(pastQuery.current.rsvp)}` : ''}`, {
        headers: { 'Cache-Control': 'no-cache' }, signal,
      })
      if (pastResponse.status === 401) throw signInRequired
      if (!pastResponse.ok) throw new Error('Could not load past shows')
      const pastData = await pastResponse.json()
      if (!pastData || !Array.isArray(pastData.shows)) throw new Error('Invalid past shows response')
      return pastData
    }
    const loadPast = async () => {
      // Returning with Back: the pages the member had loaded come back at once (FC-048, QA-011).
      const pages = isLoadMore ? through : Math.max(through, restorePages.current)
      restorePages.current = 1
      const requests = pastRequests(isLoadMore ? loaded : 0, pages)
      const answers = await Promise.all(requests.map(readPast))
      if (signal.aborted) return
      const unique = (shows: Show[]) => [...new Map(shows.map((show) => [show.id, show])).values()]
      const shows: Show[] = unique(answers.flatMap((answer) => answer.shows))
      const extras: Show[] = unique(answers.flatMap((answer) => Array.isArray(answer.seriesShows) ? answer.seriesShows : []))
      // Append new shows to existing ones without repeating any, or replace them on a read from the start.
      const merge = (more: Show[]) => (prev: Show[]) => {
        if (!isLoadMore) return more
        const known = new Set(prev.map((show) => show.id))
        return [...prev, ...more.filter((show) => !known.has(show.id))]
      }
      setPastShows(merge(shows))
      setPastSeriesExtras(merge(extras))
      setPastSeriesTruncated(prev => (isLoadMore && prev) || answers.some((answer) => answer.seriesShowsTruncated === true))
      // Pages read together are counted as pages of 20, so loading more continues where the member left off.
      const { pagination } = answers[answers.length - 1]
      setPastShowsPagination(requests.length === 1 && requests[0].limit === PAST_PAGE ? pagination : {
        ...pagination, page: pages, limit: PAST_PAGE, totalPages: Math.ceil(pagination.total / PAST_PAGE),
        hasNext: pagination.total > PAST_PAGE * pages, hasPrev: true,
      })
      setPastMonths(prev => {
        const answered = new Map(isLoadMore ? prev.answered : [])
        for (const show of [...shows, ...extras]) if (!answered.has(show.id)) answered.set(show.id, show.myStatus ?? null)
        return { counts: isLoadMore ? prev.counts : Array.isArray(answers[0].months) ? answers[0].months : null, answered }
      })

      // Extract RSVPs from shows
      const newRsvpsData: Record<string, RSVPSummary> = {}
      ;[...shows, ...extras].forEach((show: Show & { rsvps?: RSVPSummary }) => {
        if (show.rsvps) newRsvpsData[show.id] = show.rsvps
      })
      setRsvpsData(prev => ({ ...prev, ...newRsvpsData }))
      setPending(prev => ({ ...prev, past: false }))
    }

    try {
      // The two lists are independent, so both requests start together (P9-27).
      await Promise.all(both ? [loadUpcoming(), loadPast()] : [loadPast()])
    } catch (error) {
      if (!signal.aborted) {
        // One failure stands for the whole load: stop the other request, so a late answer cannot follow the error.
        request.abort()
        if (error === signInRequired) {
          signIn.current()
        } else if (keepShown) {
          console.error('Error refreshing shows:', error)
          upcomingArrived.current = true
          refreshFailed.current()
        } else {
          console.error('Error fetching shows:', error)
          // A failed past-only read says nothing about the Upcoming list, which stays on screen.
          setLoadError(isLoadMore ? 'more' : both ? 'initial' : 'past')
        }
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setLoadingMore(false)
        setPending({ upcoming: false, past: false })
      }
    }
  }, [cacheVersion, pastSort])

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

  // A new search or answer filter reads the past list again from its first page, on the server.
  useEffect(() => {
    if (pastQuery.current.search === typed && pastQuery.current.rsvp === pastRsvp) return
    pastQuery.current = { search: typed, rsvp: pastRsvp }
    void fetchShows(1, false, true)
  }, [typed, pastRsvp, fetchShows])

  const loadMorePastShows = useCallback(() => {
    if (pastShowsPagination.hasNext && !loadingMore) {
      fetchShows(pastShowsPagination.page + 1, true, false, pastShowsPagination.page)
    }
  }, [pastShowsPagination.hasNext, pastShowsPagination.page, loadingMore, fetchShows])

  // Infinite scroll for past shows
  const { sentinelRef } = useInfiniteScroll({
    hasMore: viewingPast && pastShowsPagination.hasNext && !loadError,
    isLoading: pending.past || loadingMore,
    onLoadMore: loadMorePastShows,
  })

  // An RSVP is applied to every list the show may be in (selecting Not Going resets the shared ticket status and reopens
  // the question on the server, DEC-126, DEC-129); a saved ticket only to upcoming shows, which are the ones with a ticket.
  const patchIn = (...setters: Array<(change: (shows: Show[]) => Show[]) => void>) =>
    (showId: string, change: (show: Show) => Show) => {
      for (const set of setters) set(shows => shows.map(show => show.id === showId ? change(show) : show))
    }
  const updates = showUpdates<Show>({
    patchShow: patchIn(setUpcomingShows, setPastShows, setPastSeriesExtras),
    patchSavedTicket: patchIn(setUpcomingShows),
    storeAttendance: (showId, rsvps) => setRsvpsData(prev => ({ ...prev, [showId]: rsvps })),
  })

  // Lists that are on screen are read again behind the page, every past page that was loaded included.
  const keepLists = () => {
    if (pending.upcoming || pending.past || loadError === 'initial' || loadError === 'past') return
    quiet.current = true
    restorePages.current = Math.min(pastShowsPagination.page, MAX_RESTORED_PAST / PAST_PAGE)
  }

  return {
    upcomingShows, pastShows, pastSeriesExtras, pastSeriesTruncated, rsvpsData,
    pastShowsPagination, pastMonths, pending, loadError, loadingMore,
    fetchShows, loadMorePastShows, sentinelRef, updates,
    /** Reads both lists again after a show is added, changed or deleted; the member stays where they are. */
    invalidate: () => { keepLists(); setCacheVersion(prev => prev + 1) },
    /** The same for the installed app's pull to refresh, which waits for the answer. */
    refresh: () => { keepLists(); return fetchShows() },
    /** A duplicated show appears at the top of the Upcoming list without a new request. */
    addUpcomingShow: (show: Show) => setUpcomingShows(prev => [show, ...prev]),
  }
}

export type ShowLists = ReturnType<typeof useShowLists>
