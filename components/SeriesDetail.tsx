'use client'

// The dedicated series page (/series/[uuid], P5-14 to P5-17, DEC-130; refreshed in MAINT-13B and FT-0378): the shared header with
// the viewer's part in one sentence and the group's actions, who is going to which of the dates ahead, the shows upcoming first,
// and past shows by year with the names of who went. A festival opens on one year, in day order; its earlier years are closed below.

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown, Layers, ListPlus, Palette, Pencil, Plus, Route, Share2, Tent, Trash2 } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { failureText } from '@/lib/failure-text'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { PageMemoryContext, useRemembered } from '@/lib/page-memory'
import { EntityActions } from '@/components/detail/EntityActions'
import { FestivalExpenses } from '@/components/FestivalExpenses'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { FirstShows } from '@/components/detail/FirstShows'
import { WhosGoing } from '@/components/detail/WhosGoing'
import { HistoryFilter, plural, ShowHistory, useMineFilter } from '@/components/detail/ShowHistory'
import { EntityLoading, I_WENT, NAMES_IN_HISTORY } from '@/components/EntityPage'
import { ActionButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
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
import { festivalCompanionPath, festivalDoor } from '@/lib/companion/navigation'
import { useIsClient, useMediaQuery } from '@/lib/hooks/browser-state'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { useFocusAfterShowRemoval } from '@/lib/hooks/use-focus-after-show-removal'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import {
  currentFestivalYear, distinctArtistCount, festivalLineup, festivalYears, formatDateSpan, groupSentence, seriesArtwork, seriesCountLabel, seriesTypeLabel, summarizeSeries,
  whosGoingDates, whoWent,
} from '@/lib/series'
import { showDay } from '@/lib/show-calendar'
import { showUpdates } from '@/lib/show-client'
import { seriesPath, showPath } from '@/lib/show-share'
import { useShareLink } from '@/lib/hooks/use-share-link'
import type { FestivalLineupEntry, FestivalYear } from '@/lib/series'
import type { RSVPSummary, SeriesRef, Show, ShowArtist } from '@/lib/types'

type LoadedShow = Show & { rsvps: RSVPSummary }
type State =
  | { phase: 'loading' }
  | { phase: 'ready'; series: SeriesRef; shows: LoadedShow[]; accent: string | null; viewerId: string | null }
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
 * One year's whole lineup once, across all its days (FT-0167), beside the day-by-day shows that keep each day's own
 * lineup: above them, or below them on a phone, where it would push the days away. An act is one entry by canonical artist identity and says which days it plays; an act with no artist page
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
        <span className="detail-count">{plural(distinctArtistCount(entries), 'artist')} across {plural(days, 'day')}</span>
      </div>
      <ShowLineup artists={entries} note={note} />
    </section>
  )
}

/** The "I went" choice over a festival's past shows. There is one on the page, over whatever past shows come first. */
function PastFilter({ past, mine }: { past: LoadedShow[]; mine: boolean }) {
  const attended = past.filter(I_WENT.matches).length
  return (
    <>
      <div className="detail-section-head detail-filter-row">
        <HistoryFilter title="Past shows" label={I_WENT.label} mine={mine} />
        <span className="detail-count" aria-live="polite">
          {mine ? `${attended} of ${plural(past.length, 'past show')}` : plural(past.length, 'past show')}
        </span>
      </div>
      {mine && attended === 0 && <p className="detail-quiet">{I_WENT.emptyText}</p>}
    </>
  )
}

/** The shows of one festival year, a section for each day in order, past and upcoming together. */
function FestivalDays({ shows, currentYear, renderShow }: {
  shows: LoadedShow[]
  currentYear: string
  renderShow: (show: LoadedShow) => ReactNode
}) {
  const days = [...new Set(shows.map(show => showDay(show.date_time)))]
  return days.map(day => (
    <section key={day} aria-labelledby={`series-day-${day}`} className="detail-section">
      <div className="detail-section-head">
        <h2 id={`series-day-${day}`}>{formatFestivalDay(day, currentYear)}</h2>
      </div>
      <div className="show-list">{shows.filter(show => showDay(show.date_time) === day).map(renderShow)}</div>
    </section>
  ))
}

