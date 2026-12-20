'use client'

// Shared parts of the artist and venue pages (Phase 6, DEC-137; refreshed in MAINT-13B): loading the page payload
// through the member's session, community and personal statistics as FigureGroups, and upcoming/past shows.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { DetailBackLink } from '@/components/DetailBackLink'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { PageMemoryContext, type PageMemory } from '@/lib/page-memory'
import { ShowHistory } from '@/components/detail/ShowHistory'
import { FigureGroup, type Figure } from '@/components/ui/figure-group'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ShowCard } from '@/components/ShowCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted } from '@/lib/attendance'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { showUpdates } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import { formatBostonDate } from '@/lib/time'
import type { CommunityStats, PersonalStats } from '@/lib/entity-stats'
import type { RSVPSummary, Show } from '@/lib/types'
import type { LucideIcon } from 'lucide-react'

/** `seenByMe`: artist pages only, the viewer's own "Seen by me" flag (MAINT-15 part B). */
export type LoadedShow = Show & { rsvps: RSVPSummary; seenByMe?: boolean }

/** The personal history filter (MAINT-15 part B). Artist pages: Seen by me; venue and group pages: I went. */
export const SEEN_BY_ME = {
  label: 'Seen by me',
  matches: (show: LoadedShow) => show.seenByMe === true,
  emptyText: 'No past show here where you saw this artist. Artists Seen on each show decides this.',
}
export const I_WENT = {
  label: 'I went',
  matches: (show: LoadedShow) => show.myStatus === 'going',
  emptyText: 'You have not marked Went on any past show here.',
}
export interface EntityStatsPayload { community: CommunityStats; personal: PersonalStats }
type PageState<T> = { phase: 'loading' } | { phase: 'ready'; data: T } | { phase: 'missing' } | { phase: 'error' }

/**
 * Loads a page payload; `setData` and `patchShow` update it in place after an edit, RSVP or ticket change. `refresh`
 * re-reads it without a loading state and keeps what is shown if that read fails.
 */
export function useEntityPage<T extends { shows?: LoadedShow[] }>(url: string) {
  const router = useRouter()
  const [state, setState] = useState<PageState<T>>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  // Back returns to where the member was once the page's data is here again.
  const memory = useReturnMemory(url)
  useReturnedScroll(memory, state.phase === 'ready')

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

  // A later refresh supersedes an earlier one, so a slow older response never replaces a newer one.
  const refreshing = useRef<AbortController | null>(null)
  useEffect(() => () => refreshing.current?.abort(), [])
  const refresh = useCallback(async () => {
    refreshing.current?.abort()
    const request = new AbortController()
    refreshing.current = request
    try {
      const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal: request.signal })
      if (!response.ok) throw new Error(`Refresh failed with ${response.status}`)
      const data = await response.json() as T
      if (!request.signal.aborted) setState((current) => (current.phase === 'ready' ? { phase: 'ready', data } : current))
    } catch (error) {
      if (!request.signal.aborted) console.error('Error refreshing page:', error)
    }
  }, [url])

  const reload = useCallback(() => setAttempt((count) => count + 1), [])
  const retry = () => { setState({ phase: 'loading' }); reload() }
  const setData = (change: (data: T) => T) =>
    setState((current) => (current.phase === 'ready' ? { phase: 'ready', data: change(current.data) } : current))
  const patchShow = (showId: string, change: (show: LoadedShow) => LoadedShow) =>
    setData((data) => ({ ...data, shows: data.shows?.map((show) => (show.id === showId ? change(show) : show)) }))
  return { state, memory, reload, refresh, retry, setData, patchShow }
}

/** The page frame: Back to Shows, the content, and the shared show dialogs. */
export function EntityPageFrame({ children, dialogs, onRefresh, memory }: {
  children: ReactNode
  dialogs?: ReactNode
  onRefresh: () => void
  memory: PageMemory
}) {
  return (
    <main id="main-content" tabIndex={-1} className="show-page">
      <DetailBackLink />
      <PageMemoryContext value={memory}>
        <div className="show-detail detail-flow">{children}</div>
      </PageMemoryContext>
      {dialogs}
      <PWAFeatures onRefresh={onRefresh} />
    </main>
  )
}

