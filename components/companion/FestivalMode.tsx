'use client'

import { festivalTicketLine } from '@/lib/companion/festival-ticket-line'
import { useEffect, useState, type ComponentProps } from 'react'
import Link from '@/components/PressLink'
import { useRouter } from 'next/navigation'
import { CalendarClock, CalendarX, ChevronRight, FileUp, Image as ImageIcon, Palette, Pencil, Plus } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowAttendance } from '@/components/ShowAttendance'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Disclosure } from '@/components/ui/disclosure'
import { useArriveOnChange } from '@/components/useArriveOnChange'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { ArrivalCall, ArrivalToggle } from '@/components/companion/ArrivalControl'
import { GettingThere } from '@/components/companion/GettingThere'
import { LiveBoard } from '@/components/companion/LiveBoard'
import { useArrival } from '@/components/companion/useArrival'
import { CopySchedule } from '@/components/companion/CopySchedule'
import { formatPlanText, formatScheduleText } from '@/lib/companion/copy'
import { CompanionBoard, CompanionHero, CompanionLoading } from '@/components/companion/CompanionHero'
import { DayOfDetailsDialog } from '@/components/companion/DayOfDetailsDialog'
import { ReadinessChecklist } from '@/components/companion/ReadinessChecklist'
import { AlsoOn } from '@/components/companion/AlsoOn'
import { ScheduleEditorDialog } from '@/components/companion/ScheduleEditorDialog'
import { FestivalSchedule } from '@/components/companion/FestivalSchedule'
import { FestivalBanner, FestivalLogo } from '@/components/companion/FestivalArt'
import { FestivalLookDialog } from '@/components/companion/FestivalLookDialog'
import { FestivalColorDialog } from '@/components/companion/FestivalColorDialog'
import { FestivalAnnouncements, FestivalGuide, FestivalInfoDialog, FestivalSavedNote, hasFestivalGuide } from '@/components/companion/FestivalInfo'
import { TimetableImportDialog } from '@/components/companion/TimetableImportDialog'
import { TicketStrip } from '@/components/companion/TicketStrip'
import { useCompanionAccent, useStageColors } from '@/components/companion/useCompanionAccent'
import { stageVariables } from '@/lib/companion/stage-colors'
import { useNow } from '@/components/companion/useCompanionNav'
import { ShowStatusNotice } from '@/components/ShowStatus'
import { tookPlace } from '@/lib/attendance'
import { companionPhase, goesAhead, isWindowOpen } from '@/lib/show-lifecycle'
import { offDates, STATUS_LABELS } from '@/lib/show-lifecycle-text'
import { liveStateOf, performancesOf } from '@/lib/companion/live'
import { editedText } from '@/lib/companion/edited'
import { festivalStaleness } from '@/lib/companion/festival-info-items'
import type { FestivalCompanion, FestivalDay } from '@/lib/companion/read.server'
import { clockWithZone, detailLines, stagesOf, type LineupEntry, type ScheduleItem } from '@/lib/companion/schedule'
import { dayWord } from '@/lib/companion/status'
import { failureText } from '@/lib/failure-text'
import { ReturningPage } from '@/components/ReturningPage'
import { useOpensDrawn } from '@/lib/page-answers'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { mayWith, profileAccess } from '@/lib/permissions'
import { usePageLoad } from '@/lib/hooks/use-page-load'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useOfflineMode } from '@/lib/offline/mode'
import { rememberOnlineFestival } from '@/lib/offline/write-through'
import { PageMemoryContext, useRememberedIn } from '@/lib/page-memory'
import { seriesPath } from '@/lib/show-share'
import { showPlace } from '@/lib/place-label'
import { showDay, zoneOfShow } from '@/lib/show-calendar'
import { showUpdates } from '@/lib/show-client'
import { formatInTimeZone } from 'date-fns-tz'


/** The day to open on: the one whose companion is open, else the next one that takes place, else the last. */
export function defaultDay(days: readonly Pick<FestivalDay, 'show' | 'window'>[], now: Date): number {
  const open = days.findIndex((day) => goesAhead(day.show) && isWindowOpen(day.window, now))
  if (open >= 0) return open
  const next = days.findIndex(({ show }) => goesAhead(show) && showDay(show.date_time, show.venue_time_zone) >= showDay(now, show.venue_time_zone))
  return next >= 0 ? next : Math.max(days.length - 1, 0)
}