const spanOf = (shows: readonly LoadedShow[]) => formatDateSpan(shows[0].date_time, shows[shows.length - 1].date_time)

/** An earlier year of a festival, closed: its dates and who went. Opened, it lists that year's shows. */
function EarlierYear({ held, viewerId, renderShow }: { held: FestivalYear<LoadedShow>; viewerId: string | null; renderShow: (show: LoadedShow) => ReactNode }) {
  const [open, setOpen] = useRemembered(`festival-year:${held.year}`, false)
  const listId = `festival-year-${held.year}`
  return (
    <div className="group-year">
      <h3>
        <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
          <b>{held.year}</b>
          <span className="group-year-text">{spanOf(held.shows)}<span>{whoWent(held.shows, viewerId)}</span></span>
          <ChevronDown aria-hidden="true" />
        </button>
      </h3>
      <div id={listId} className="show-list" hidden={!open}>{open && held.shows.map(renderShow)}</div>
    </div>
  )
}

/**
 * A festival group holds every year it was held (lib/series.ts festivalYears). The page is about one of them, the one Festival
 * Mode is about; a year already announced after it is listed next, and earlier years are closed below. "I went" narrows past
 * shows only, each on its own attendance: a day or a year with nothing left to list is hidden, and upcoming shows always stay.
 */
function FestivalYears({ years, current, viewerId, currentYear, lineupLast, renderShow }: {
  years: FestivalYear<LoadedShow>[]
  current: FestivalYear<LoadedShow>
  viewerId: string | null
  currentYear: string
  /** Phones: the days come before the lineup. */
  lineupLast: boolean
  renderShow: (show: LoadedShow, headingLevel: 'h3' | 'h4') => ReactNode
}) {
  const asked = useMineFilter()
  const past = years.flatMap(entry => entry.shows).filter(show => hasShowStarted(show.date_time))
  const mine = asked && past.length > 0
  const keep = (show: LoadedShow) => !mine || !hasShowStarted(show.date_time) || I_WENT.matches(show)
  const later = years.filter(entry => entry.year > current.year).flatMap(entry => entry.shows)
  const earlier = years.filter(entry => entry.year < current.year).reverse()
    .map(entry => ({ ...entry, shows: entry.shows.filter(keep) })).filter(entry => entry.shows.length > 0)
  const startsAbove = current.shows.some(show => hasShowStarted(show.date_time))
  const lineup = <FestivalLineup shows={current.shows} />
  return (
    <>
      {!lineupLast && lineup}
      {startsAbove && <div className="detail-section"><PastFilter past={past} mine={mine} /></div>}
      <FestivalDays shows={current.shows.filter(keep)} currentYear={currentYear} renderShow={show => renderShow(show, 'h3')} />
      {lineupLast && lineup}
      {later.length > 0 && (
        <section aria-labelledby="series-later" className="detail-section">
          <div className="detail-section-head"><h2 id="series-later">Later dates</h2></div>
          <div className="show-list">{later.map(show => renderShow(show, 'h3'))}</div>
        </section>
      )}
      {(earlier.length > 0 || (!startsAbove && past.length > 0)) && (
        <section aria-labelledby="series-earlier" className="detail-section">
          <div className="detail-section-head"><h2 id="series-earlier">Earlier years</h2></div>
          {!startsAbove && <PastFilter past={past} mine={mine} />}
          {earlier.length > 0 && (
            <div className="group-years">
              {earlier.map(entry => <EarlierYear key={entry.year} held={entry} viewerId={viewerId} renderShow={show => renderShow(show, 'h4')} />)}
            </div>
          )}
        </section>
      )}
    </>
  )
}