export function EntityLoading({ label }: { label: string }) {
  return (
    <div aria-label={label} className="detail-flow">
      <h1 className="sr-only">{label}</h1>
      <div className="detail-header" aria-hidden="true">
        <Skeleton className="detail-art" />
        <div className="detail-identity space-y-2">
          <Skeleton className="h-7 w-48 max-w-full rounded-chip" />
          <Skeleton className="h-4 w-32 rounded-chip" />
        </div>
        <div className="detail-figures">
          <Skeleton className="h-12 w-full rounded-control" />
        </div>
      </div>
      <ShowCardSkeleton />
    </div>
  )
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

/**
 * Community and personal statistics rendered as FigureGroups inside EntityHeader.
 * Attendance is a past show with a Going RSVP; each show counts once.
 */
export function EntityFigures({
  stats,
  includeHistorical = false,
  communityNote,
}: {
  stats: EntityStatsPayload
  includeHistorical?: boolean
  communityNote?: ReactNode
}) {
  const { community, personal } = stats
  const personalFigures: Figure[] = [
    { label: 'Attended', value: personal.attended },
    ...(personal.firstAttended ? [{ label: 'First', value: formatBostonDate(personal.firstAttended), text: true }] : []),
    ...(personal.lastAttended && personal.attended > 1 ? [{ label: 'Most recent', value: formatBostonDate(personal.lastAttended), text: true }] : []),
    // An artist page: how many sets, which can exceed the shows when an artist played twice or in a back-to-back set.
    ...(personal.sets && personal.sets.sets > 0 ? [{ label: 'Sets seen', value: personal.sets.sets }] : []),
  ]
  const setNote = personal.sets && personal.sets.sets > 0
    ? [personal.sets.b2bSets > 0 ? `${personal.sets.b2bSets} back-to-back` : '', ...personal.sets.tags.map(({ tag, count }) => `${tag}${count > 1 ? ` ×${count}` : ''}`)].filter(Boolean).join(' · ')
    : ''
  const plans = [
    personal.upcomingGoing && `Going to ${personal.upcomingGoing}`,
    personal.upcomingMaybe && `Maybe ${personal.upcomingMaybe}`,
  ].filter(Boolean).join(' · ')

  return (
    <>
      <FigureGroup
        title="You"
        figures={personalFigures}
        note={`${setNote ? `${setNote}. ` : ''}Upcoming: ${plans || 'no plans yet'}`}
      />
      <FigureGroup
        title="Community"
        note={communityNote}
        figures={[
          { label: 'Past shows', value: community.pastShows },
          { label: 'Upcoming shows', value: community.upcomingShows },
          { label: includeHistorical ? 'People attended' : 'Members attended', value: community.membersAttended },
          { label: 'Total attendances', value: community.attendances },
        ]}
      />
    </>
  )
}

/** Upcoming shows (soonest first), optional middle section (e.g. releases), then compact year-grouped past history. */
export function EntityShowSections({
  shows,
  isAdmin,
  patchShow,
  onChanged,
  emptyText,
  between,
  billingFor,
  personal,
  onPersonalChange,
}: {
  shows: LoadedShow[]
  isAdmin: boolean
  patchShow: (showId: string, change: (show: LoadedShow) => LoadedShow) => void
  onChanged: () => void
  emptyText: string
  between?: ReactNode
  billingFor?: (show: LoadedShow) => string | null
  personal?: typeof SEEN_BY_ME | typeof I_WENT
  /**
   * Re-reads personal flags the server derives (Seen by me) after the member changes a past show's RSVP or Artists Seen.
   * Without it a change shows only after a reload.
   */
  onPersonalChange?: () => void
}) {
  const router = useRouter()
  const { showToast } = useToast()
  const mounted = useIsClient()
  const [isCompact] = useShowDensity()
  const management = useShowManagement({ onChanged, isAdmin })
  const updates = showUpdates<LoadedShow>({
    patchShow,
    storeAttendance: (showId, rsvps) => patchShow(showId, (show) => ({ ...show, rsvps })),
  })
  const upcomingId = useId()
  const upcoming = shows.filter((show) => !hasShowStarted(show.date_time))
  const past = shows.filter((show) => hasShowStarted(show.date_time))

  const card = (show: LoadedShow, compact: boolean, headingLevel: 'h3' | 'h4', history = false) => (
    <ShowCard
      key={show.id}
      show={show}
      rsvps={show.rsvps}
      isPast={hasShowStarted(show.date_time)}
      compact={compact}
      attendanceSummary={history}
      headingLevel={headingLevel}
      billing={billingFor?.(show) ?? null}
      isAdmin={isAdmin}
      detailHref={showPath(show)}
      onEdit={management.editShow}
      onDelete={() => management.requestDelete(show)}
      onAddMerch={hasShowStarted(show.date_time) ? management.addMerch : undefined}
      onRSVPUpdate={async (status) => {
        // Seen by me needs a Going RSVP: any other answer clears it at once. Going sets it only when Artists Seen includes
        // this artist, which the server decides, so a past show's flags are read again (not awaited: the RSVP is done).
        if (hasShowStarted(show.date_time)) onPersonalChange?.()
        await updates.updateRsvp(show.id, status, (current) => (status === 'going' ? current : { ...current, seenByMe: false }))
      }}
      onArtistsSeenSaved={onPersonalChange}
      onTicketUpdate={(myTicket) => updates.updateTicket(show.id, myTicket)}
      onGuestsUpdate={(guests) => updates.updateGuests(show.id, guests)}
      onDuplicate={(duplicate) => {
        showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
        router.push(showPath(duplicate))
      }}
    />
  )

  return (
    <>
      {shows.length === 0 && <p className="detail-quiet">{emptyText}</p>}
      {upcoming.length > 0 && (
        <section aria-labelledby={upcomingId} className="detail-section">
          <div className="detail-section-head">
            <h2 id={upcomingId}>Upcoming shows</h2>
          </div>
          <div className="show-list">{upcoming.map((show) => card(show, mounted && isCompact, 'h3'))}</div>
        </section>
      )}
      {between}
      {past.length > 0 && (
        <ShowHistory
          shows={past}
          personal={personal}
          renderShow={(show) => card(show, true, 'h4', true)}
        />
      )}
      {management.dialogs}
    </>
  )
}
