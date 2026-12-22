'use client'

// The dedicated series page (/series/[uuid], P5-14 to P5-17, DEC-130; refreshed in MAINT-13B):
// shared tinted header, actions menu, figure groups, upcoming-first (or chronological festival days),
// and compact year-grouped past history.

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Layers, ListPlus, Palette, Pencil, Plus, Route, Share2, Tent, Trash2 } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { PageMemoryContext } from '@/lib/page-memory'
import { EntityActions } from '@/components/detail/EntityActions'
import { FestivalExpenses } from '@/components/FestivalExpenses'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { HistoryFilter, plural, ShowHistory, useMineFilter } from '@/components/detail/ShowHistory'
import { EntityLoading, I_WENT } from '@/components/EntityPage'
import { ActionButton, Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FigureGroup } from '@/components/ui/figure-group'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { AddShowModal } from '@/components/AddShowModal'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { SeriesAddShowsDialog } from '@/components/SeriesAddShowsDialog'
import { SeriesDialog } from '@/components/SeriesDialog'
import { ShowCard } from '@/components/ShowCard'
import { ShowLineup } from '@/components/ShowLineup'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted } from '@/lib/attendance'
import { CompanionEntry } from '@/components/companion/CompanionEntry'
import { FestivalColorDialog } from '@/components/companion/FestivalColorDialog'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { festivalCompanionPath, hasCompanionOpened, offersCompanionLink } from '@/lib/companion/navigation'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { distinctArtistCount, festivalLineup, seriesArtwork, seriesCountLabel, seriesTicketFigure, seriesTypeLabel, summarizeSeries } from '@/lib/series'
import { showDay } from '@/lib/show-calendar'
import { showUpdates } from '@/lib/show-client'
import { seriesPath, showPath } from '@/lib/show-share'
import { useShareLink } from '@/lib/hooks/use-share-link'
import type { FestivalLineupEntry } from '@/lib/series'
import type { RSVPSummary, SeriesRef, Show, ShowArtist } from '@/lib/types'

type LoadedShow = Show & { rsvps: RSVPSummary }
type State =
  | { phase: 'loading' }
  | { phase: 'ready'; series: SeriesRef; shows: LoadedShow[]; accent: string | null }
  | { phase: 'missing' }
  | { phase: 'error' }

const TYPE_ICON = { tour: Route, festival: Tent, other: Layers } as const

