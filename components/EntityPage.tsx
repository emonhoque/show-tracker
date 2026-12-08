'use client'

// Shared parts of the artist and venue pages (Phase 6, DEC-137): loading the page payload through the member's session,
// community and personal statistics, and the upcoming and past shows as the same ShowCard the Shows list uses.
// Modelled on the series page (SeriesDetail).

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { DetailBackLink } from '@/components/DetailBackLink'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ShowCard } from '@/components/ShowCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted } from '@/lib/attendance'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { fetchShowRsvps } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import { afterRsvp, type MyTicket } from '@/lib/tickets'
import { formatUserTime } from '@/lib/time'
import type { CommunityStats, PersonalStats } from '@/lib/entity-stats'
import type { RSVPSummary, Show } from '@/lib/types'
import type { LucideIcon } from 'lucide-react'

export type LoadedShow = Show & { rsvps: RSVPSummary }
export interface EntityStatsPayload { community: CommunityStats; personal: PersonalStats }
type PageState<T> = { phase: 'loading' } | { phase: 'ready'; data: T } | { phase: 'missing' } | { phase: 'error' }

/** Loads a page payload; `setData` and `patchShow` update it in place after an edit, RSVP or ticket change. */
export function useEntityPage<T extends { shows: LoadedShow[] }>(url: string) {
  const router = useRouter()
  const [state, setState] = useState<PageState<T>>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (signal?.aborted) return
      if (response.status === 401) { router.push('/auth/login'); return }
      if (response.status === 404) { setState({ phase: 'missing' }); return }
      if (!response.ok) throw new Error('Could not load the page')
      const data = await response.json() as T
      if (!signal?.aborted) setState({ phase: 'ready', data })
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading page:', error)
      setState({ phase: 'error' })
    }
  }, [url, router])

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt])

  const reload = useCallback(() => setAttempt((count) => count + 1), [])
  const retry = () => { setState({ phase: 'loading' }); reload() }
  const setData = (change: (data: T) => T) =>
    setState((current) => (current.phase === 'ready' ? { phase: 'ready', data: change(current.data) } : current))
  const patchShow = (showId: string, change: (show: LoadedShow) => LoadedShow) =>
    setData((data) => ({ ...data, shows: data.shows.map((show) => (show.id === showId ? change(show) : show)) }))
  const refreshAttendance = async (showId: string) => {
    const rsvps = await fetchShowRsvps(showId)
    if (rsvps) patchShow(showId, (show) => ({ ...show, rsvps }))
  }
  return { state, reload, retry, setData, patchShow, refreshAttendance }
}

/** The page frame: Back to Shows, the content, and the shared show dialogs. */
export function EntityPageFrame({ children, dialogs, onRefresh }: { children: ReactNode; dialogs?: ReactNode; onRefresh: () => void }) {
  return (
    <main id="main-content" tabIndex={-1} className="show-page">
      <DetailBackLink />
      <div className="show-detail">{children}</div>
      {dialogs}
      <PWAFeatures onRefresh={onRefresh} />
    </main>
  )
}

export function EntityLoading({ label }: { label: string }) {
  return <div aria-label={label}><h1 className="sr-only">{label}</h1><ShowCardSkeleton /></div>
}

export function EntityMissing({ icon, noun }: { icon: LucideIcon; noun: string }) {
  const router = useRouter()
  return (
    <>
      <h1 className="sr-only">{noun[0].toUpperCase() + noun.slice(1)} not found</h1>
      <EmptyState icon={icon} title={`This ${noun} doesn’t exist`}
        description="It may have been deleted, or the link is wrong."
        actionLabel="Back to shows" onAction={() => router.push('/shows')} />
    </>
  )
}

export function EntityError({ noun, onRetry }: { noun: string; onRetry: () => void }) {
  return (
    <>
      <h1 className="sr-only">Error loading {noun}</h1>
      <ErrorState title={`Could not load this ${noun}`} onRetry={onRetry} />
    </>
  )
}

const plural = (count: number, one: string, many = one + 's') => `${count} ${count === 1 ? one : many}`
const day = (iso: string | null) => (iso ? formatUserTime(iso, '') : '')

