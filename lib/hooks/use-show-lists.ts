'use client'

// Loading the Shows list (DR-376): the upcoming and past lists, the past list's paging, the attendance that comes with
// each show, and the updates after an RSVP or a saved ticket. What is filtered and shown is `useShowsView`.

import { useCallback, useEffect, useRef, useState } from 'react'
import { serverNow } from '@/lib/server-clock'
import { showUpdates } from '@/lib/show-client'
import { goesAhead } from '@/lib/show-lifecycle'
import { answerKeeper, useFirstAnswer, useFirstAnswers } from '@/lib/page-answers'
import { MAX_RESTORED_PAST, PAST_PAGE, UPCOMING_LIST_URL, pastListUrl, pastRequests } from '@/lib/show-list-filters'
import type { MonthCount } from '@/lib/show-months'
import type { Show, RSVPSummary } from '@/lib/types'
import { useInfiniteScroll } from '@/lib/useInfiniteScroll'
import type { ShowListSort } from '@/lib/show-list-filters'

/** The lists are read again when the next show starts or ends. If that changed nothing: after this long, then twice as long, a few times. */
const RECHECK_MS = 30_000
const MAX_RECHECKS = 5

// A list request answered 401: the session ended, so the member signs in again instead of seeing an error.
const signInRequired = new Error('Sign in required')

