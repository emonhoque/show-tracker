'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, CalendarDays, Plus, Undo2 } from 'lucide-react'
import { AddShowModal } from '@/components/AddShowModal'
import { ArtistsSeen } from '@/components/ArtistsSeen'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ShowAttendance } from '@/components/ShowAttendance'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { SearchField } from '@/components/ui/search-field'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { MAX_HISTORY_BATCH } from '@/lib/history-marking'
import { showPlace } from '@/lib/place-label'
import { formatUserTime } from '@/lib/time'
import type { RSVPSummary, Show as ListedShow } from '@/lib/types'
import '@/app/shows/shows.css'
import './history-builder.css'

const PAGE = 40
/** The ticks survive opening a show and coming back (this tab only; nothing is sent anywhere). */
const TICKS_KEY = 'show-tracker-history-ticks'

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready' }

/** A listed past show carries its attendance (the list's own answer; no extra request). */
type Show = ListedShow & { rsvps?: RSVPSummary }
const lineupOf = (show: Show) => (show.show_artists ?? []).map((entry) => entry.artist).filter(Boolean)
const detail = (show: Show) => `${formatUserTime(show.date_time, '', show.venue_time_zone)} · ${show.venue}, ${showPlace(show)}`

/**
 * Rebuilding a concert history (FT-0075): the past shows the member has not answered yet, found with the same full-history
 * search as the Past tab, ticked in bulk and marked Went in one step; then, per show, the existing "Artists Seen" step.
 * Nothing here needs saving: every mark is already the member's answer, so leaving and coming back resumes with whatever is
 * still unmarked. A show that is not listed is added with the usual form.
 */