/**
 * Community and personal statistics. Attendance is a past show with a Going RSVP; each show counts once. `extra`
 * adds rows (for example billing counts on an artist page).
 */
export function EntityStats({ stats, extra, includeHistorical = false }: { stats: EntityStatsPayload; extra?: Array<[string, string]>; includeHistorical?: boolean }) {
  const { community, personal } = stats
  const communityRows: Array<[string, string]> = [
    ['Past shows', String(community.pastShows)],
    ['Upcoming shows', String(community.upcomingShows)],
    [includeHistorical ? 'People attended' : 'Members attended', String(community.membersAttended)],
    ['Total attendances', String(community.attendances)],
    ...(extra ?? []),
  ]
  const personalRows: Array<[string, string]> = [
    ['Attended', plural(personal.attended, 'show')],
    ...(personal.firstAttended ? [['First', day(personal.firstAttended)] as [string, string]] : []),
    ...(personal.lastAttended && personal.attended > 1 ? [['Most recent', day(personal.lastAttended)] as [string, string]] : []),
    ['Upcoming', personal.upcomingGoing || personal.upcomingMaybe
      ? [personal.upcomingGoing && `Going to ${personal.upcomingGoing}`, personal.upcomingMaybe && `Maybe ${personal.upcomingMaybe}`].filter(Boolean).join(' · ')
      : 'No plans yet'],
  ]
  return (
    <div className="entity-stats">
      <section aria-labelledby="entity-stats-community" className="entity-stats-group">
        <h2 id="entity-stats-community" className="entity-stats-title">Community</h2>
        <dl>{communityRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
      <section aria-labelledby="entity-stats-personal" className="entity-stats-group">
        <h2 id="entity-stats-personal" className="entity-stats-title">You</h2>
        <dl>{personalRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
    </div>
  )
}

/** Upcoming shows (soonest first), then past shows (most recent first), as ShowCards with the usual actions. */
export function EntityShowSections({ shows, isAdmin, patchShow, refreshAttendance, onChanged, emptyText }: {
  shows: LoadedShow[]
  isAdmin: boolean
  patchShow: (showId: string, change: (show: LoadedShow) => LoadedShow) => void
  refreshAttendance: (showId: string) => Promise<void>
  onChanged: () => void
  emptyText: string
}) {
  const router = useRouter()
  const { showToast } = useToast()
  const mounted = useIsClient()
  const [isCompact] = useShowDensity()
  const management = useShowManagement({ onChanged })
  const upcoming = shows.filter((show) => !hasShowStarted(show.date_time))
  const past = shows.filter((show) => hasShowStarted(show.date_time)).reverse()

  const card = (show: LoadedShow) => (
    <ShowCard
      key={show.id}
      show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)} compact={mounted && isCompact}
      isAdmin={isAdmin}
      detailHref={showPath(show.id)}
      onEdit={management.editShow}
      onDelete={() => management.requestDelete(show)}
      onAddMerch={hasShowStarted(show.date_time) ? management.addMerch : undefined}
      onRSVPUpdate={async (status) => { patchShow(show.id, (current) => afterRsvp(current, status ?? null)); await refreshAttendance(show.id) }}
      onTicketUpdate={async (myTicket: MyTicket) => { patchShow(show.id, (current) => ({ ...current, myTicket })); await refreshAttendance(show.id) }}
      onDuplicate={(duplicate) => {
        showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
        router.push(showPath(duplicate.id))
      }}
    />
  )

  return (
    <>
      {shows.length === 0 && <p className="text-sm text-muted-foreground">{emptyText}</p>}
      {upcoming.length > 0 && (
        <section aria-labelledby="entity-upcoming" className="series-section">
          <h2 id="entity-upcoming" className="series-section-title">Upcoming shows</h2>
          <div className="show-list">{upcoming.map(card)}</div>
        </section>
      )}
      {past.length > 0 && (
        <section aria-labelledby="entity-past" className="series-section">
          <h2 id="entity-past" className="series-section-title">Past shows</h2>
          <div className="show-list">{past.map(card)}</div>
        </section>
      )}
      {management.dialogs}
    </>
  )
}