type DayShow = Pick<FestivalDay['show'], 'date_time' | 'venue_time_zone'>
const dayIn = (show: DayShow, pattern: string) => formatInTimeZone(show.date_time, zoneOfShow(show.venue_time_zone), pattern)
const dayLabel = (show: DayShow) => dayIn(show, 'EEE d')

/*
 * Festival Mode (FT-0174, within the scope DEC-624 authorizes): one festival group, every day a show (MAINT-10), each with its
 * own published timetable by stage. Members plan the sets they want to see; plans are visible to members, may overlap (a
 * warning, never a block) and are never attendance: the day's RSVP stays the only attendance, and sets are never shows.
 * The offline page (FT-0275) draws this mode from the device's saved copy, read-only, with the festival's reference information
 * and a line that says when the copy was saved (and that it may be out of date once the festival is on). Maps, transport,
 * facilities, policies and announcements (components/companion/FestivalInfo.tsx) and the festival's accent colour are
 * administrator-written (D-06); stage-change reminders are a notification producer; administrators import a published timetable
 * into its days (TimetableImportDialog.tsx).
 */
export function FestivalMode(props: ComponentProps<typeof FestivalPage>) {
  return <ReturningPage pageKey={`festival:${props.seriesId}`}><FestivalPage {...props} /></ReturningPage>
}