export function SeriesDetail({ seriesId }: { seriesId: string }) {
  const mounted = useIsClient()
  const wide = useMediaQuery('(min-width: 760px)')
  const roomBeside = useMediaQuery('(min-width: 1000px)')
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
      const body = await response.json() as { series: SeriesRef; shows: LoadedShow[]; branding?: { accent: string | null } | null; viewerId?: string }
      if (!signal?.aborted) setState({ phase: 'ready', series: body.series, shows: body.shows, accent: body.branding?.accent ?? null, viewerId: body.viewerId ?? null })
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
  const focusAfter = useFocusAfterShowRemoval()
  const [removeBusy, setRemoveBusy] = useState(false)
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
    if (!removing || removeBusy) return
    setRemoveError('')
    setRemoveBusy(true)
    try {
      const response = await fetch(`/api/series/${seriesId}/shows/${removing.id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not remove the show')
      showToast({ title: 'Removed from group', description: `“${removing.title}” is no longer in this group.`, type: 'success', duration: 4000 })
      focusAfter.removed(removing.id)
      setRemoving(null)
      reload()
    } catch (error) {
      setRemoveError(failureText(error, 'Could not remove the show'))
    } finally {
      setRemoveBusy(false)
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
      setDeleteError(failureText(error, 'Could not delete the group'))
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
    const { series, shows, accent, viewerId } = state
    const orderedShows = [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
    const past = orderedShows.filter(show => hasShowStarted(show.date_time))
    const upcoming = orderedShows.filter(show => !hasShowStarted(show.date_time))
    const TypeIcon = TYPE_ICON[series.type ?? 'other'] ?? Layers
    const typeLabel = seriesTypeLabel(series.type)
    const unit = series.type === 'tour' ? 'stop' : 'show'
    const festival = series.type === 'festival'
    const years = festival ? festivalYears(orderedShows) : []
    const held = currentFestivalYear(years)
    const door = festival ? festivalDoor(orderedShows) : null
    // A festival's header and table are about the year the page is on; every other group's are about all of it.
    const about = held?.shows ?? orderedShows
    const summary = summarizeSeries(about)
    const count = seriesCountLabel(series.type, about)
    const metaSpan = about.length === 0 ? 'No shows yet' : [
      !festival && past.length > 0 && upcoming.length > 0 ? `${count}, ${upcoming.length} ahead` : count,
      summary.span, summary.places,
    ].filter(Boolean).join(' · ')
    const sentence = groupSentence(series.type, orderedShows)
    const currentYear = showDay(new Date()).slice(0, 4)
    const dates = whosGoingDates(series.type, about)
    const going = dates.length > 0 && <WhosGoing dates={dates} festival={festival} viewerId={viewerId} />
    // Without room beside the name, the next show comes before the table and the rest after it.
    const nextAlone = going && !roomBeside && !festival

    const card = (show: LoadedShow, compact: boolean, headingLevel: 'h3' | 'h4', history = false) => (
      <ShowCard
        key={show.id}
        show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)} compact={compact} headingLevel={headingLevel} hideSeries
        attendanceSummary={history && show.rsvps.going.length > NAMES_IN_HISTORY}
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
            <>
            {sentence && <p className="group-say">{sentence}</p>}
            <EntityActions
              label="Group actions"
              primary={(
                // FT-0372: a group mostly gathers shows that already exist, so that comes first; creating one stays beside it.
                <>
                  <ActionButton type="button" variant="default" className="group-action" data-order="1" title="Add shows" onClick={() => setAddingExisting(true)}>
                    <ListPlus aria-hidden="true" /><span>Add shows</span>
                  </ActionButton>
                  <ActionButton type="button" className="group-action" data-order="2" title="New show" aria-label="New show"
                    onClick={() => { setAddDateKey(k => k + 1); setAddDate({ key: addDateKey, startFrom: orderedShows.at(-1) ?? null }) }}>
                    <Plus aria-hidden="true" /><span>New show</span>
                  </ActionButton>
                  <ActionButton type="button" className="group-action" data-order="3" title="Share group" aria-label="Share group"
                    onClick={() => void share({ title: series.name, path: seriesPath(series) })}>
                    <Share2 aria-hidden="true" /><span>Share</span>
                  </ActionButton>
                </>
              )}
              menu={[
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
            </>
          )}
          aside={roomBeside && going}
        />

        {door && (
          // Festival Mode (FT-0174): the same doorway as Concert Day, offered until the last day is over.
          <CompanionEntry kind="festival" href={festivalCompanionPath(series)}
            open={door.open}
            note="The whole festival’s timetable, and your plan for every day." />
        )}

        {orderedShows.length === 0 ? (
          <FirstShows seriesId={series.id} onAdded={() => {
            showToast({ title: 'Added to group', type: 'success', duration: 4000 })
            // The list goes away with the first show: the page itself takes the focus.
            document.getElementById('main-content')?.focus({ preventScroll: true })
            reload()
          }} />
        ) : held ? (
          <>
            {!roomBeside && going}
            <FestivalYears years={years} current={held} viewerId={viewerId} currentYear={currentYear} lineupLast={!wide}
              renderShow={(show, headingLevel) => {
                const started = hasShowStarted(show.date_time)
                return card(show, started || (mounted && isCompact), headingLevel, started)
              }} />
            {/* Whole-festival expenses (FT-0097): the member's own, counted once, apart from each day's. */}
            <FestivalExpenses series={series} />
          </>
        ) : (
          <>
            {upcoming.length > 0 && (
              <section aria-labelledby="series-upcoming" className="detail-section">
                <div className="detail-section-head">
                  <h2 id="series-upcoming">{nextAlone ? `Next ${unit}` : series.type === 'tour' ? (upcoming.length === 1 ? 'Next stop' : 'Next stops') : 'Upcoming shows'}</h2>
                </div>
                <div className="show-list">{(nextAlone ? upcoming.slice(0, 1) : upcoming).map(show => card(show, mounted && isCompact, 'h3'))}</div>
              </section>
            )}
            {nextAlone && (
              <>
                {going}
                <section aria-labelledby="series-after" className="detail-section">
                  <div className="detail-section-head"><h2 id="series-after">After that</h2></div>
                  <div className="show-list">{upcoming.slice(1).map(show => card(show, mounted && isCompact, 'h3'))}</div>
                </section>
              </>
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
        <SeriesDialog open={editingSeries} onOpenChange={setEditingSeries} series={series} onSaved={() => { reload(); showToast({ title: 'Group saved', type: 'success', duration: 4000 }) }} />
        {choosingColor && (
          <FestivalColorDialog festivalId={series.id} name={series.name} accent={accent} poster={seriesArtwork(series, orderedShows)}
            onClose={() => setChoosingColor(false)} onSaved={() => { setChoosingColor(false); reload(); showToast({ title: 'Festival color saved', type: 'success', duration: 4000 }) }} />
        )}
        <SeriesAddShowsDialog open={addingExisting} onOpenChange={setAddingExisting}
          seriesId={series.id} seriesName={series.name}
          onAdded={(count) => { reload(); showToast({ title: count === 1 ? '1 show added' : `${count} shows added`, type: 'success', duration: 4000 }) }} />
        {addDate && (
          <AddShowModal key={addDate.key} open onOpenChange={(open) => { if (!open) setAddDate(null) }}
            startFrom={addDate.startFrom} seriesId={series.id} asksBeforeClosing
            onShowAdded={() => {
              showToast({ title: 'Show added', description: 'The new show was added to this group.', type: 'success', duration: 4000 })
              reload()
            }} />
        )}
        <ConfirmDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }}
          title="Remove from group?"
          description={removing ? `“${removing.title}” stays in Shows. It just stops being part of “${series.name}”. RSVPs, tickets and expenses are not affected.` : ''}
          confirmLabel="Remove" loadingLabel="Removing…" loading={removeBusy} tone="default" error={removeError} onConfirm={() => void removeFromSeries()}
          onCloseAutoFocus={focusAfter.onCloseAutoFocus} />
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
