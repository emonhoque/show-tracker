'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/PressLink'
import { useRouter } from 'next/navigation'
import { CalendarClock, CalendarX, ChevronRight, Pencil, Plus, Tent } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowAttendance } from '@/components/ShowAttendance'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { ArrivalCall, ArrivalToggle } from '@/components/companion/ArrivalControl'
import { GettingThere } from '@/components/companion/GettingThere'
import { LiveBoard } from '@/components/companion/LiveBoard'
import { useArrival } from '@/components/companion/useArrival'
import { CopySchedule } from '@/components/companion/CopySchedule'
import { formatScheduleText } from '@/lib/companion/copy'
import { CompanionBoard, CompanionHero, CompanionLoading } from '@/components/companion/CompanionHero'
import { DayOfDetailsDialog } from '@/components/companion/DayOfDetailsDialog'
import { ReadinessChecklist } from '@/components/companion/ReadinessChecklist'
import { AlsoOn } from '@/components/companion/AlsoOn'
import { ScheduleEditorDialog } from '@/components/companion/ScheduleEditorDialog'
import { ScheduleRail } from '@/components/companion/ScheduleRail'
import { TicketStrip } from '@/components/companion/TicketStrip'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { useNow } from '@/components/companion/useCompanionNav'
import { ShowStatusNotice } from '@/components/ShowStatus'
import { tookPlace } from '@/lib/attendance'
import { editedText } from '@/lib/companion/edited'
import { festivalCompanionPath } from '@/lib/companion/navigation'
import type { ShowCompanion } from '@/lib/companion/read.server'
import { companionPhase, goesAhead, isWindowOpen } from '@/lib/show-lifecycle'
import { dateInstead } from '@/lib/show-lifecycle-text'
import { liveStateOf } from '@/lib/companion/live'
import { dayWord } from '@/lib/companion/status'
import { clockOf, clockWithZone, detailLines } from '@/lib/companion/schedule'
import { useOpensDrawn } from '@/lib/page-answers'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useOfflineMode } from '@/lib/offline/mode'
import { rememberOnlineShow } from '@/lib/offline/write-through'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { mayWith, profileAccess } from '@/lib/permissions'
import { usePageLoad } from '@/lib/hooks/use-page-load'
import { showUpdates } from '@/lib/show-client'
import { showPlace } from '@/lib/place-label'
import { showPath } from '@/lib/show-share'


/** Whether the member's ticket is settled, for the checklist's derived ticket line (null: nothing to say). */
export function ticketLine(status: string | null | undefined, ticket: { status: string | null } | undefined) {
  if (status !== 'going') return null
  return ticket?.status === 'secured'
    ? { done: true, label: 'Ticket secured' }
    : { done: false, label: ticket?.status === 'not_yet' ? 'Ticket not yet secured' : 'Ticket status not set' }
}

/*
 * Concert Day Mode (FT-0172): one screen with everything for the day of a show. It reads one route
 * (/api/shows/[id]/companion) and reuses the show card's own ticket, attendance and checklist pieces. The poster tints the
 * page with one accent (lib/companion/accent.ts); everything else is the application's own surface. Every part works
 * without the optional information: no timetable, no address and no day-of text each have their own honest line, and nothing
 * is invented. Any member can add or change the times (the owner cannot be at every show; the audit log records who did);
 * administrators edit the day-of information.
 */