function formatFestivalDay(dayIso: string, currentYear: string): string {
  return new Date(`${dayIso}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
    ...(dayIso.startsWith(currentYear) ? {} : { year: 'numeric' }),
  })
}

const shortFestivalDay = (day: string) => `${new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} ${Number(day.slice(8))}`

/**
 * The festival's whole lineup once, across all its days (FT-0167), above the day-by-day shows that keep each day's own
 * lineup. An act is one entry by canonical artist identity and says which days it plays; an act with no artist page
 * (DR-158) is listed on its own day and marked, never matched by name.
 */
function FestivalLineup({ shows }: { shows: LoadedShow[] }) {
  const entries = festivalLineup(shows)
  const days = new Set(shows.map(show => showDay(show.date_time))).size
  if (days < 2 || entries.length === 0) return null
  // The lineup hands back the entries given to it, so each still carries its days.
  const note = (artist: ShowArtist) => {
    const { days: played, artist_id } = artist as FestivalLineupEntry
    return [played.map(shortFestivalDay).join(', '), artist_id ? '' : 'not linked'].filter(Boolean).join(' · ')
  }
  return (
    <section aria-labelledby="series-lineup" className="detail-section">
      <div className="detail-section-head">
        <h2 id="series-lineup">Festival lineup</h2>
        <span className="detail-count">{plural(distinctArtistCount(entries), 'act')} across {plural(days, 'day')}</span>
      </div>
      <ShowLineup artists={entries} note={note} />
    </section>
  )
}

/**
 * A festival's days in order, past and upcoming together. "I went" narrows the past shows only, each on its own
 * attendance: a day with nothing left to list is hidden, and upcoming shows always stay.
 */
function FestivalDays({ shows, currentYear, renderShow }: {
  shows: LoadedShow[]
  currentYear: string
  renderShow: (show: LoadedShow) => ReactNode
}) {
  const asked = useMineFilter()
  const past = shows.filter(show => hasShowStarted(show.date_time))
  const attended = past.filter(I_WENT.matches)
  const mine = asked && past.length > 0
  const listed = mine ? shows.filter(show => !hasShowStarted(show.date_time) || I_WENT.matches(show)) : shows
  const days = [...new Set(listed.map(show => showDay(show.date_time)))]
  return (
    <>
      {past.length > 0 && (
        <div className="detail-section">
          <div className="detail-section-head detail-filter-row">
            <HistoryFilter title="Past shows" label={I_WENT.label} mine={mine} />
            <span className="detail-count" aria-live="polite">
              {mine ? `${attended.length} of ${plural(past.length, 'past show')}` : plural(past.length, 'past show')}
            </span>
          </div>
          {mine && attended.length === 0 && <p className="detail-quiet">{I_WENT.emptyText}</p>}
        </div>
      )}
      {days.map(day => (
        <section key={day} aria-labelledby={`series-day-${day}`} className="detail-section">
          <div className="detail-section-head">
            <h2 id={`series-day-${day}`}>{formatFestivalDay(day, currentYear)}</h2>
          </div>
          <div className="show-list">{listed.filter(show => showDay(show.date_time) === day).map(renderShow)}</div>
        </section>
      ))}
    </>
  )
}

export function SeriesDetail({ seriesId }: { seriesId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const share = useShareLink()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus()
  const [isCompact] = useShowDensity()
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [editingSeries, setEditingSeries] = useState(false)
  const [addingExisting, setAddingExisting] = useState(false)
  const [choosingColor, setChoosingColor] = useState(false)
  const [addDate, setAddDate] = useState<{ key: number; startFrom: Show | null } | null>(null)
  const [addDateKey, setAddDateKey] = useState(1)
  const [removing, setRemoving] = useState<Show | null>(null)
  const [removeError, setRemoveError] = useState('')
  const [deletingSeries, setDeletingSeries] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const memory = useReturnMemory(`series:${seriesId}`)
  useReturnedScroll(memory, state.phase === 'ready')

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/series/${seriesId}`, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (signal?.aborted) return
      if (response.status === 401) { router.push('/auth/login'); return }
      if (response.status === 404) { setState({ phase: 'missing' }); return }
      if (!response.ok) throw new Error('Could not load the group')
      const body = await response.json() as { series: SeriesRef; shows: LoadedShow[]; branding?: { accent: string | null } | null }
      if (!signal?.aborted) setState({ phase: 'ready', series: body.series, shows: body.shows, accent: body.branding?.accent ?? null })
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading series:', error)
      setState({ phase: 'error' })
    }
  }, [seriesId, router])

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt])

  const reload = () => setAttempt(count => count + 1)
  // A festival's own color (FT-0174) runs through its page; every other group keeps the plain page.
  const brand = state.phase === 'ready' ? state.accent : null
  const brandAccent = useCompanionAccent(null, null, brand)
  const management = useShowManagement({ onChanged: reload, isAdmin: profile?.is_admin ?? false })

  const patchShow = (showId: string, change: (show: LoadedShow) => LoadedShow) =>
    setState(current => current.phase === 'ready'
      ? { ...current, shows: current.shows.map(show => show.id === showId ? change(show) : show) }
      : current)
  const updates = showUpdates<LoadedShow>({
    patchShow,
    storeAttendance: (showId, rsvps) => patchShow(showId, show => ({ ...show, rsvps })),
  })

  const removeFromSeries = async () => {
    if (!removing) return
    setRemoveError('')
    try {
      const response = await fetch(`/api/series/${seriesId}/shows/${removing.id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not remove the show')
      showToast({ title: 'Removed from group', description: `“${removing.title}” is no longer in this group.`, type: 'success', duration: 4000 })
      setRemoving(null)
      reload()
    } catch (error) {
      setRemoveError(error instanceof Error ? error.message : 'Could not remove the show')
    }
  }

  const deleteSeries = async () => {
    setDeleteError('')
    setDeleteBusy(true)
    try {
      const response = await fetch(`/api/series/${seriesId}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not delete the group')
      showToast({ title: 'Group deleted', description: 'Its shows were kept.', type: 'success', duration: 4000 })
      router.replace('/shows')
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete the group')
    } finally {
      setDeleteBusy(false)
    }
  }

  if (profileFailed) return <ProfileLoadError page="This group" onRetry={retryProfile} />

  let content
  let dialogs = null
  if (!mounted || state.phase === 'loading') {
    content = <EntityLoading label="Loading group" />
  } else if (state.phase === 'missing') {
    content = (
      <>
        <h1 className="sr-only">Group not found</h1>
        <EmptyState icon={Layers} title="This group doesn’t exist"
          description="It may have been deleted, or the link is wrong."
          actionLabel="Back to shows" onAction={() => router.push('/shows')} />
      </>
    )
  } else if (state.phase === 'error') {
    content = (
      <>
        <h1 className="sr-only">Error loading group</h1>
        <ErrorState title="Could not load this group" onRetry={() => { setState({ phase: 'loading' }); reload() }} />
      </>
    )
  } else {
    const { series, shows, accent } = state
    const orderedShows = [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
    const summary = summarizeSeries(orderedShows)
    const tickets = seriesTicketFigure(series.type, summary)
    const past = orderedShows.filter(show => hasShowStarted(show.date_time))
    const upcoming = orderedShows.filter(show => !hasShowStarted(show.date_time))
    const TypeIcon = TYPE_ICON[series.type ?? 'other'] ?? Layers
    const typeLabel = seriesTypeLabel(series.type)
    const [count, countUnit = 'shows'] = seriesCountLabel(series.type, orderedShows).split(' ')
    const countHeading = countUnit[0].toUpperCase() + countUnit.slice(1)
    const unit = series.type === 'tour' ? 'stop' : 'show'
    const metaSpan = [summary.span, summary.places].filter(Boolean).join(' · ')
    const currentYear = showDay(new Date()).slice(0, 4)

    const card = (show: LoadedShow, compact: boolean, headingLevel: 'h3' | 'h4', history = false) => (
      <ShowCard
        key={show.id}
        show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)} compact={compact} headingLevel={headingLevel} hideSeries
        attendanceSummary={history}
        isAdmin={profile?.is_admin ?? false}
        detailHref={showPath(show)}
        onEdit={management.editShow}
        onDelete={() => management.requestDelete(show)}
        onAddMerch={hasShowStarted(show.date_time) ? management.addMerch : undefined}
        onRemoveFromSeries={() => { setRemoveError(''); setRemoving(show) }}
        onRSVPUpdate={(status) => updates.updateRsvp(show.id, status)}
        onTicketUpdate={(myTicket) => updates.updateTicket(show.id, myTicket)}
        onGuestsUpdate={(guests) => updates.updateGuests(show.id, guests)}
        onDuplicate={(duplicate) => {
          showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
          router.push(showPath(duplicate))
        }}
      />
    )

    content = (
      <>
        <EntityHeader
          variant="tour"
          art={<EntityArt src={seriesArtwork(series, orderedShows)} name={series.name} shape="poster" />}
          title={series.name}
          brand={accent}
          meta={(
            <>
              <span className="detail-kind"><TypeIcon aria-hidden="true" />{typeLabel}</span>
              {metaSpan && <span>{metaSpan}</span>}
            </>
          )}
          description={series.description}
          actions={(
            <EntityActions
              label="Group actions"
              primary={(
                // FT-0372: a group mostly gathers shows that already exist, so that comes first; creating one stays beside it.
                <>
                  <ActionButton type="button" variant="default" onClick={() => setAddingExisting(true)}>
                    <ListPlus aria-hidden="true" />Add shows
                  </ActionButton>
                  <ActionButton type="button" onClick={() => { setAddDateKey(k => k + 1); setAddDate({ key: addDateKey, startFrom: orderedShows.at(-1) ?? null }) }}>
                    <Plus aria-hidden="true" />New show
                  </ActionButton>
                </>
              )}
              menu={[
                { label: 'Share group', icon: <Share2 aria-hidden="true" />, onSelect: () => void share({ title: series.name, path: seriesPath(series) }) },
                { label: 'Edit group', icon: <Pencil aria-hidden="true" />, onSelect: () => setEditingSeries(true) },
                profile?.is_admin && series.type === 'festival' && { label: 'Festival color', icon: <Palette aria-hidden="true" />, onSelect: () => setChoosingColor(true) },
                profile?.is_admin && {
                  label: 'Delete group',
                  icon: <Trash2 aria-hidden="true" />,
                  danger: true,
                  onSelect: () => { setDeleteError(''); setDeletingSeries(true) },
                },
              ]}
            />
          )}
          figures={(
            <>
              <FigureGroup
                title="You"
                figures={[
                  ...(series.type === 'festival'
                    ? [{ label: 'Days attended', value: summary.attendedDays }, { label: 'Days going', value: summary.goingDays }]
                    : [{ label: 'Attended', value: summary.attended }, { label: 'Going', value: summary.goingUpcoming }]),
                  ...(tickets ? [{ ...tickets, text: true }] : []),
                ]}
              />
              <FigureGroup
                title={typeLabel}
                figures={[
                  { label: countHeading, value: count },
                  { label: 'Upcoming shows', value: summary.upcoming },
                  { label: 'Past shows', value: summary.past },
                ]}
              />
            </>
          )}
        />

        {series.type === 'festival' && mounted && orderedShows.some((show) => offersCompanionLink(show.date_time)) && (
          // Festival Mode (FT-0174): the same doorway as Concert Day, offered until the last day is over.
          <CompanionEntry kind="festival" href={festivalCompanionPath(series)}
            open={orderedShows.some(show => hasCompanionOpened(show.date_time))}
            note="The whole festival’s timetable, and your plan for every day." />
        )}

        {orderedShows.length === 0 ? (
          <EmptyState icon={Layers} title="No shows yet"
            description="Add shows that are already in Show Tracker, or create a new one." />
        ) : series.type === 'festival' ? (
          <>
            <FestivalLineup shows={orderedShows} />
            <FestivalDays shows={orderedShows} currentYear={currentYear}
              renderShow={show => card(show, hasShowStarted(show.date_time) || (mounted && isCompact), 'h3')} />
            {/* Whole-festival expenses (FT-0097): the member's own, counted once, apart from each day's. */}
            <FestivalExpenses series={series} />
          </>
        ) : (
          <>
            {upcoming.length > 0 && (
              <section aria-labelledby="series-upcoming" className="detail-section">
                <div className="detail-section-head">
                  <h2 id="series-upcoming">{series.type === 'tour' ? 'Next stops' : 'Upcoming shows'}</h2>
                </div>
                <div className="show-list">{upcoming.map(show => card(show, mounted && isCompact, 'h3'))}</div>
              </section>
            )}
            {past.length > 0 && (
              <ShowHistory
                shows={past}
                unit={unit}
                title={series.type === 'tour' ? 'Past stops' : 'Past shows'}
                personal={I_WENT}
                renderShow={show => card(show, true, 'h4', true)}
              />
            )}
          </>
        )}
      </>
    )

    dialogs = (
      <>
        <SeriesDialog open={editingSeries} onOpenChange={setEditingSeries} series={series} onSaved={reload} />
        {choosingColor && (
          <FestivalColorDialog festivalId={series.id} name={series.name} accent={accent} poster={seriesArtwork(series, orderedShows)}
            onClose={() => setChoosingColor(false)} onSaved={() => { setChoosingColor(false); reload() }} />
        )}
        <SeriesAddShowsDialog open={addingExisting} onOpenChange={setAddingExisting}
          seriesId={series.id} seriesName={series.name} onAdded={reload} />
        {addDate && (
          <AddShowModal key={addDate.key} open onOpenChange={(open) => { if (!open) setAddDate(null) }}
            startFrom={addDate.startFrom} seriesId={series.id}
            onShowAdded={() => {
              showToast({ title: 'Show added', description: 'The new show was added to this group.', type: 'success', duration: 4000 })
              reload()
            }} />
        )}
        <ConfirmDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }}
          title="Remove from group?"
          description={removing ? `“${removing.title}” stays in Shows. It just stops being part of “${series.name}”. RSVPs, tickets and expenses are not affected.` : ''}
          confirmLabel="Remove" tone="default" error={removeError} onConfirm={() => void removeFromSeries()} />
        <ConfirmDialog open={deletingSeries} onOpenChange={setDeletingSeries}
          title="Delete this group?"
          description={`“${series.name}” will be deleted. Its ${orderedShows.length} show${orderedShows.length === 1 ? ' is' : 's are'} kept, and attendance, day expenses, badges and show counts do not change.${series.type === 'festival' ? ' Expenses members recorded for the whole festival are deleted with it, and cannot be restored.' : ''}`}
          confirmLabel="Delete group" loadingLabel="Deleting…" loading={deleteBusy} error={deleteError}
          onConfirm={() => void deleteSeries()} />
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page" style={brandAccent} data-branded={brand ? '' : undefined}>
      <DetailBackLink />
      <PageMemoryContext value={memory}>
        <div className="show-detail detail-flow">{content}</div>
      </PageMemoryContext>
      {dialogs}
      {management.dialogs}
      <PWAFeatures onRefresh={reload} />
    </main>
  )
}
