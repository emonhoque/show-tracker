'use client'

// The dedicated series page (/series/[uuid], P5-14 to P5-17, DEC-130; refreshed in MAINT-13B and FT-0378): the shared header with
// the viewer's part in one sentence and the group's actions, who is going to which of the dates ahead, the shows upcoming first,
// and past shows by year with the names of who went. A festival opens on one year, in day order; its earlier years are closed below.

import { useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown, Layers, ListPlus, Palette, Pencil, Plus, Route, Share2, Tent, Trash2 } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { failureText } from '@/lib/failure-text'
import { addedText, leavingNotes } from '@/lib/group-membership'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRemembered } from '@/lib/page-memory'
import { EntityActions } from '@/components/detail/EntityActions'
import { FestivalExpenses } from '@/components/FestivalExpenses'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { CorrectionDialog, CorrectionWorkCard, reportItem } from '@/components/corrections/ReportCorrection'
import { useCorrectionWork } from '@/components/corrections/useCorrectionWork'
import { FestivalLogo } from '@/components/companion/FestivalArt'
import type { FestivalBranding } from '@/lib/companion/festival-info-items'
import { FirstShows } from '@/components/detail/FirstShows'
import { WhosGoing } from '@/components/detail/WhosGoing'
import { HistoryFilter, plural, ShowHistory, useMineFilter } from '@/components/detail/ShowHistory'
import { EntityLoading, I_WENT, NAMES_IN_HISTORY } from '@/components/EntityPage'
import { ActionButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useAvailable, useFeature } from '@/components/features/FeatureVisibility'
import { useToast } from '@/components/ui/toast'
import { AddShowDialog } from '@/components/ShowForms'
import { PageContent } from '@/components/PageContent'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { SeriesAddShowsDialog } from '@/components/SeriesAddShowsDialog'
import { SeriesDialog } from '@/components/SeriesDialog'
import { ShowCard } from '@/components/ShowCard'
import { ShowLineup } from '@/components/ShowLineup'
import { useShowManagement } from '@/components/ShowManagement'
import { dayText } from '@/lib/day-text'
import { hasShowStarted, tookPlace } from '@/lib/attendance'
import { serverNow } from '@/lib/server-clock'
import { goesAhead, isPending, isUpcomingListShow } from '@/lib/show-lifecycle'
import { offDates } from '@/lib/show-lifecycle-text'
import { CompanionEntry } from '@/components/companion/CompanionEntry'
import { FestivalColorDialog } from '@/components/companion/FestivalColorDialog'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { festivalCompanionPath, festivalDoor } from '@/lib/companion/navigation'
import { useIsClient, useMediaQuery } from '@/lib/hooks/browser-state'
import { useOpensDrawn } from '@/lib/page-answers'
import { usePageLoad } from '@/lib/hooks/use-page-load'
import { mayWith, profileAccess } from '@/lib/permissions'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { useFocusAfterShowRemoval } from '@/lib/hooks/use-focus-after-show-removal'
import { useShowDensity } from '@/lib/hooks/use-show-density'
import {
  currentFestivalYear, distinctArtistCount, festivalLineup, festivalYears, formatDateSpan, groupSentence, seriesArtwork, seriesCountLabel, seriesTypeLabel, summarizeSeries,
  whosGoingDates, whoWent,
} from '@/lib/series'
import { showDay, appDay } from '@/lib/show-calendar'
import { showUpdates } from '@/lib/show-client'
import { seriesPath, showPath } from '@/lib/show-share'
import { useShareLink } from '@/lib/hooks/use-share-link'
import type { FestivalLineupEntry, FestivalYear } from '@/lib/series'
import type { RSVPSummary, SeriesRef, Show, ShowArtist } from '@/lib/types'

type LoadedShow = Show & { rsvps: RSVPSummary }
interface GroupAnswer { series: SeriesRef; shows: LoadedShow[]; branding?: FestivalBranding | null; viewerId?: string }

const TYPE_ICON = { tour: Route, festival: Tent, other: Layers } as const

const dayThisYear = dayText({ weekday: 'long', month: 'short', day: 'numeric' })
const dayOfAnotherYear = dayText({ weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })
const formatFestivalDay = (dayIso: string, currentYear: string) => (dayIso.startsWith(currentYear) ? dayThisYear : dayOfAnotherYear)(dayIso)

const shortWeekday = dayText({ weekday: 'short' })
const shortFestivalDay = (day: string) => `${shortWeekday(day)} ${Number(day.slice(8))}`

/**
 * One year's whole lineup once, across all its days (FT-0167), beside the day-by-day shows that keep each day's own
 * lineup: above them, or below them on a phone, where it would push the days away. An act is one entry by canonical artist identity and says which days it plays; an act with no artist page
 * (DR-158) is listed on its own day and marked, never matched by name.
 */