export function ConcertDay({ showId, saved }: {
  showId: string
  /** The saved copy to show instead of reading the route (the offline page, FT-0275): read-only. */
  saved?: ShowCompanion
}) {
  const festivalMode = useAvailable('festival_mode')
  const drawn = useOpensDrawn()
  const router = useRouter()
  const now = useNow()
  const offline = useOfflineMode()
  const readOnly = Boolean(saved || offline)
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus({ enabled: !readOnly })
  const { state, reload, retry, setData: patch } = usePageLoad<ShowCompanion>(`/api/shows/${showId}/companion`, { subject: 'the companion', saved })
  const [editing, setEditing] = useState<'schedule' | 'details' | null>(null)
  useReturnedScroll(useReturnMemory(`concert-day:${showId}`), state.phase === 'ready')
  const mayManage = mayWith(profileAccess(profile), 'shows.manage')
  const loaded = state.phase === 'ready' ? state.data.show : null
  const accent = useCompanionAccent(loaded?.poster_url, loaded?.id ?? null)

  // What this page has just read or changed online also refreshes the device's offline copy of this show (FT-0275).
  const fresh = !saved && state.phase === 'ready' ? state.data : null
  useEffect(() => {
    if (fresh) rememberOnlineShow(fresh)
  }, [fresh])

  const updates = showUpdates<ShowCompanion['show']>({
    patchShow: (_id, change) => patch((data) => ({ ...data, show: change(data.show) })),
    storeAttendance: (_id, rsvps) => patch((data) => ({ ...data, show: { ...data.show, rsvps } })),
  })

  // Live Mode and the shared arrival (FT-0320). Hooks run before any early return; until the page is read they stand idle.
  const ready = state.phase === 'ready' ? state.data : null
  const arrival = useArrival({
    showId, viewerId: ready?.viewerId ?? '', arrivals: ready?.arrivals ?? [], closesAt: ready?.window.closesAt ?? '', now, offline: readOnly,
    onArrivals: (arrived) => patch((data) => {
      const others = (data.arrivals ?? []).filter((id) => id !== data.viewerId)
      return { ...data, arrivals: arrived ? [...others, data.viewerId] : others }
    }),
  })

  if (profileFailed) return <ProfileLoadError page="Concert Day" onRetry={retryProfile} />

  let content: React.ReactNode
  if (!drawn || state.phase === 'loading') {
    content = (
      <CompanionLoading label="Loading the day" />
    )
  } else if (state.phase === 'missing') {
    content = (
      <>
        <h1 className="sr-only">Show not found</h1>
        <EmptyState icon={CalendarX} title="This show doesn’t exist" description="It may have been deleted, or the link is wrong."
          actionLabel="Back to shows" onAction={() => router.push('/shows')} />
      </>
    )
  } else if (state.phase === 'error') {
    content = (
      <>
        <h1 className="sr-only">Error loading the day</h1>
        <ErrorState title="Could not load this show" onRetry={retry} />
      </>
    )
  } else {
    const { data } = state
    const { show } = data
    const doors = data.schedule.find((item) => item.kind === 'doors')
    // A postponed or cancelled show has no day: nothing opens, counts down or is on (FT-0293). What was saved for it stays readable.
    const off = !goesAhead(show)
    const isPast = tookPlace(show, now)
    const zone = show.venue_time_zone
    const windowOpen = !off && isWindowOpen(data.window, now)
    const ended = off || companionPhase(show.date_time, data.window, now) === 'ended'
    const lines = detailLines(data.details)
    const going = show.myStatus === 'going'
    // Live Mode is the member's own choice ("I'm Here"), never the clock's, and only for a show that is on now.
    const live = going && windowOpen && arrival.live
    const today = dayWord(show.date_time, now, isPast && windowOpen, zone)
    const arrivedIds = new Set(data.arrivals ?? [])
    const editTimes = readOnly ? null : (
      <Button type="button" variant="outline" size="sm" onClick={() => setEditing('schedule')}>
        {data.schedule.length ? <Pencil aria-hidden="true" /> : <Plus aria-hidden="true" />}{data.schedule.length ? 'Edit times' : 'Add times'}
      </Button>
    )
    const noTimes = (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{ended ? 'No set times were added.' : `No times yet. The show ${isPast ? 'started' : 'starts'} at ${clockWithZone(show.date_time, zone)}.`}{readOnly ? '' : ' If you know the set times, add them for everyone.'}</span>
      </p>
    )

    const people = (
      <section className="show-detail-section companion-area-people" aria-labelledby="companion-going-title">
        <h2 id="companion-going-title" className="mb-3 text-base font-bold">{isPast ? 'Who went' : 'Who’s going'}</h2>
        <ShowAttendance rsvps={show.rsvps} isPast={isPast} variant="detailed" arrivedIds={arrivedIds} />
      </section>
    )
    const schedule = (
      <section className="show-detail-section companion-area-schedule" aria-labelledby="companion-schedule-title">
        <div className="show-detail-section-head">
          <h2 id="companion-schedule-title" className="text-base font-bold">Schedule</h2>
          <div className="flex flex-wrap items-center gap-2">
            {data.schedule.length > 0 && (
              <CopySchedule choices={[{ label: 'Copy times', what: 'Set times', text: formatScheduleText({ title: show.title, start: show.date_time, zone, items: data.schedule }) }]} />
            )}
            {!live && editTimes}
          </div>
        </div>
        {data.schedule.length > 0 ? (
          <>
            <ScheduleRail items={data.schedule} now={now} live={windowOpen} showStart={show.date_time} zone={zone} lineup={show.show_artists} labelledBy="companion-schedule-title" />
            {data.scheduleEdit && <p className="companion-edited">{editedText(data.scheduleEdit, now)}</p>}
            {live && editTimes && <div className="mt-3">{editTimes}</div>}
          </>
        ) : noTimes}
      </section>
    )
    const checklistBody = (
      <ReadinessChecklist target={{ show_id: show.id }} rows={data.checklist} headingId="companion-checklist-title" readOnly={readOnly}
        tickets={ticketLine(show.myStatus, show.myTicket)}
        onChanged={(update) => patch((current) => ({ ...current, checklist: update(current.checklist) }))} />
    )
    const detailsBody = (
      <>
        {lines.length > 0
          ? <ul className="companion-know">{lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>
          : <p className="text-sm text-muted-foreground">{ended ? 'Nothing was added for this show.' : 'Nothing here yet. Check the venue’s bag and ID policy before you leave.'}</p>}
        {show.notes && <p className="companion-note">{show.notes}</p>}
        {live && mayManage && !readOnly && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setEditing('details')}><Pencil aria-hidden="true" />Edit</Button>}
      </>
    )
    const whereBody = <GettingThere venue={data.venue} fallback={{ name: show.venue, city: showPlace(show) }} />

    content = (
      <>
        <AlsoOn />
        <CompanionHero
          poster={show.poster_url} art={{ id: show.id, title: show.title, venue: show.venue, city: showPlace(show) }} title={show.title} venue={`${show.venue}${show.city ? ` · ${showPlace(show)}` : ''}`}
          when={off ? [dateInstead(show)!] : [today, ...(doors ? [`Doors ${clockOf(doors.starts_at, zone)}`] : []), `Show ${clockWithZone(show.date_time, zone)}`]}
          compact={live}
          arrive={going && windowOpen && !live ? <ArrivalCall onCheckIn={arrival.checkIn} busy={arrival.busy} /> : undefined}
          arrived={live ? <ArrivalToggle onUndo={arrival.undo} busy={arrival.busy} /> : undefined}
          links={(
            <>
              {!readOnly && (
                <Button asChild variant="outline" size="sm">
                  <Link href={showPath(show)}>Show details<ChevronRight aria-hidden="true" /></Link>
                </Button>
              )}
              {data.festival && festivalMode && (
                <Button asChild variant="outline" size="sm">
                  <Link href={festivalCompanionPath(data.festival)}>
                    <Tent aria-hidden="true" />Festival Mode<span className="sr-only"> for {data.festival.name}</span>
                  </Link>
                </Button>
              )}
            </>
          )}
          board={off ? <div className="companion-board"><ShowStatusNotice show={show} /></div> : <CompanionBoard start={show.date_time} zone={zone} window={data.window} schedule={data.schedule} now={now} dayText={today} went={going} />}
          tickets={(
            <TicketStrip show={show} isPast={isPast} ended={ended} readOnly={readOnly}
              onRsvp={(status) => updates.updateRsvp(show.id, status)} onTicket={(ticket) => updates.updateTicket(show.id, ticket)}
              onGuests={(guests) => updates.updateGuests(show.id, guests)} />
          )} />

        {live ? (
          <div className="companion-live-stack" data-layout="concert">
            {arrival.note && <p className="companion-arrive-note" role="status">{arrival.note}</p>}
            <LiveBoard state={liveStateOf(data.schedule, show.show_artists, now)} zone={zone} empty={<>{noTimes}{editTimes}</>} />
            {schedule}
            {people}
            <div className="companion-secondary">
              {!isPast && <Disclosure as="h2" title="Checklist" className="companion-disclosure">{checklistBody}</Disclosure>}
              <Disclosure as="h2" title="Know before you go" className="companion-disclosure">{detailsBody}</Disclosure>
              <Disclosure as="h2" title="Getting there" className="companion-disclosure">{whereBody}</Disclosure>
            </div>
          </div>
        ) : (
          <div className="companion-layout" data-layout="concert">
            {schedule}
            {people}
            {!isPast && (
              <section className="show-detail-section companion-area-checklist" aria-labelledby="companion-checklist-title">
                <h2 id="companion-checklist-title" className="mb-3 text-base font-bold">Checklist</h2>
                {checklistBody}
              </section>
            )}
            <section className="show-detail-section companion-area-details" aria-labelledby="companion-details-title">
              <div className="show-detail-section-head">
                <h2 id="companion-details-title" className="text-base font-bold">Know before you go</h2>
                {mayManage && !readOnly && <Button type="button" variant="outline" size="sm" onClick={() => setEditing('details')}><Pencil aria-hidden="true" />Edit</Button>}
              </div>
              {detailsBody}
            </section>
            <section className="show-detail-section companion-area-where" aria-labelledby="companion-getting-there-title">
              <h2 id="companion-getting-there-title" className="mb-3 text-base font-bold">Getting there</h2>
              {whereBody}
            </section>
          </div>
        )}

        {!readOnly && <ScheduleEditorDialog open={editing === 'schedule'} onOpenChange={(open) => setEditing(open ? 'schedule' : null)}
          showId={show.id} showTitle={show.title} showStart={show.date_time} zone={zone} lineup={data.lineup} items={data.schedule} onSaved={reload} />}
        {mayManage && !readOnly && (
          <DayOfDetailsDialog open={editing === 'details'} onOpenChange={(open) => setEditing(open ? 'details' : null)}
            showId={show.id} showTitle={show.title} details={data.details} autoTab={data.autoTab} onSaved={reload} />
        )}
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page" style={accent}>
      <DetailBackLink href={loaded ? showPath(loaded) : `/shows/${showId}`} label="Show" />
      <div className="companion-body">{content}</div>
      {!readOnly && <PWAFeatures onRefresh={reload} />}
    </main>
  )
}