function FestivalPage({ seriesId, saved, initialDay = null }: {
  seriesId: string
  /** The saved copy to show instead of reading the route (the offline page, FT-0275): read-only. */
  saved?: FestivalCompanion
  /** The day to open on (a festival day's own address opened offline). */
  initialDay?: string | null
}) {
  const drawn = useOpensDrawn()
  const router = useRouter()
  const now = useNow()
  const { showToast } = useToast()
  const offline = useOfflineMode()
  const readOnly = Boolean(saved || offline)
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus({ enabled: !readOnly })
  const { state, reload, retry, setData: patch } = usePageLoad<FestivalCompanion>(`/api/series/${seriesId}/festival`, { subject: 'the festival', saved })
  const memory = useReturnMemory(`festival:${seriesId}`)
  useReturnedScroll(memory, state.phase === 'ready')
  const [chosenDay, setChosenDay] = useRememberedIn<string | null>(memory, 'day', initialDay)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  // The day an editor was opened for, fixed while it is open.
  const [editing, setEditing] = useState<{ kind: 'schedule'; day: FestivalDay; lineup: LineupEntry[] } | { kind: 'details'; day: FestivalDay } | { kind: 'import'; day: string } | { kind: 'info' } | { kind: 'color' } | { kind: 'look' } | null>(null)
  const [openingEditor, setOpeningEditor] = useState(false)
  // What the live board follows: every stage, one stage or the member's own plan (V2.1.3). Chosen per visit; Back is the same visit.
  const [scope, setScope] = useRememberedIn(memory, 'scope', 'all')
  const access = profileAccess(profile), mayManageShows = mayWith(access, 'shows.manage'), mayManageGroup = mayWith(access, 'groups.manage')

  // What this page has just read or changed online also refreshes the device's offline copy of this festival (FT-0275).
  const fresh = !saved && state.phase === 'ready' ? state.data : null
  useEffect(() => {
    if (fresh) rememberOnlineFestival(fresh)
  }, [fresh])

  const data = state.phase === 'ready' ? state.data : null
  const chosenIndex = data && chosenDay ? data.days.findIndex((day) => day.show.id === chosenDay) : -1
  const dayIndex = !data ? 0 : chosenIndex >= 0 ? chosenIndex : defaultDay(data.days, now)
  const currentDay = data?.days[dayIndex]
  // Picking another day eases the day's area in (opacity only; nothing is remounted).
  // A long festival's days scroll sideways: the chosen one is brought into the row (the row alone moves, never the page).
  const shownDay = currentDay?.show.id
  useEffect(() => {
    const chosen = document.querySelector<HTMLElement>('.companion-days label:has(:checked)')
    const row = chosen?.parentElement
    if (!chosen || !row || row.scrollWidth <= row.clientWidth) return
    row.scrollLeft += chosen.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - chosen.offsetWidth) / 2
  }, [shownDay])
  const dayArea = useArriveOnChange<HTMLDivElement>(currentDay?.show.id ?? null)
  // The festival's own color, when an administrator chose one, replaces the poster's and colors more of the page (data-branded).
  const accent = useCompanionAccent(currentDay?.show.poster_url ?? data?.festival.artwork_url, currentDay?.show.id ?? null, data?.branding?.accent ?? null)
  // Each stage's own colour, when an administrator chose one, fitted to the member's theme like the accent (FT-0174 extension).
  const stageColors = useStageColors(data?.branding?.stage_colors)

  const patchDay = (showId: string, change: (day: FestivalDay) => FestivalDay) =>
    patch((current) => ({ ...current, days: current.days.map((day) => (day.show.id === showId ? change(day) : day)) }))
  const updates = showUpdates<FestivalDay['show']>({
    patchShow: (id, change) => patchDay(id, (day) => ({ ...day, show: change(day.show) })),
    storeAttendance: (id, rsvps) => patchDay(id, (day) => ({ ...day, show: { ...day.show, rsvps } })),
  })

  const togglePlan = async (item: ScheduleItem, planned: boolean) => {
    if (!data || readOnly) return
    const viewer = data.viewerId
    const apply = (on: boolean) => patch((current) => ({
      ...current,
      myPicks: on ? [...new Set([...current.myPicks, item.id])] : current.myPicks.filter((id) => id !== item.id),
      planners: {
        ...current.planners,
        [item.id]: on
          ? [...(current.planners[item.id] ?? []).filter((member) => member.userId !== viewer), { userId: viewer, displayName: 'You', avatarUrl: null }]
          : (current.planners[item.id] ?? []).filter((member) => member.userId !== viewer),
      },
    }))
    setBusy((current) => new Set(current).add(item.id))
    apply(planned)
    try {
      const response = await fetch('/api/companion/picks', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item_id: item.id, planned }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save your plan.')
    } catch (caught) {
      apply(!planned)
      showToast({ title: 'Plan not saved', description: failureText(caught, 'Could not save your plan.'), type: 'error', duration: 4000 })
    } finally {
      setBusy((current) => { const next = new Set(current); next.delete(item.id); return next })
    }
  }

  // The editor offers the day's lineup, read when it opens; it opens only once the lineup is there.
  const openScheduleEditor = async (day: FestivalDay) => {
    setOpeningEditor(true)
    try {
      const response = await fetch(`/api/shows/${day.show.id}/companion`, { headers: { 'Cache-Control': 'no-cache' } })
      if (!response.ok) throw new Error('lineup')
      const body = await response.json() as { lineup?: LineupEntry[] }
      setEditing({ kind: 'schedule', day, lineup: body.lineup ?? [] })
    } catch {
      showToast({ title: 'Could not open the editor', description: 'The lineup did not load. Try again.', type: 'error', duration: 4000 })
    } finally {
      setOpeningEditor(false)
    }
  }

  // Live Mode and the shared arrival belong to one festival day, so each day's check-in is independent (FT-0320, MIG-087).
  const arrival = useArrival({
    showId: currentDay?.show.id ?? '', viewerId: data?.viewerId ?? '', arrivals: currentDay?.arrivals ?? [], closesAt: currentDay?.window.closesAt ?? '',
    now, offline: readOnly,
    onArrivals: (arrived) => {
      if (!currentDay) return
      patchDay(currentDay.show.id, (day) => {
        const others = (day.arrivals ?? []).filter((id) => id !== data?.viewerId)
        return { ...day, arrivals: arrived && data ? [...others, data.viewerId] : others }
      })
    },
  })

  if (profileFailed) return <ProfileLoadError page="Festival mode" onRetry={retryProfile} />

  let content: React.ReactNode
  if (!drawn || state.phase === 'loading') {
    content = (
      <CompanionLoading label="Loading the festival" days />
    )
  } else if (state.phase === 'missing') {
    content = (
      <>
        <h1 className="sr-only">Festival not found</h1>
        <EmptyState icon={CalendarX} title="This festival doesn’t exist" description="It may have been deleted, the link is wrong, or the group is not a festival."
          actionLabel="Back to shows" onAction={() => router.push('/shows')} />
      </>
    )
  } else if (state.phase === 'error' || !data) {
    content = (
      <>
        <h1 className="sr-only">Error loading the festival</h1>
        <ErrorState title="Could not load this festival" onRetry={retry} />
      </>
    )
  } else if (data.days.length === 0) {
    content = (
      <>
        <h1 className="companion-title">{data.festival.name}</h1>
        <EmptyState icon={CalendarClock} title="No festival days yet" description="Festival days appear here once they are added to the group."
          actionLabel="Open the group" onAction={() => router.push(seriesPath(data.festival))} />
      </>
    )
  } else {
    const day = data.days[dayIndex]
    const { show } = day
    const mine = new Set(data.myPicks)
    const plannedToday = day.schedule.filter((item) => item.kind === 'set' && mine.has(item.id))
    // A postponed or cancelled day has no gates and no "now"; the other days are as they were (FT-0293).
    const off = !goesAhead(show)
    const isPast = tookPlace(show, now)
    const windowOpen = !off && isWindowOpen(day.window, now)
    const ended = off || companionPhase(show.date_time, day.window, now) === 'ended'
    // The whole festival is over: nothing is left to get ready for, as on Concert Day.
    const held = data.days.filter((festivalDay) => goesAhead(festivalDay.show))
    const lastHeld = held[held.length - 1]
    const over = !lastHeld || companionPhase(lastHeld.show.date_time, lastHeld.window, now) === 'ended'
    const zone = show.venue_time_zone
    const spanned = held.length > 0 ? held : data.days
    const first = spanned[0].show
    const last = spanned[spanned.length - 1].show
    const span = dayIn(first, 'yyyy-MM-dd') === dayIn(last, 'yyyy-MM-dd')
      ? dayIn(first, 'EEE, MMM d')
      : `${dayIn(first, 'EEE, MMM d')} – ${dayIn(last, 'EEE, MMM d')}`
    const lines = detailLines(day.details)
    const doors = day.schedule.find((item) => item.kind === 'doors')
    const going = show.myStatus === 'going'
    const live = going && windowOpen && arrival.live
    const today = dayWord(show.date_time, now, isPast && windowOpen, zone)
    const arrivedIds = new Set(day.arrivals ?? [])
    const manages = mayManageGroup && !readOnly
    const editTimes = readOnly ? null : (
      <Button type="button" variant="outline" size="sm" loading={openingEditor} onClick={() => void openScheduleEditor(day)}>
        {day.schedule.length ? <Pencil aria-hidden="true" /> : <Plus aria-hidden="true" />}{day.schedule.length ? 'Edit times' : 'Add times'}
      </Button>
    )
    const noTimes = (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{ended ? 'No set times were added for this day.' : `No set times for this day yet. Gates open around ${clockWithZone(show.date_time, zone)}.`}{readOnly ? '' : ' If you know the set times, add them for everyone.'}</span>
      </p>
    )

    // The live board follows what the member chose. A stage or a plan that has finished never ends the day: while any set of the
    // day is still to come or on, the board keeps showing the day (and says what it set aside), never the farewell.
    const stages = stagesOf(day.schedule)
    const scopeId = scope === 'mine' && plannedToday.length === 0 ? 'all' : scope.startsWith('stage:') && !stages.includes(scope.slice(6)) ? 'all' : scope
    const only = scopeId === 'mine' ? new Set(plannedToday.map((item) => item.id))
      : scopeId.startsWith('stage:') ? new Set(day.schedule.filter((item) => item.stage === scopeId.slice(6)).map((item) => item.id)) : undefined
    const whole = liveStateOf(day.schedule, show.show_artists, now)
    const scoped = only ? liveStateOf(day.schedule, show.show_artists, now, only) : whole
    const setAside = scoped.kind === 'finished' && whole.kind !== 'finished'
    const board = setAside ? whole : scoped
    const clash = scopeId === 'mine' && scoped.kind === 'live' && scoped.current.length > 1
    const scopeControl = (stages.length > 1 || plannedToday.length > 0) ? (
      <ChipGroup label="Follow" scroll>
        <FilterChip selected={scopeId === 'all'} onClick={() => setScope('all')}>All stages</FilterChip>
        {stages.map((stage) => <FilterChip key={stage} selected={scopeId === `stage:${stage}`} onClick={() => setScope(`stage:${stage}`)}
          style={stageVariables(stageColors, stage) as React.CSSProperties | undefined} data-stage-colour={stageColors.has(stage) ? '' : undefined}>
          {stageColors.has(stage) && <span className="companion-stage-dot" aria-hidden="true" />}{stage}</FilterChip>)}
        {plannedToday.length > 0 && <FilterChip selected={scopeId === 'mine'} count={plannedToday.length} onClick={() => setScope('mine')}>My plan</FilterChip>}
      </ChipGroup>
    ) : null
    const notice = (setAside || clash) ? (
      <p className="companion-live-notice" role="status">
        {clash ? 'Two sets in your plan are on at once.' : 'Nothing left in your selection. The day is still going.'}
      </p>
    ) : null
    const performanceCount = performancesOf(day.schedule).length

    const people = (
      <section className="show-detail-section companion-area-people" aria-labelledby="festival-going-title">
        <h2 id="festival-going-title" className="mb-3 text-base font-bold">{isPast ? 'Who went' : 'Who’s going'} · {dayLabel(show)}</h2>
        <ShowAttendance rsvps={show.rsvps} isPast={isPast} variant="detailed" arrivedIds={arrivedIds} />
      </section>
    )
    const schedule = (
      <section className="show-detail-section companion-area-schedule" aria-labelledby="festival-schedule-title">
        <div className="show-detail-section-head">
          <h2 id="festival-schedule-title" className="text-base font-bold">Schedule · {dayLabel(show)}{doors ? ` · Gates ${clockWithZone(doors.starts_at, zone)}` : ''}</h2>
          <div className="flex flex-wrap items-center gap-2">
            {day.schedule.length > 0 && (
              <CopySchedule choices={[
                { label: 'Copy times', what: 'Set times', text: formatScheduleText({ title: data.festival.name, start: show.date_time, zone, items: day.schedule }) },
                { label: 'My plan', what: 'Plan', text: formatPlanText({ festival: data.festival.name, days: data.days.map((festivalDay) => ({ start: festivalDay.show.date_time, zone: festivalDay.show.venue_time_zone, items: festivalDay.schedule })), picks: mine }) },
              ]} />
            )}
            {!live && editTimes}
            {!live && manages && <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ kind: 'import', day: show.id })}><FileUp aria-hidden="true" />Import times</Button>}
          </div>
        </div>
        {day.schedule.length > 0 ? (
          <>
            <FestivalSchedule key={show.id} items={day.schedule} now={now} live={windowOpen} showStart={show.date_time} zone={zone} lineup={show.show_artists} labelledBy="festival-schedule-title" stageColors={stageColors}
              planning={{ viewerId: data.viewerId, mine, planners: data.planners, busy, readOnly, onToggle: (item, planned) => void togglePlan(item, planned) }} />
            {day.scheduleEdit && <p className="companion-edited">{editedText(day.scheduleEdit, now)}</p>}
            {live && editTimes && <div className="mt-3">{editTimes}</div>}
          </>
        ) : noTimes}
        <span className="sr-only">{plannedToday.length} planned today</span>
      </section>
    )
    const whereBody = <GettingThere venue={day.venue} fallback={{ name: show.venue, city: showPlace(show) }} />
    const checklistBody = (
      <ReadinessChecklist target={{ show_id: data.days[0].show.id }} rows={data.checklist} headingId="festival-checklist-title" readOnly={readOnly}
        tickets={festivalTicketLine(data.days)}
        onChanged={(update) => patch((current) => ({ ...current, checklist: update(current.checklist) }))} />
    )
    const stale = offline ? festivalStaleness(offline.savedAt, isWindowOpen(data.window ?? day.window, now), now) : null
    const info = data.info ?? []
    const editInfo = manages ? (
      <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ kind: 'info' })}><Pencil aria-hidden="true" />Edit<span className="sr-only"> festival information</span></Button>
    ) : null
    // The age of a saved copy is said once, on the first of the two sections shown.
    const savedNote = offline && info.length > 0 ? <FestivalSavedNote savedAt={offline.savedAt} stale={stale === 'stale'} /> : null
    const news = <>{savedNote}<FestivalAnnouncements info={info} now={now} action={editInfo} /></>
    const showsGuide = hasFestivalGuide(info) || manages
    const detailsBody = (
      <>
        {lines.length > 0 && <ul className="companion-know">{lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>}
        {data.festival.description && <p className="companion-note">{data.festival.description}</p>}
        {lines.length === 0 && !data.festival.description && <p className="text-sm text-muted-foreground">{over ? 'Nothing was added for this festival.' : 'Nothing here yet. Check the festival’s bag, ID and re-entry rules before you go.'}</p>}
        {live && mayManageShows && !readOnly && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setEditing({ kind: 'details', day })}><Pencil aria-hidden="true" />Edit</Button>}
      </>
    )

    content = (
      <>
        <AlsoOn />
        <FestivalBanner url={data.branding?.banner_url} name={data.festival.name} />
        <CompanionHero
          poster={show.poster_url ?? data.festival.artwork_url} posterKind={show.poster_url ? 'show' : 'group'}
          title={data.festival.name} mark={data.branding?.logo_url ? <FestivalLogo url={data.branding.logo_url} size={live ? 32 : 44} /> : undefined} venue={`${show.venue}${show.city ? ` · ${showPlace(show)}` : ''}`}
          when={[span, `${spanned.length} ${spanned.length === 1 ? 'day' : 'days'}`, ...(held.length < data.days.length ? [offDates(data.days.map((festivalDay) => festivalDay.show))] : [])]}
          compact={live}
          arrive={going && windowOpen && !live ? <ArrivalCall onCheckIn={arrival.checkIn} busy={arrival.busy} /> : undefined}
          arrived={live ? <ArrivalToggle onUndo={arrival.undo} busy={arrival.busy} /> : undefined}
          links={readOnly ? null : (
            <>
              <Button asChild variant="outline" size="sm">
                <Link href={seriesPath(data.festival)}>Festival details<ChevronRight aria-hidden="true" /></Link>
              </Button>
              {manages && <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ kind: 'color' })}><Palette aria-hidden="true" />Color<span className="sr-only"> of this festival</span></Button>}
              {manages && <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ kind: 'look' })}><ImageIcon aria-hidden="true" />Branding<span className="sr-only"> of this festival</span></Button>}
            </>
          )}
          days={data.days.length > 1 ? (
            <SegmentedControl label="Festival day" className={`companion-days${data.days.length >= 5 ? ' companion-days-many' : data.days.length >= 3 ? ' companion-days-three' : ''}`} value={show.id}
              onValueChange={(id) => setChosenDay(id)}
              options={data.days.map(({ show: { id, lifecycle_status: status }, show: festivalShow }) => ({ value: id, label: status
                ? <span data-off={status}>{dayLabel(festivalShow)}<span className="sr-only">, {STATUS_LABELS[status].toLowerCase()}</span></span>
                : dayLabel(festivalShow) }))} />
          ) : null}
          board={off ? <div className="companion-board"><ShowStatusNotice show={show} /></div> : <CompanionBoard start={show.date_time} zone={zone} window={day.window} schedule={day.schedule} now={now} dayText={today} went={going} what="day" />}
          tickets={(
            <TicketStrip key={show.id} show={show} isPast={isPast} ended={ended} readOnly={readOnly}
              onRsvp={(status) => updates.updateRsvp(show.id, status)} onTicket={(ticket) => updates.updateTicket(show.id, ticket)}
              onGuests={(guests) => updates.updateGuests(show.id, guests)} />
          )} />

        {live ? (
          <div ref={dayArea} className="companion-live-stack" data-layout="festival">
            {arrival.note && <p className="companion-arrive-note" role="status">{arrival.note}</p>}
            <LiveBoard state={board} zone={zone} empty={<>{noTimes}{editTimes}</>} scope={performanceCount > 0 ? scopeControl : null} notice={notice} />
            {news}
            {schedule}
            {people}
            <div className="companion-secondary">
              {showsGuide && (
                <Disclosure as="h2" title="Festival information" className="companion-disclosure">
                  <FestivalGuide info={info} />
                  {editInfo && <div className="mt-3">{editInfo}</div>}
                </Disclosure>
              )}
              {!over && <Disclosure as="h2" title="Festival checklist" className="companion-disclosure">{checklistBody}</Disclosure>}
              <Disclosure as="h2" title="Know before you go" className="companion-disclosure">{detailsBody}</Disclosure>
              <Disclosure as="h2" title="Getting there" className="companion-disclosure">{whereBody}</Disclosure>
            </div>
          </div>
        ) : (
          <>
          {news}
          <div ref={dayArea} className="companion-layout" data-layout="festival">
            {schedule}
            {people}
            <section className="show-detail-section companion-area-where" aria-labelledby="festival-getting-there-title">
              <h2 id="festival-getting-there-title" className="mb-3 text-base font-bold">Getting there</h2>
              {whereBody}
            </section>
            {!over && (
              <section className="show-detail-section companion-area-checklist" aria-labelledby="festival-checklist-title">
                <h2 id="festival-checklist-title" className="mb-3 text-base font-bold">Festival checklist</h2>
                {checklistBody}
              </section>
            )}
            <section className="show-detail-section companion-area-details" aria-labelledby="festival-details-title">
              <div className="show-detail-section-head">
                <h2 id="festival-details-title" className="text-base font-bold">Know before you go</h2>
                {mayManageShows && !readOnly && <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ kind: 'details', day })}><Pencil aria-hidden="true" />Edit</Button>}
              </div>
              {detailsBody}
            </section>
            {showsGuide && (
              <section className="show-detail-section companion-area-info" aria-labelledby="festival-info-title">
                <div className="show-detail-section-head">
                  <h2 id="festival-info-title" className="text-base font-bold">Festival information</h2>
                  {editInfo}
                </div>
                <FestivalGuide info={info} />
              </section>
            )}
          </div>
          </>
        )}

        {manages && editing?.kind === 'info' && (
          <FestivalInfoDialog festivalId={data.festival.id} info={info} onClose={() => setEditing(null)} onChanged={reload} />
        )}
        {manages && editing?.kind === 'color' && (
          <FestivalColorDialog festivalId={data.festival.id} name={data.festival.name} accent={data.branding?.accent ?? null}
            poster={show.poster_url ?? data.festival.artwork_url} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />
        )}
        {manages && editing?.kind === 'look' && (
          <FestivalLookDialog festivalId={data.festival.id} name={data.festival.name} branding={data.branding ?? null} days={data.days}
            onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />
        )}
        {manages && editing?.kind === 'import' && (
          <TimetableImportDialog festival={data.festival.name} openDay={editing.day} onClose={() => setEditing(null)} onSaved={reload}
            days={data.days.map((festivalDay) => ({ showId: festivalDay.show.id, start: festivalDay.show.date_time, zone: festivalDay.show.venue_time_zone, lineup: festivalDay.show.show_artists ?? [], schedule: festivalDay.schedule }))} />
        )}
        {!readOnly && editing?.kind === 'schedule' && (
          <ScheduleEditorDialog open onOpenChange={(open) => { if (!open) setEditing(null) }}
            showId={editing.day.show.id} showTitle={editing.day.show.title} showStart={editing.day.show.date_time} zone={editing.day.show.venue_time_zone} lineup={editing.lineup} items={editing.day.schedule} festival
            otherDays={data.days.filter((day) => day.show.id !== editing.day.show.id).map((day) => ({ label: dayLabel(day.show), schedule: day.schedule }))} onSaved={reload} />
        )}
        {mayManageShows && !readOnly && editing?.kind === 'details' && (
          <DayOfDetailsDialog open onOpenChange={(open) => { if (!open) setEditing(null) }}
            showId={editing.day.show.id} showTitle={editing.day.show.title} details={editing.day.details} autoTab={editing.day.autoTab} tabLabel="Festival" onSaved={reload} />
        )}
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page" style={accent} data-branded={data?.branding?.accent ? '' : undefined}>
      <DetailBackLink href={data ? seriesPath(data.festival) : `/series/${seriesId}`} label="Group" />
      <PageMemoryContext value={memory}><div className="companion-body">{content}</div></PageMemoryContext>
      {!readOnly && <PWAFeatures onRefresh={reload} />}
    </main>
  )
}

export { festivalTicketLine }
