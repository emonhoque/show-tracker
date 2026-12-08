'use client'

// The dedicated series page (/series/[uuid], P5-14 to P5-17, DEC-130): the series, a summary of its dates, and every
// date as the same ShowCard the Shows list and the show page use, in date order with Past dates separated from
// upcoming ones. Series management (edit, add existing shows, add a date, remove a date) is open to every member;
// deleting the series is administrator-only (decided by the database). Deleting a series never deletes its shows.

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Layers, Pencil, Plus, Trash2, ListPlus } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { ActionButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { AddShowModal } from '@/components/AddShowModal'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { SeriesAddShowsDialog } from '@/components/SeriesAddShowsDialog'
import { SeriesArtwork } from '@/components/SeriesArtwork'
import { SeriesDialog } from '@/components/SeriesDialog'
import { ShowCard } from '@/components/ShowCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted } from '@/lib/attendance'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import { seriesArtwork, seriesCountLabel, seriesTypeLabel, summarizeSeries } from '@/lib/series'
import { fetchShowRsvps } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import { afterRsvp, type MyTicket } from '@/lib/tickets'
import type { RSVPSummary, SeriesRef, Show } from '@/lib/types'

type LoadedShow = Show & { rsvps: RSVPSummary }
type State =
  | { phase: 'loading' }
  | { phase: 'ready'; series: SeriesRef; shows: LoadedShow[] }
  | { phase: 'missing' }
  | { phase: 'error' }

export function SeriesDetail({ seriesId }: { seriesId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<{ is_admin: boolean }>({ noCache: true })
  const [isCompact] = useShowDensity()
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [editingSeries, setEditingSeries] = useState(false)
  const [addingExisting, setAddingExisting] = useState(false)
  const [addDate, setAddDate] = useState<{ key: number; startFrom: Show | null } | null>(null)
  const [removing, setRemoving] = useState<Show | null>(null)
  const [removeError, setRemoveError] = useState('')
  const [deletingSeries, setDeletingSeries] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/series/${seriesId}`, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (signal?.aborted) return
      if (response.status === 401) { router.push('/auth/login'); return }
      if (response.status === 404) { setState({ phase: 'missing' }); return }
      if (!response.ok) throw new Error('Could not load the group')
      const body = await response.json() as { series: SeriesRef; shows: LoadedShow[] }
      if (!signal?.aborted) setState({ phase: 'ready', series: body.series, shows: body.shows })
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
  const management = useShowManagement({ onChanged: reload })

  const patchShow = (showId: string, change: (show: LoadedShow) => LoadedShow) =>
    setState(current => current.phase === 'ready'
      ? { ...current, shows: current.shows.map(show => show.id === showId ? change(show) : show) }
      : current)
  const refreshAttendance = async (showId: string) => {
    const rsvps = await fetchShowRsvps(showId)
    if (rsvps) patchShow(showId, show => ({ ...show, rsvps }))
  }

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

  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  let content
  let dialogs = null
  if (!mounted || state.phase === 'loading') {
    content = <div aria-label="Loading group"><h1 className="sr-only">Loading group</h1><ShowCardSkeleton /></div>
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
    const { series, shows } = state
    const summary = summarizeSeries(shows)
    const past = shows.filter(show => hasShowStarted(show.date_time))
    const upcoming = shows.filter(show => !hasShowStarted(show.date_time))
    const facts = [
      seriesTypeLabel(series.type),
      seriesCountLabel(series.type, shows),
      summary.count > 0 && `${summary.upcoming} upcoming show${summary.upcoming === 1 ? '' : 's'}, ${summary.past} past show${summary.past === 1 ? '' : 's'}`,
      summary.span,
      summary.places,
    ].filter(Boolean).join(' · ')
    const yours = [
      summary.goingUpcoming > 0 && `You’re going to ${summary.goingUpcoming} show${summary.goingUpcoming === 1 ? '' : 's'}`,
      summary.attended > 0 && `You attended ${summary.attended} show${summary.attended === 1 ? '' : 's'}`,
      summary.goingUpcoming > 0 && `Tickets secured for ${summary.ticketsSecured} of ${summary.goingUpcoming}`,
    ].filter(Boolean).join(' · ')

    const card = (show: LoadedShow) => (
      <ShowCard
        key={show.id}
        show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)} compact={isCompact} hideSeries
        isAdmin={profile?.is_admin ?? false}
        detailHref={showPath(show.id)}
        onEdit={management.editShow}
        onDelete={() => management.requestDelete(show)}
        onAddMerch={hasShowStarted(show.date_time) ? management.addMerch : undefined}
        onRemoveFromSeries={() => { setRemoveError(''); setRemoving(show) }}
        onRSVPUpdate={async (status) => { patchShow(show.id, current => afterRsvp(current, status ?? null)); await refreshAttendance(show.id) }}
        onTicketUpdate={async (myTicket: MyTicket) => { patchShow(show.id, current => ({ ...current, myTicket })); await refreshAttendance(show.id) }}
        onDuplicate={(duplicate) => {
          showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
          router.push(showPath(duplicate.id))
        }}
      />
    )

    content = (
      <>
        <header className="series-header">
          <SeriesArtwork src={seriesArtwork(series, shows)} className="series-header-art" />
          <div className="min-w-0">
            <h1 className="series-title">{series.name}</h1>
            {series.description && <p className="series-description">{series.description}</p>}
            <p className="series-facts">{facts}</p>
            {yours && <p className="series-facts">{yours}</p>}
          </div>
        </header>
        <div className="series-actions" role="group" aria-label="Group actions">
          <ActionButton type="button" onClick={() => setAddDate({ key: Date.now(), startFrom: shows.at(-1) ?? null })}><Plus aria-hidden="true" />Add show</ActionButton>
          <ActionButton type="button" onClick={() => setAddingExisting(true)}><ListPlus aria-hidden="true" />Add existing shows</ActionButton>
          <ActionButton type="button" onClick={() => setEditingSeries(true)}><Pencil aria-hidden="true" />Edit group</ActionButton>
          {profile?.is_admin && (
            <ActionButton type="button" variant="outline" className="text-danger hover:bg-danger/10" onClick={() => { setDeleteError(''); setDeletingSeries(true) }}>
              <Trash2 aria-hidden="true" />Delete group
            </ActionButton>
          )}
        </div>
        {shows.length === 0 ? (
          <EmptyState icon={Layers} title="No shows yet"
            description="Add a new show, or add shows that already exist." />
        ) : (
          <>
            {past.length > 0 && (
              <section aria-labelledby="series-past" className="series-section">
                <h2 id="series-past" className="series-section-title">Past shows</h2>
                <div className="show-list">{past.map(card)}</div>
              </section>
            )}
            {upcoming.length > 0 && (
              <section aria-labelledby="series-upcoming" className="series-section">
                <h2 id="series-upcoming" className="series-section-title">Upcoming shows</h2>
                <div className="show-list">{upcoming.map(card)}</div>
              </section>
            )}
          </>
        )}
      </>
    )

    dialogs = (
      <>
        <SeriesDialog open={editingSeries} onOpenChange={setEditingSeries} series={series} onSaved={reload} />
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
          description={`“${series.name}” will be deleted. Its ${shows.length} show${shows.length === 1 ? ' is' : 's are'} kept, and attendance, expenses, badges and show counts do not change.`}
          confirmLabel="Delete group" loadingLabel="Deleting…" loading={deleteBusy} error={deleteError}
          onConfirm={() => void deleteSeries()} />
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page">
      <DetailBackLink />
      <div className="show-detail">{content}</div>
      {dialogs}
      {management.dialogs}
      <PWAFeatures onRefresh={reload} />
    </main>
  )
}
