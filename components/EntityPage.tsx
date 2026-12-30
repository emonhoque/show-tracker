'use client'

// Shared parts of the artist and venue pages (Phase 6, DEC-137; refreshed in MAINT-13B): loading the page payload
// through the member's session, its loading and failure states, and the upcoming and past shows.

import { memo, useCallback, useEffect, useId, useMemo, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { DetailBackLink } from '@/components/DetailBackLink'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { type PageMemory } from '@/lib/page-memory'
import { ShowHistory } from '@/components/detail/ShowHistory'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { PageContent } from '@/components/PageContent'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ShowCard } from '@/components/ShowCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { mayWith, type AdminAccess } from '@/lib/permissions'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted, isAhead } from '@/lib/attendance'
import { goesAhead, isPending } from '@/lib/show-lifecycle'
import { useIsClient } from '@/lib/hooks/browser-state'
import { usePageLoad } from '@/lib/hooks/use-page-load'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { useStableActions } from '@/lib/hooks/use-stable-actions'
import { answerKeeper } from '@/lib/page-answers'
import { showUpdates } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import type { CommunityStats, PersonalStats } from '@/lib/entity-stats'
import type { RSVPSummary, Show } from '@/lib/types'
import type { MyTicket } from '@/lib/tickets'
import type { LucideIcon } from 'lucide-react'

/** `seenByMe`: artist pages only, the viewer's own "Seen by me" flag (MAINT-15 part B); false for a show they attended without seeing the artist. */
export type LoadedShow = Show & { rsvps: RSVPSummary; seenByMe?: boolean }

/** The personal history filter (MAINT-15 part B). Artist pages: Seen by me; venue and group pages: I went. */
export const SEEN_BY_ME = {
  label: 'Seen by me',
  matches: (show: LoadedShow) => show.seenByMe === true,
  emptyText: 'No past show here where you saw this artist. Artists Seen on each show decides this.',
}
export const I_WENT = {
  label: 'I went',
  matches: (show: LoadedShow) => show.myStatus === 'going' && goesAhead(show),
  emptyText: 'You have not marked Went on any past show here.',
}
/** A past card names who went, up to this many; a larger crowd is a count until the card is opened, so one festival never fills a phone. */
export const NAMES_IN_HISTORY = 12
export interface EntityStatsPayload { community: CommunityStats; personal: PersonalStats }

/**
 * Loads a page payload; `setData` and `patchShow` update it in place after an edit, RSVP or ticket change. `refresh`
 * re-reads it without a loading state and keeps what is shown if that read fails.
 */
export function useEntityPage<T extends { shows?: LoadedShow[] }>(url: string) {
  const { state, setState, reload, retry, setData } = usePageLoad<T>(url, { subject: 'page' })
  // Back returns to where the member was once the page's data is here again.
  const memory = useReturnMemory(url)
  useReturnedScroll(memory, state.phase === 'ready')

  // A later refresh supersedes an earlier one, so a slow older response never replaces a newer one.
  const refreshing = useRef<AbortController | null>(null)
  useEffect(() => () => refreshing.current?.abort(), [])
  const refresh = useCallback(async () => {
    refreshing.current?.abort()
    const request = new AbortController()
    refreshing.current = request
    const keep = answerKeeper(url)
    try {
      const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal: request.signal })
      if (!response.ok) throw new Error(`Refresh failed with ${response.status}`)
      const data = await response.json() as T
      if (request.signal.aborted) return
      keep(data)
      setState((current) => (current.phase === 'ready' ? { phase: 'ready', data } : current))
    } catch (error) {
      if (!request.signal.aborted) console.error('Error refreshing page:', error)
    }
  }, [url, setState])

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
      <PageContent memory={memory} className="show-detail detail-flow">{children}</PageContent>
      {dialogs}
      <PWAFeatures onRefresh={onRefresh} />
    </main>
  )
}