interface UseShowListsOptions {
  /** The lists are on screen. The calendar shows neither, so until the member first opens a list nothing is read (default: on). */
  enabled?: boolean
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

type ListedShow = Show & { rsvps?: RSVPSummary }
interface PastAnswer { shows: ListedShow[]; seriesShows?: ListedShow[]; seriesShowsTruncated?: boolean; pagination: typeof firstPage; months?: MonthCount[] }
type Answered = ReadonlyMap<string, Show['myStatus'] & string | null>

const unique = (shows: ListedShow[]) => [...new Map(shows.map((show) => [show.id, show])).values()]
const attendanceOf = (shows: readonly ListedShow[]) => Object.fromEntries(shows.flatMap((show) => (show.rsvps ? [[show.id, show.rsvps]] : [])))
const answeredIn = (shows: readonly Show[], before: Answered = new Map()) => {
  const answered = new Map(before)
  for (const show of shows) if (!answered.has(show.id)) answered.set(show.id, show.myStatus ?? null)
  return answered
}

/** What the answers for the past list hold together, up to page `pages` of 20. */
function pastFrom(answers: PastAnswer[], requests: { limit: number }[], pages: number) {
  // Pages read together are counted as pages of 20, so loading more continues where the member left off.
  const { pagination } = answers[answers.length - 1]
  return {
    shows: unique(answers.flatMap((answer) => answer.shows)),
    extras: unique(answers.flatMap((answer) => (Array.isArray(answer.seriesShows) ? answer.seriesShows : []))),
    truncated: answers.some((answer) => answer.seriesShowsTruncated === true),
    pagination: requests.length === 1 && requests[0].limit === PAST_PAGE ? pagination : {
      ...pagination, page: pages, limit: PAST_PAGE, totalPages: Math.ceil(pagination.total / PAST_PAGE),
      hasNext: pagination.total > PAST_PAGE * pages, hasPrev: true,
    },
    counts: Array.isArray(answers[0].months) ? answers[0].months : null,
  }
}

export function useShowLists({ enabled = true, pastSort, restoredPastPages, onSignInRequired, onRefreshFailed, viewingPast, pastSearch, pastRsvp }: UseShowListsOptions) {
  // What came with the page, or was kept from the last visit, is on screen from the first render (lib/page-answers.tsx).
  const firstRequests = pastRequests(0, restoredPastPages)
  const firstUpcoming = useFirstAnswer<ListedShow[]>(enabled ? UPCOMING_LIST_URL : null)
  const firstPast = useFirstAnswers<PastAnswer>(enabled ? firstRequests.map((request) => pastListUrl({ ...request, sort: pastSort, search: pastSearch.trim(), rsvp: pastRsvp })) : [])
  const [first] = useState(() => ({
    upcoming: firstUpcoming?.data ?? null, past: firstPast && pastFrom(firstPast.data, firstRequests, restoredPastPages),
    upcomingCurrent: firstUpcoming?.current === true, pastCurrent: firstPast?.current === true,
  }))
  const [upcomingShows, setUpcomingShows] = useState<Show[]>(first.upcoming ?? [])
  const [pastShows, setPastShows] = useState<Show[]>(first.past?.shows ?? [])
  // Other past dates of series that appear on the loaded pages (grouped view only; the list above, its pages and
  // its offsets are never changed by them). `pastSeriesTruncated`: the server could not return them all, so the
  // past list is shown ungrouped rather than with silently incomplete series cards.
  const [pastSeriesExtras, setPastSeriesExtras] = useState<Show[]>(first.past?.extras ?? [])
  const [pastSeriesTruncated, setPastSeriesTruncated] = useState(first.past?.truncated ?? false)
  const [rsvpsData, setRsvpsData] = useState<Record<string, RSVPSummary>>(() => attendanceOf([...first.upcoming ?? [], ...first.past?.shows ?? [], ...first.past?.extras ?? []]))
  const [pastShowsPagination, setPastShowsPagination] = useState(first.past?.pagination ?? firstPage)
  // What every month of the past list holds, from the server with the first page, and the answer each loaded show had then
  // (an answer given since moves the counts, `monthsAfterAnswers`). Null when the server could not read it.
  const [pastMonths, setPastMonths] = useState<{ counts: MonthCount[] | null; answered: Answered }>(() => ({ counts: first.past?.counts ?? null, answered: answeredIn([...first.past?.shows ?? [], ...first.past?.extras ?? []]) }))
  // Each list loads on its own, so a tab renders as soon as its own list has arrived.
  const [pending, setPending] = useState({ upcoming: !first.upcoming, past: !first.past })
  const [loadError, setLoadError] = useState<'initial' | 'past' | 'more' | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [cacheVersion, setCacheVersion] = useState(0)
  const activeRequest = useRef<AbortController | null>(null)
  const restorePages = useRef(restoredPastPages)
  // The next read replaces lists that are on screen: they stay there until it answers, so nobody loses their place.
  const quiet = useRef(false)
  // How often the lists were read again at the next start or end and it was still to come.
  const [rechecks, setRechecks] = useState({ of: 0, count: 0 })
  // Whether the Upcoming list has arrived since it was last asked for: a past-only read that replaces a full one must fetch it too.
  const upcomingArrived = useRef(first.upcoming !== null)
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
      const keep = answerKeeper(UPCOMING_LIST_URL)
      const upcomingResponse = await fetch(`${UPCOMING_LIST_URL}?v=${cacheVersion}`, {
        headers: { 'Cache-Control': 'no-cache' }, signal,
      })
      if (upcomingResponse.status === 401) throw signInRequired
      if (upcomingResponse.ok) {
        const upcomingData = await upcomingResponse.json()
        if (signal.aborted) return
        if (Array.isArray(upcomingData)) {
          upcomingArrived.current = true
          // The same list as the one on screen is not drawn again.
          if (keep(upcomingData) || !keepShown) {
            setUpcomingShows(upcomingData)
            setRsvpsData(prev => ({ ...prev, ...attendanceOf(upcomingData) }))
          }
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
      const url = pastListUrl({ page, limit, sort: pastSort, ...pastQuery.current })
      const keep = answerKeeper(url)
      const pastResponse = await fetch(`${url}&v=${cacheVersion}`, {
        headers: { 'Cache-Control': 'no-cache' }, signal,
      })
      if (pastResponse.status === 401) throw signInRequired
      if (!pastResponse.ok) throw new Error('Could not load past shows')
      const pastData = await pastResponse.json()
      if (!pastData || !Array.isArray(pastData.shows)) throw new Error('Invalid past shows response')
      return { answer: pastData as PastAnswer, keep }
    }
    const loadPast = async () => {
      // Returning with Back: the pages the member had loaded come back at once (FC-048, QA-011).
      const pages = isLoadMore ? through : Math.max(through, restorePages.current)
      restorePages.current = 1
      const requests = pastRequests(isLoadMore ? loaded : 0, pages)
      const read = await Promise.all(requests.map(readPast))
      if (signal.aborted) return
      const changed = read.map(({ answer, keep }) => keep(answer)).some(Boolean)
      if (keepShown && !changed) return
      const { shows, extras, truncated, pagination, counts } = pastFrom(read.map(({ answer }) => answer), requests, pages)
      // Append new shows to existing ones without repeating any, or replace them on a read from the start.
      const merge = (more: Show[]) => (prev: Show[]) => {
        if (!isLoadMore) return more
        const known = new Set(prev.map((show) => show.id))
        return [...prev, ...more.filter((show) => !known.has(show.id))]
      }
      setPastShows(merge(shows))
      setPastSeriesExtras(merge(extras))
      setPastSeriesTruncated(prev => (isLoadMore && prev) || truncated)
      setPastShowsPagination(pagination)
      setPastMonths(prev => ({ counts: isLoadMore ? prev.counts : counts, answered: answeredIn([...shows, ...extras], isLoadMore ? prev.answered : undefined) }))
      setRsvpsData(prev => ({ ...prev, ...attendanceOf([...shows, ...extras]) }))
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
  const [wanted, setWanted] = useState(enabled)
  if (enabled && !wanted) setWanted(true)
  const opened = useRef(false)
  useEffect(() => {
    if (!wanted) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      const opening = !opened.current
      opened.current = true
      if (!opening) return void fetchShows()
      if (first.upcomingCurrent && first.pastCurrent) {
        restorePages.current = 1
        return
      }
      // Both lists are here from the last visit: they stay on screen while they are read again.
      quiet.current = first.upcoming !== null && first.past !== null
      void fetchShows(1, false, first.upcomingCurrent)
    })
    return () => {
      active = false
      activeRequest.current?.abort()
    }
  }, [fetchShows, wanted, first])

  useEffect(() => {
    if (!wanted || !enabled) return
    const now = serverNow()
    const next = Math.min(...upcomingShows.filter(goesAhead).map((show) => Date.parse(show.ongoingUntil ?? show.date_time)))
    if (!Number.isFinite(next) || next - now > 2_147_483_000) return
    // The lists were read again at this moment and it is still the next one: the server's clock is not there yet. Asked again, ever later.
    const tries = rechecks.of === next ? rechecks.count : 0
    if (next <= now && tries >= MAX_RECHECKS) return
    const timer = setTimeout(() => {
      quiet.current = true
      void fetchShows(pastShowsPagination.page).finally(() => setRechecks({ of: next, count: tries + 1 }))
    }, next > now ? next - now + 200 : tries === 0 ? 200 : RECHECK_MS * 2 ** (tries - 1))
    return () => clearTimeout(timer)
  }, [enabled, fetchShows, pastShowsPagination.page, upcomingShows, wanted, rechecks])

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