function FestivalLineup({ shows: all }: { shows: LoadedShow[] }) {
  const shows = all.filter(goesAhead)
  const entries = festivalLineup(shows)
  const days = new Set(shows.map(show => showDay(show.date_time, show.venue_time_zone))).size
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
  const days = [...new Set(shows.map(show => showDay(show.date_time, show.venue_time_zone)))]
  const undecided = useIsClient() ? undefined : 'cards'
  return days.map(day => (
    <section key={day} aria-labelledby={`series-day-${day}`} className="detail-section">
      <div className="detail-section-head">
        <h2 id={`series-day-${day}`}>{formatFestivalDay(day, currentYear)}</h2>
      </div>
      <div className="show-list" data-undecided={undecided}>{shows.filter(show => showDay(show.date_time, show.venue_time_zone) === day).map(renderShow)}</div>
    </section>
  ))
}

const spanOf = (shows: readonly LoadedShow[]) => formatDateSpan(shows[0], shows[shows.length - 1])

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
  const undecided = useIsClient() ? undefined : 'cards'
  const past = years.flatMap(entry => entry.shows).filter(show => tookPlace(show))
  const mine = asked && past.length > 0
  const keep = (show: LoadedShow) => !mine || !tookPlace(show) || isUpcomingListShow(show) || I_WENT.matches(show)
  const later = years.filter(entry => entry.year > current.year).flatMap(entry => entry.shows)
  const earlier = years.filter(entry => entry.year < current.year).reverse()
    .map(entry => ({ ...entry, shows: entry.shows.filter(keep) })).filter(entry => entry.shows.length > 0)
  const startsAbove = current.shows.some(show => tookPlace(show))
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
          <div className="show-list" data-undecided={undecided}>{later.map(show => renderShow(show, 'h3'))}</div>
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
  const drawn = useOpensDrawn()
  const wide = useMediaQuery('(min-width: 760px)')
  const roomBeside = useMediaQuery('(min-width: 1000px)')
  const router = useRouter()
  const { showToast } = useToast()
  const spending = useFeature('spending')
  const share = useShareLink()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus()
  const access = profileAccess(profile), mayManage = mayWith(access, 'groups.manage'), mayRecycle = mayWith(access, 'shows.recycle')
  const [isCompact] = useShowDensity()
  const { state, reload, retry, setData } = usePageLoad<GroupAnswer>(`/api/series/${seriesId}`, { subject: 'group' })
  const [editingSeries, setEditingSeries] = useState(false)
  const [addingExisting, setAddingExisting] = useState(false)
  const [choosingColor, setChoosingColor] = useState(false)
  const [reporting, setReporting] = useState(false)
  const corrections = useAvailable('corrections'), festivalMode = useAvailable('festival_mode')
  // Opened from a correction, by whoever answers it: a color starts with the one proposed, everything else is told in words.
  const work = useCorrectionWork(mayManage)
  const asksColor = work.correction?.topic === 'color'
  const [colorOpened, setColorOpened] = useState(false)
  if (!colorOpened && asksColor && work.state === 'open') { setColorOpened(true); setChoosingColor(true) }
  const [addDate, setAddDate] = useState<{ key: number; startFrom: Show | null } | null>(null)
  const [addDateKey, setAddDateKey] = useState(1)
  const [removing, setRemoving] = useState<Show | null>(null)
  const [removeError, setRemoveError] = useState('')
  const [deletingSeries, setDeletingSeries] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const memory = useReturnMemory(`series:${seriesId}`)
  useReturnedScroll(memory, state.phase === 'ready')

  const focusAfter = useFocusAfterShowRemoval()
  const [removeBusy, setRemoveBusy] = useState(false)
  // A festival's own color (FT-0174) runs through its page; every other group keeps the plain page.
  const brand = state.phase === 'ready' ? state.data.branding?.accent ?? null : null
  const brandAccent = useCompanionAccent(null, null, brand)
  const management = useShowManagement({ onChanged: reload, mayRecycle, mayGroup: mayManage })

  const patchShow = (showId: string, change: (show: LoadedShow) => LoadedShow) =>
    setData(group => ({ ...group, shows: group.shows.map(show => show.id === showId ? change(show) : show) }))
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
  if (!drawn || state.phase === 'loading') {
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
        <ErrorState title="Could not load this group" onRetry={retry} />
      </>
    )
  } else {
    const { series, shows } = state.data
    const accent = state.data.branding?.accent ?? null
    const viewerId = state.data.viewerId ?? null
    const orderedShows = [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
    const now = new Date(serverNow())
    const upcoming = orderedShows.filter(show => isUpcomingListShow(show, now))
    // A postponed date has no day of its own until it gets one; a cancelled day of a festival stays on its day, marked.
    const festival = series.type === 'festival'
    const pending = orderedShows.filter(show => isPending(show) && (!festival || show.lifecycle_status === 'postponed'))
    const past = orderedShows.filter(show => !isUpcomingListShow(show, now) && !isPending(show, now))
    const dated = festival ? orderedShows.filter(show => !pending.includes(show)) : orderedShows
    const TypeIcon = TYPE_ICON[series.type ?? 'other'] ?? Layers
    const typeLabel = seriesTypeLabel(series.type)
    const unit = series.type === 'tour' ? 'stop' : 'show'
    const years = festival ? festivalYears(dated) : []
    const held = currentFestivalYear(years)
    const newShow = () => { setAddDateKey(k => k + 1); setAddDate({ key: addDateKey, startFrom: orderedShows.at(-1) ?? null }) }
    const door = festival ? festivalDoor(orderedShows) : null
    // A festival's header and table are about the year the page is on; every other group's are about all of it.
    const about = held?.shows ?? orderedShows
    const summary = summarizeSeries(about, now)
    const count = seriesCountLabel(series.type, about)
    const metaSpan = about.length === 0 ? 'No shows yet' : [
      !festival && past.length > 0 && upcoming.length > 0 ? `${count}, ${upcoming.length} ahead` : count,
      offDates(festival ? orderedShows.filter(show => about.includes(show) || pending.includes(show)) : about), summary.span, summary.places,
    ].filter(Boolean).join(' · ')
    const sentence = groupSentence(series.type, orderedShows)
    const currentYear = appDay(new Date()).slice(0, 4)
    const dates = whosGoingDates(series.type, about)
    const going = dates.length > 0 && <WhosGoing dates={dates} festival={festival} viewerId={viewerId} />
    // Without room beside the name, the next show comes before the table and the rest after it.
    const nextAlone = going && !roomBeside && !festival

    const card = (show: LoadedShow, compact: boolean, headingLevel: 'h3' | 'h4', history = false) => (
      <ShowCard
        key={show.id}
        show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)} compact={compact} headingLevel={headingLevel} hideSeries
        attendanceSummary={history && show.rsvps.going.length > NAMES_IN_HISTORY}
        isAdmin={profile?.is_admin ?? false} mayRecycle={mayRecycle}
        detailHref={showPath(show)}
        onEdit={management.editShow}
        onDelete={() => management.requestDelete(show)}
        onChangeStatus={management.changeStatus}
        onAddMerch={tookPlace(show) ? management.addMerch : undefined}
        onRemoveFromSeries={mayManage ? () => { setRemoveError(''); setRemoving(show) } : undefined}
        onRSVPUpdate={(status) => updates.updateRsvp(show.id, status)}
        onTicketUpdate={(myTicket) => updates.updateTicket(show.id, myTicket)}
        onGuestsUpdate={(guests) => updates.updateGuests(show.id, guests)}
        onDuplicate={(duplicate) => {
          showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
          router.push(showPath(duplicate))
        }}
      />
    )

    // Drawn Detailed by the server, out of sight where this device chose Compact (lib/device-choices.ts).
    const planned = (show: LoadedShow, headingLevel: 'h3' | 'h4') => card(show, mounted && isCompact, headingLevel)
    const undecided = mounted ? undefined : 'cards'
    const pendingShows = pending.length > 0 && (
      <section aria-labelledby="series-pending" className="detail-section">
        <div className="detail-section-head"><h2 id="series-pending">{festival ? 'Waiting for a new date' : 'Postponed and cancelled'}</h2></div>
        <div className="show-list" data-undecided={undecided}>{pending.map(show => planned(show, 'h3'))}</div>
      </section>
    )

    content = (
      <>
        {work.state && (
          <CorrectionWorkCard work={work} automatic={asksColor && Boolean(work.correction?.proposed)}>
            {asksColor && <ActionButton type="button" onClick={() => setChoosingColor(true)}><Palette aria-hidden="true" />Festival color</ActionButton>}
          </CorrectionWorkCard>
        )}
        <EntityHeader
          variant="tour"
          art={<EntityArt src={seriesArtwork(series, orderedShows)} name={series.name} shape="poster" />}
          title={series.name}
          brand={accent}
          meta={(
            <>
              {festival && <FestivalLogo url={state.data.branding?.logo_url} size={28} />}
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
                // FT-0372: a group mostly gathers shows that already exist, so that comes first; creating one stays beside it. Which
                // group an existing show is in is for whoever manages groups; a member adds new ones.
                <>
                  {mayManage && (
                    <ActionButton type="button" variant="default" className="group-action" data-order="1" title="Add shows" onClick={() => setAddingExisting(true)}>
                      <ListPlus aria-hidden="true" /><span>Add shows</span>
                    </ActionButton>
                  )}
                  <ActionButton type="button" variant={mayManage ? undefined : 'default'} className="group-action" data-order="2" title="New show" aria-label="New show"
                    onClick={newShow}>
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
                mayManage && series.type === 'festival' && { label: 'Festival color', icon: <Palette aria-hidden="true" />, onSelect: () => setChoosingColor(true) },
                ...(corrections ? [reportItem(() => setReporting(true))] : []),
                mayWith(access, 'groups.delete') && {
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

        {door && festivalMode && (
          // Festival Mode (FT-0174): the same doorway as Concert Day, offered until the last day is over.
          <CompanionEntry kind="festival" href={festivalCompanionPath(series)}
            open={door.open}
            note="The whole festival’s timetable, and your plan for every day." />
        )}

        {orderedShows.length === 0 ? (
          !mayManage ? (
            <EmptyState icon={Layers} title="No shows yet" description="Add a new show here. An administrator can add shows that already exist."
              actionLabel="New show" onAction={newShow} />
          ) : <FirstShows seriesId={series.id} onAdded={() => {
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
                return started ? card(show, true, headingLevel, true) : planned(show, headingLevel)
              }} />
            {pendingShows}
            {/* Whole-festival expenses (FT-0097): the member's own, counted once, apart from each day's. */}
            {spending && <FestivalExpenses series={series} />}
          </>
        ) : (
          <>
            {upcoming.length > 0 && (
              <section aria-labelledby="series-upcoming" className="detail-section">
                <div className="detail-section-head">
                  <h2 id="series-upcoming">{nextAlone ? `Next ${unit}` : series.type === 'tour' ? (upcoming.length === 1 ? 'Next stop' : 'Next stops') : 'Upcoming shows'}</h2>
                </div>
                <div className="show-list" data-undecided={undecided}>{(nextAlone ? upcoming.slice(0, 1) : upcoming).map(show => planned(show, 'h3'))}</div>
              </section>
            )}
            {nextAlone && (
              <>
                {going}
                <section aria-labelledby="series-after" className="detail-section">
                  <div className="detail-section-head"><h2 id="series-after">After that</h2></div>
                  <div className="show-list" data-undecided={undecided}>{upcoming.slice(1).map(show => planned(show, 'h3'))}</div>
                </section>
              </>
            )}
            {pendingShows}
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
          <FestivalColorDialog festivalId={series.id} name={series.name} accent={accent} proposed={asksColor && work.state === 'open' ? work.correction?.proposed?.value : null} poster={seriesArtwork(series, orderedShows)}
            onClose={() => setChoosingColor(false)} onSaved={() => { setChoosingColor(false); reload(); showToast({ title: 'Festival color saved', type: 'success', duration: 4000 }); void work.saved() }} />
        )}
        {mayManage && <SeriesAddShowsDialog open={addingExisting} onOpenChange={setAddingExisting}
          seriesId={series.id} seriesName={series.name} onCreateShow={() => { setAddingExisting(false); newShow() }}
          onAdded={(count) => { reload(); showToast({ title: addedText(count), type: 'success', duration: 4000 }) }} />}
        {addDate && (
          <AddShowDialog key={addDate.key} open onOpenChange={(open) => { if (!open) setAddDate(null) }}
            startFrom={addDate.startFrom} seriesId={series.id} asksBeforeClosing
            onShowAdded={() => {
              showToast({ title: 'Show added', description: 'The new show was added to this group.', type: 'success', duration: 4000 })
              reload()
            }} />
        )}
        <ConfirmDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }}
          title="Remove from group?"
          description={removing ? `“${removing.title}” stays in Shows. It just stops being part of “${series.name}”. Attendance, tickets, expenses, reviews and Journal cards are not affected. Earned badges stay, with their dates.${leavingNotes({ id: series.id, name: series.name, type: series.type ?? null }, orderedShows, [removing]).map((note) => ` ${note}`).join('')}` : ''}
          confirmLabel="Remove" loadingLabel="Removing…" loading={removeBusy} tone="default" error={removeError} onConfirm={() => void removeFromSeries()}
          onCloseAutoFocus={focusAfter.onCloseAutoFocus} />
        {reporting && <CorrectionDialog kind="group" id={series.id} name={series.name} onClose={() => setReporting(false)} />}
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
      <PageContent memory={memory} className="show-detail detail-flow">{content}</PageContent>
      {dialogs}
      {management.dialogs}
      <PWAFeatures onRefresh={reload} />
    </main>
  )
}