export function HistoryBuilder() {
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [shows, setShows] = useState<Show[]>([])
  const [total, setTotal] = useState(0)
  const [hasNext, setHasNext] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const restored = useRef(false)
  const [marking, setMarking] = useState(false)
  const [marked, setMarked] = useState<Show[]>([])
  const [problem, setProblem] = useState('')
  const [adding, setAdding] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    const wanted = typed.trim()
    if (wanted === query) return
    const timer = setTimeout(() => setQuery(wanted), 300)
    return () => clearTimeout(timer)
  }, [typed, query])

  const read = useCallback(async (pageNumber: number, append: boolean, alreadyListed = 0) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (!append) setLoad({ phase: 'loading' })
    else setLoadingMore(true)
    try {
      const page = async (number: number) => {
        const response = await fetch(`/api/shows/past?page=${number}&limit=${PAGE}&sort=latest&rsvp=none${query ? `&search=${encodeURIComponent(query)}` : ''}`,
          { headers: { 'Cache-Control': 'no-cache' }, signal: controller.signal })
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.shows)) throw new Error('load')
        return { shows: data.shows as Show[], total: (data.pagination?.total ?? data.shows.length) as number, hasNext: Boolean(data.pagination?.hasNext) }
      }
      let answer = await page(pageNumber)
      const found = answer.shows
      // After some shows were marked, this page may hold mostly shows already listed: the one after it comes along, so "Load more" is worth a press.
      if (alreadyListed > PAGE / 2 && answer.hasNext) {
        answer = await page(pageNumber + 1)
        found.push(...answer.shows)
      }
      if (controller.signal.aborted) return
      setShows((current) => {
        if (!append) return found
        const known = new Set(current.map((show) => show.id))
        return [...current, ...found.filter((show) => !known.has(show.id))]
      })
      setTotal(answer.total)
      setHasNext(answer.hasNext)
      setLoad({ phase: 'ready' })
    } catch {
      if (!controller.signal.aborted) setLoad({ phase: 'error' })
    } finally {
      if (request.current === controller) setLoadingMore(false)
    }
  }, [query])

  useEffect(() => {
    let active = true
    queueMicrotask(() => { if (active) void read(1, false) })
    return () => { active = false; request.current?.abort() }
  }, [read, attempt])

  // Restore the ticks made before opening a show, then keep them current. Marked shows leave the set, so a tick never outlives its show.
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = JSON.parse(sessionStorage.getItem(TICKS_KEY) ?? '[]')
        if (Array.isArray(saved) && saved.length > 0) setSelected(new Set(saved.filter((id): id is string => typeof id === 'string')))
      } catch { /* private mode or an unreadable value: start with no ticks */ }
      restored.current = true
    })
  }, [])
  useEffect(() => {
    if (!restored.current) return
    try { sessionStorage.setItem(TICKS_KEY, JSON.stringify([...selected])) } catch { /* not kept; the ticks still work on this page */ }
  }, [selected])

  // Marked shows leave the server's unanswered list too, so the next page is worked out from what is still listed: counting pages
  // read so far would skip as many shows as were marked. Shows already here are not added twice.
  const loadMore = () => read(Math.floor(shows.length / PAGE) + 1, true, shows.length % PAGE)

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const everyShownSelected = shows.length > 0 && shows.every((show) => selected.has(show.id))
  const selectShown = () => setSelected(everyShownSelected ? new Set() : new Set(shows.slice(0, MAX_HISTORY_BATCH).map((show) => show.id)))

  const shownTicks = shows.filter((show) => selected.has(show.id)).length
  const mark = async () => {
    const ids = shows.filter((show) => selected.has(show.id)).map((show) => show.id)
    if (ids.length === 0 || marking) return
    setMarking(true)
    setProblem('')
    const done = new Set<string>()
    // What the server confirmed leaves the list, whether or not a later part failed.
    const settle = () => {
      if (done.size === 0) return
      setMarked((current) => [...shows.filter((show) => done.has(show.id)), ...current])
      setShows((current) => current.filter((show) => !done.has(show.id)))
      setTotal((current) => Math.max(0, current - done.size))
      setSelected((current) => new Set([...current].filter((id) => !done.has(id))))
      // Everything listed is marked but more are waiting: show them instead of an empty list.
      if (hasNext && shows.every((show) => done.has(show.id))) setAttempt((value) => value + 1)
    }
    try {
      // The server takes a limited number at a time.
      for (let from = 0; from < ids.length; from += MAX_HISTORY_BATCH) {
        const response = await fetch('/api/rsvp/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ show_ids: ids.slice(from, from + MAX_HISTORY_BATCH), status: 'going' }) })
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.results)) throw new Error('mark')
        for (const result of data.results as Array<{ show_id: string; ok: boolean }>) if (result.ok) done.add(result.show_id)
      }
      const failed = ids.length - done.size
      if (failed > 0) setProblem(`${failed} ${failed === 1 ? 'show' : 'shows'} could not be marked. ${failed === 1 ? 'It is' : 'They are'} still ticked: try again.`)
    } catch {
      setProblem(done.size > 0
        ? `${done.size} marked. The rest could not be marked and are still ticked: check your connection and try again.`
        : 'Could not mark those shows. Nothing was changed that you can see here; check your connection and try again.')
    } finally {
      settle()
      setMarking(false)
    }
  }

  const unmark = async (show: Show) => {
    setProblem('')
    try {
      const response = await fetch('/api/rsvp/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ show_id: show.id }) })
      if (!response.ok) throw new Error('remove')
      setMarked((current) => current.filter((item) => item.id !== show.id))
      setAttempt((value) => value + 1)
    } catch {
      setProblem(`Could not undo ${show.title}. Try again.`)
    }
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page history-builder">
      <PageTitleBar title="Past shows you went to"
        actions={<Button type="button" variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add a show</Button>} />
      <Button asChild variant="ghost" className="history-back"><Link href="/shows"><ArrowLeft aria-hidden="true" />Shows</Link></Button>
      <p className="history-lead">Tick the past shows you went to and mark them all at once. Only shows you have not answered yet are listed, so you can leave and pick this up later. Not listed? Add the show.</p>

      <SearchField label="Search past shows" placeholder="Title, artist, venue or city" value={typed} maxLength={100}
        onValueChange={setTyped} onClear={() => { setTyped(''); setQuery('') }} />

      {problem && <Alert tone="danger" className="history-problem">{problem}</Alert>}

      <p role="status" className="history-count">
        {load.phase === 'ready' ? `${total} past ${total === 1 ? 'show' : 'shows'} not marked yet${query ? ' match' : ''}${marked.length > 0 ? ` · ${marked.length} marked now` : ''}` : load.phase === 'loading' ? 'Loading shows' : ''}
      </p>

      {load.phase === 'loading' && (
        <div className="history-skeleton" role="status"><span className="sr-only">Loading shows</span><Skeleton className="h-16 rounded-card" /><Skeleton className="h-16 rounded-card" /><Skeleton className="h-16 rounded-card" /></div>
      )}
      {load.phase === 'error' && <ErrorState title="Could not load past shows" description="Check your connection and try again." onRetry={() => setAttempt((value) => value + 1)} />}
      {load.phase === 'ready' && shows.length === 0 && (
        query
          ? <EmptyState plain icon={CalendarDays} title="No unmarked show matches" description="Try other words, or add the show." actionLabel="Add a show" onAction={() => setAdding(true)} />
          : <EmptyState plain icon={CalendarDays} title="Nothing left to mark" description="Every past show you can see has an answer. Add a show that is missing." actionLabel="Add a show" onAction={() => setAdding(true)} />
      )}
      {load.phase === 'ready' && shows.length > 0 && (
        <>
          <div className="history-tools">
            <Button type="button" variant="ghost" onClick={selectShown}>{everyShownSelected ? 'Clear ticks' : `Tick the first ${Math.min(shows.length, MAX_HISTORY_BATCH)} shown`}</Button>
          </div>
          <ul className="history-list motion-arrive">
            {shows.map((show) => {
              const lineup = lineupOf(show)
              return (
                <li key={show.id} className="history-row">
                  {/* Two separate controls: the tick marks the show as Went; the title opens the show (the ticks are kept). */}
                  <label className="history-check">
                    <input type="checkbox" checked={selected.has(show.id)} onChange={() => toggle(show.id)} aria-label={`I went to ${show.title}`} />
                  </label>
                  <div className="history-row-body">
                    <Link href={`/shows/${show.id}`} className="history-row-text history-row-link">
                      <span className="history-row-title">{show.title}</span>
                      <span className="history-row-detail">{detail(show)}</span>
                      {lineup.length > 0 && <span className="history-row-detail">{lineup.slice(0, 6).join(' · ')}{lineup.length > 6 ? ` · +${lineup.length - 6} more` : ''}</span>}
                    </Link>
                    {/* Who went, from the same privacy-resolved attendance the Shows list carries (no extra request): the Going group only. */}
                    {show.rsvps && show.rsvps.going.length > 0 && (
                      <ShowAttendance rsvps={{ ...show.rsvps, maybe: [], not_going: [] }} isPast variant="compact" />
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          {hasNext && <Button type="button" variant="outline" className="history-more" loading={loadingMore} onClick={() => void loadMore()}>Load more</Button>}
        </>
      )}

      {marked.length > 0 && (
        <section className="history-marked" aria-labelledby="history-marked-title">
          <h2 id="history-marked-title" className="history-marked-title">Marked just now</h2>
          <p className="history-lead">Each is now Went. Choose the artists you saw, or undo one.</p>
          <ul className="history-list">
            {marked.map((show) => (
              <li key={show.id} className="history-row history-row-done">
                <span className="history-row-text">
                  <span className="history-row-title">{show.title}</span>
                  <span className="history-row-detail">{detail(show)}</span>
                </span>
                <span className="history-row-actions">
                  {lineupOf(show).length > 1 && <ArtistsSeen showId={show.id} lineupRevision={show.lineup_revision} />}
                  <Button type="button" variant="ghost" onClick={() => void unmark(show)} aria-label={`Undo Went for ${show.title}`}><Undo2 aria-hidden="true" />Undo</Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {shownTicks > 0 && (
        <div className="history-bar" role="region" aria-label="Mark selected shows">
          <span>{shownTicks} {shownTicks === 1 ? 'show' : 'shows'} ticked</span>
          <Button type="button" loading={marking} onClick={() => void mark()}>{marking ? 'Marking…' : `Mark ${shownTicks} as went`}</Button>
        </div>
      )}

      <AddShowModal open={adding} onOpenChange={setAdding} onShowAdded={() => setAttempt((value) => value + 1)} />
    </main>
  )
}
