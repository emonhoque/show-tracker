'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarClock, CalendarX, ChevronRight, Pencil, Plus, Tent } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowAttendance } from '@/components/ShowAttendance'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { GettingThere } from '@/components/companion/GettingThere'
import { CopySchedule } from '@/components/companion/CopySchedule'
import { formatScheduleText } from '@/lib/companion/copy'
import { CompanionBoard, CompanionHero } from '@/components/companion/CompanionHero'
import { DayOfDetailsDialog } from '@/components/companion/DayOfDetailsDialog'
import { ReadinessChecklist } from '@/components/companion/ReadinessChecklist'
import { ScheduleEditorDialog } from '@/components/companion/ScheduleEditorDialog'
import { ScheduleRail } from '@/components/companion/ScheduleRail'
import { TicketStrip } from '@/components/companion/TicketStrip'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { useNow } from '@/components/companion/useCompanionNav'
import { hasShowStarted } from '@/lib/attendance'
import { editedText } from '@/lib/companion/edited'
import { festivalCompanionPath } from '@/lib/companion/navigation'
import type { ShowCompanion } from '@/lib/companion/read.server'
import { companionPhase, isWindowOpen } from '@/lib/companion/lifecycle'
import { dayWord } from '@/lib/companion/status'
import { clockOf, detailLines } from '@/lib/companion/schedule'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOfflineMode } from '@/lib/offline/mode'
import { rememberOnlineShow } from '@/lib/offline/write-through'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { showUpdates } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'