/** `variant`: the masthead that is coming, so the page does not move when it does. */
export function EntityLoading({ label, variant }: { label: string; variant?: 'artist' | 'venue' }) {
  return (
    <div role="status" aria-label={label} className="detail-flow">
      <h1 className="sr-only">{label}</h1>
      <div className="detail-header" data-variant={variant} aria-hidden="true">
        <Skeleton className="detail-art" data-shape={variant === 'artist' ? 'round' : variant ? undefined : 'poster'} />
        <div className="detail-identity space-y-2">
          <Skeleton className="h-7 w-48 max-w-full rounded-chip" />
          <Skeleton className="h-4 w-32 rounded-chip" />
        </div>
        <div className="detail-actions"><Skeleton className="h-11 w-56 max-w-full rounded-control" /></div>
      </div>
      {variant && <Skeleton aria-hidden="true" className="h-8 w-72 max-w-full rounded-chip" />}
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

type EntityCardActions = {
  edit: (show: Show) => void
  remove: (show: Show) => void
  changeStatus: (show: Show) => void
  addMerch: (show: Show) => void
  updateRsvp: (show: LoadedShow, status: NonNullable<Show['myStatus']> | null) => Promise<void>
  artistsSeenSaved: () => void
  updateTicket: (showId: string, ticket: MyTicket) => void | Promise<void>
  updateGuests: (showId: string, guests: number) => void | Promise<void>
  duplicated: (show: Show) => void
}

/** One show of the page. It is drawn again only when it changes, not at every step in which a long history is filled in. */
const EntityShowCard = memo(function EntityShowCard({ show, isPast, compact, headingLevel, hideVenue, billing, isAdmin, mayRecycle, actions }: {
  show: LoadedShow
  isPast: boolean
  compact: boolean
  headingLevel: 'h3' | 'h4'
  hideVenue: boolean
  billing: string | null
  isAdmin: boolean
  mayRecycle: boolean
  /** The same functions on every render (`useStableActions`). */
  actions: EntityCardActions
}) {
  return (
    <ShowCard
      show={show}
      rsvps={show.rsvps}
      isPast={isPast}
      compact={compact}
      attendanceSummary={isPast && show.rsvps.going.length > NAMES_IN_HISTORY}
      hideVenue={hideVenue}
      headingLevel={headingLevel}
      billing={billing}
      isAdmin={isAdmin} mayRecycle={mayRecycle}
      detailHref={showPath(show)}
      onEdit={actions.edit}
      onDelete={() => actions.remove(show)}
      onChangeStatus={actions.changeStatus}
      onAddMerch={isPast ? actions.addMerch : undefined}
      onRSVPUpdate={(status) => actions.updateRsvp(show, status)}
      onArtistsSeenSaved={actions.artistsSeenSaved}
      onTicketUpdate={(ticket) => actions.updateTicket(show.id, ticket)}
      onGuestsUpdate={(guests) => actions.updateGuests(show.id, guests)}
      onDuplicate={actions.duplicated}
    />
  )
})

/** Upcoming shows (soonest first), optional middle section (e.g. releases), then compact year-grouped past history. */
export function EntityShowSections({
  shows,
  access,
  patchShow,
  onChanged,
  emptyText,
  between,
  billingFor,
  personal,
  hideVenue = false,
  historyId,
  onPersonalChange,
  onPlanChange,
}: {
  shows: LoadedShow[]
  /** What the viewer may administer; null while it is not known. */
  access: AdminAccess | null
  patchShow: (showId: string, change: (show: LoadedShow) => LoadedShow) => void
  onChanged: () => void
  emptyText: string
  between?: ReactNode
  billingFor?: (show: LoadedShow) => string | null
  personal?: typeof SEEN_BY_ME | typeof I_WENT
  /** A venue's own page does not repeat its name on every card. */
  hideVenue?: boolean
  /** The heading id of Past shows, for the summary that leads there. */
  historyId?: string
  /**
   * Re-reads what the server derives (Seen by me, the community facts, the artists seen at a venue) after the member changes a past
   * show's RSVP or Artists Seen. Without it a change shows only after a reload.
   */
  onPersonalChange?: () => void
  /** The same after the answer to an upcoming show, where the server derives something from plans (a venue's outlined stamp). */
  onPlanChange?: () => void
}) {
  const router = useRouter()
  const { showToast } = useToast()
  const mounted = useIsClient()
  const [isCompact] = useShowDensity()
  const isAdmin = access?.administrator ?? false, mayRecycle = mayWith(access, 'shows.recycle')
  const management = useShowManagement({ onChanged, mayRecycle, mayGroup: mayWith(access, 'groups.manage') })
  const updates = showUpdates<LoadedShow>({
    patchShow,
    storeAttendance: (showId, rsvps) => patchShow(showId, (show) => ({ ...show, rsvps })),
  })
  const upcomingId = useId()
  const pendingId = useId()
  const upcoming = shows.filter((show) => isAhead(show))
  const pending = shows.filter((show) => isPending(show))
  // Kept while the shows are: the history sorts and groups the whole list by it.
  const past = useMemo(() => shows.filter((show) => !isAhead(show) && !isPending(show)), [shows])
  const actions: EntityCardActions = useStableActions({
    edit: management.editShow,
    remove: management.requestDelete,
    changeStatus: management.changeStatus,
    addMerch: management.addMerch,
    updateRsvp: async (show: LoadedShow, status: NonNullable<Show['myStatus']> | null) => {
      // Seen by me needs a Going RSVP: any other answer clears it at once. Going sets it only when Artists Seen includes
      // this artist, which the server decides, so a past show's flags are read again (not awaited: the RSVP is done).
      if (hasShowStarted(show.date_time)) onPersonalChange?.()
      else onPlanChange?.()
      await updates.updateRsvp(show.id, status, (current) => (status === 'going' ? current : { ...current, seenByMe: undefined }))
    },
    artistsSeenSaved: () => onPersonalChange?.(),
    updateTicket: updates.updateTicket,
    updateGuests: updates.updateGuests,
    duplicated: (duplicate: Show) => {
      showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
      router.push(showPath(duplicate))
    },
  })

  const card = (show: LoadedShow, compact: boolean, headingLevel: 'h3' | 'h4') => (
    <EntityShowCard key={show.id} show={show} isPast={hasShowStarted(show.date_time)} compact={compact} headingLevel={headingLevel}
      hideVenue={hideVenue} billing={billingFor?.(show) ?? null} isAdmin={isAdmin} mayRecycle={mayRecycle} actions={actions} />
  )

  return (
    <>
      {shows.length === 0 && <p className="detail-quiet">{emptyText}</p>}
      {upcoming.length > 0 && (
        <section aria-labelledby={upcomingId} className="detail-section">
          <div className="detail-section-head">
            <h2 id={upcomingId}>Upcoming shows</h2>
          </div>
          {/* Drawn Detailed by the server, out of sight where this device chose Compact (lib/device-choices.ts). */}
          <div className="show-list" data-undecided={mounted ? undefined : 'cards'}>{upcoming.map((show) => card(show, mounted && isCompact, 'h3'))}</div>
        </section>
      )}
      {pending.length > 0 && (
        <section aria-labelledby={pendingId} className="detail-section">
          <div className="detail-section-head">
            <h2 id={pendingId}>Postponed and cancelled</h2>
          </div>
          <div className="show-list" data-undecided={mounted ? undefined : 'cards'}>{pending.map((show) => card(show, mounted && isCompact, 'h3'))}</div>
        </section>
      )}
      {between}
      {past.length > 0 && (
        <ShowHistory
          shows={past}
          personal={personal}
          headingId={historyId}
          renderShow={(show) => card(show, true, 'h4')}
        />
      )}
      {management.dialogs}
    </>
  )
}