type State = { phase: 'loading' } | { phase: 'ready'; data: ShowCompanion } | { phase: 'missing' } | { phase: 'error' }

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
  const mounted = useIsClient()
  const router = useRouter()
  const now = useNow()
  const offline = useOfflineMode()
  const readOnly = Boolean(saved || offline)
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus({ enabled: !readOnly })
  const [state, setState] = useState<State>(saved ? { phase: 'ready', data: saved } : { phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState<'schedule' | 'details' | null>(null)
  const isAdmin = profile?.is_admin ?? false
  const loaded = state.phase === 'ready' ? state.data.show : null
  const accent = useCompanionAccent(loaded?.poster_url, loaded?.id ?? null)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/shows/${showId}/companion`, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (signal?.aborted) return
      if (response.status === 401) { router.push('/auth/login'); return }
      if (response.status === 404) { setState({ phase: 'missing' }); return }
      if (!response.ok) throw new Error('Could not load the show')
      const data = await response.json() as ShowCompanion
      if (!signal?.aborted) setState({ phase: 'ready', data })
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading the companion:', error instanceof Error ? error.message : 'unknown')
      setState({ phase: 'error' })
    }
  }, [showId, router])

  useEffect(() => {
    if (saved) return
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt, saved])

  // What this page has just read or changed online also refreshes the device's offline copy of this show (FT-0275).
  const fresh = !saved && state.phase === 'ready' ? state.data : null
  useEffect(() => {
    if (fresh) rememberOnlineShow(fresh)
  }, [fresh])

  const reload = () => setAttempt((count) => count + 1)
  const patch = (change: (data: ShowCompanion) => ShowCompanion) =>
    setState((current) => (current.phase === 'ready' ? { phase: 'ready', data: change(current.data) } : current))
  const updates = showUpdates<ShowCompanion['show']>({
    patchShow: (_id, change) => patch((data) => ({ ...data, show: change(data.show) })),
    storeAttendance: (_id, rsvps) => patch((data) => ({ ...data, show: { ...data.show, rsvps } })),
  })

  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  let content: React.ReactNode
  if (!mounted || state.phase === 'loading') {
    content = (
      <div aria-label="Loading the day" className="grid gap-4">
        <h1 className="sr-only">Loading the day</h1>
        <Skeleton className="h-64 w-full rounded-card" />
        <Skeleton className="h-48 w-full rounded-card" />
      </div>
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
        <ErrorState title="Could not load this show" onRetry={() => { setState({ phase: 'loading' }); reload() }} />
      </>
    )
  } else {
    const { data } = state
    const { show } = data
    const doors = data.schedule.find((item) => item.kind === 'doors')
    const isPast = hasShowStarted(show.date_time, now)
    const ended = companionPhase(show.date_time, data.window, now) === 'ended'
    const lines = detailLines(data.details)
    const editTimes = readOnly ? null : (
      <Button type="button" variant="outline" size="sm" onClick={() => setEditing('schedule')}>
        {data.schedule.length ? <Pencil aria-hidden="true" /> : <Plus aria-hidden="true" />}{data.schedule.length ? 'Edit times' : 'Add times'}
      </Button>
    )
    content = (
      <>
        <CompanionHero
          poster={show.poster_url} title={show.title} venue={`${show.venue}${show.city ? ` · ${show.city}` : ''}`}
          when={[dayWord(show.date_time, now), ...(doors ? [`Doors ${clockOf(doors.starts_at)}`] : []), `Show ${clockOf(show.date_time)}`]}
          links={(
            <>
              {!readOnly && (
                <Button asChild variant="outline" size="sm">
                  <Link href={showPath(show)}>Show details<ChevronRight aria-hidden="true" /></Link>
                </Button>
              )}
              {data.festival && (
                <Button asChild variant="outline" size="sm">
                  <Link href={festivalCompanionPath(data.festival)}>
                    <Tent aria-hidden="true" />Festival Mode<span className="sr-only"> for {data.festival.name}</span>
                  </Link>
                </Button>
              )}
            </>
          )}
          board={<CompanionBoard start={show.date_time} window={data.window} schedule={data.schedule} now={now} dayText={dayWord(show.date_time, now)} />}
          tickets={(
            <TicketStrip show={show} isPast={isPast} ended={ended} readOnly={readOnly}
              onRsvp={(status) => updates.updateRsvp(show.id, status)} onTicket={(ticket) => updates.updateTicket(show.id, ticket)}
              onGuests={(guests) => updates.updateGuests(show.id, guests)} />
          )} />

        <div className="companion-layout" data-layout="concert">
          <section className="show-detail-section companion-area-people" aria-labelledby="companion-going-title">
            <h2 id="companion-going-title" className="mb-3 text-base font-bold">{isPast ? 'Who went' : 'Who’s going'}</h2>
            <ShowAttendance rsvps={show.rsvps} isPast={isPast} variant="detailed" />
          </section>

          <section className="show-detail-section companion-area-schedule" aria-labelledby="companion-schedule-title">
            <div className="show-detail-section-head">
              <h2 id="companion-schedule-title" className="text-base font-bold">Schedule</h2>
              <div className="flex flex-wrap items-center gap-2">
                <CopySchedule choices={[{ label: 'Copy times', what: 'Set times', text: formatScheduleText({ title: show.title, start: show.date_time, items: data.schedule }) }]} />
                {editTimes}
              </div>
            </div>
            {data.schedule.length > 0 ? (
              <>
                <ScheduleRail items={data.schedule} now={now} live={isWindowOpen(data.window, now)} labelledBy="companion-schedule-title" />
                {data.scheduleEdit && <p className="companion-edited">{editedText(data.scheduleEdit, now)}</p>}
              </>
            ) : (
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>No times yet. The show starts at {clockOf(show.date_time)}.{readOnly ? '' : ' If you know the set times, add them for everyone.'}</span>
              </p>
            )}
          </section>

          {!isPast && (
            <section className="show-detail-section companion-area-checklist" aria-labelledby="companion-checklist-title">
              <h2 id="companion-checklist-title" className="mb-3 text-base font-bold">Checklist</h2>
              <ReadinessChecklist target={{ show_id: show.id }} rows={data.checklist} headingId="companion-checklist-title" readOnly={readOnly}
                tickets={ticketLine(show.myStatus, show.myTicket)}
                onChanged={(update) => patch((current) => ({ ...current, checklist: update(current.checklist) }))} />
            </section>
          )}

          <section className="show-detail-section companion-area-details" aria-labelledby="companion-details-title">
            <div className="show-detail-section-head">
              <h2 id="companion-details-title" className="text-base font-bold">Know before you go</h2>
              {isAdmin && !readOnly && <Button type="button" variant="outline" size="sm" onClick={() => setEditing('details')}><Pencil aria-hidden="true" />Edit</Button>}
            </div>
            {lines.length > 0
              ? <ul className="companion-know">{lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>
              : <p className="text-sm text-muted-foreground">No day-of information yet. Check the venue’s bag and ID policy before you leave.</p>}
            {show.notes && <p className="companion-note">{show.notes}</p>}
          </section>

          <section className="show-detail-section companion-area-where" aria-labelledby="companion-getting-there-title">
            <h2 id="companion-getting-there-title" className="mb-3 text-base font-bold">Getting there</h2>
            <GettingThere venue={data.venue} fallback={{ name: show.venue, city: show.city }} />
          </section>
        </div>

        {!readOnly && <ScheduleEditorDialog open={editing === 'schedule'} onOpenChange={(open) => setEditing(open ? 'schedule' : null)}
          showId={show.id} showTitle={show.title} showStart={show.date_time} lineup={data.lineup} items={data.schedule} onSaved={reload} />}
        {isAdmin && !readOnly && (
          <DayOfDetailsDialog open={editing === 'details'} onOpenChange={(open) => setEditing(open ? 'details' : null)}
            showId={show.id} showTitle={show.title} details={data.details} autoTab={data.autoTab} onSaved={reload} />
        )}
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page" style={accent}>
      <DetailBackLink />
      <div className="companion-body">{content}</div>
      {!readOnly && <PWAFeatures onRefresh={reload} />}
    </main>
  )
}
