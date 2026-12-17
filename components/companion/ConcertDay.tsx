'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarClock, CalendarX, Pencil, Tent } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowAttendance } from '@/components/ShowAttendance'
import { Button } from '@/components/ui/button'
import { IdentityThumb } from '@/components/ui/identity-row'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { CompanionPlan, GettingThere } from '@/components/companion/CompanionPlan'
import { DayOfDetailsDialog } from '@/components/companion/DayOfDetailsDialog'
import { ReadinessChecklist } from '@/components/companion/ReadinessChecklist'
import { ScheduleEditorDialog } from '@/components/companion/ScheduleEditorDialog'
import { ScheduleList } from '@/components/companion/ScheduleList'
import { useNow } from '@/components/companion/useCompanionNav'
import { hasShowStarted } from '@/lib/attendance'
import { festivalCompanionPath } from '@/lib/companion/navigation'
import type { ShowCompanion } from '@/lib/companion/read.server'
import { isWindowOpen } from '@/lib/companion/lifecycle'
import { companionHeadline, dayWord } from '@/lib/companion/status'
import { clockOf } from '@/lib/companion/schedule'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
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
 * (/api/shows/[id]/companion) and reuses the show card's own RSVP, ticket and attendance pieces. Every part works without
 * the optional information: no timetable, no address and no day-of text each have their own honest line, and nothing is
 * invented. Administrators edit the timetable and the day-of information here.
 */
export function ConcertDay({ showId }: { showId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const now = useNow()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<{ is_admin: boolean }>({ noCache: true })
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState<'schedule' | 'details' | null>(null)
  const isAdmin = profile?.is_admin ?? false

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
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt])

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
        <Skeleton className="h-28 w-full rounded-card" />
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
    const headline = companionHeadline(show.date_time, data.window, data.schedule, now)
    const doors = data.schedule.find((item) => item.kind === 'doors')
    const isPast = hasShowStarted(show.date_time, now)
    content = (
      <>
        <header className="companion-hero">
          <IdentityThumb src={show.poster_url} kind="show" size={72} className="companion-hero-poster" />
          <div className="grid min-w-0 gap-1">
            <h1 className="companion-title">{show.title}</h1>
            <p className="text-sm text-muted-foreground">{show.venue}{show.city ? ` · ${show.city}` : ''}</p>
            <p className="text-sm font-semibold">
              {dayWord(show.date_time, now)} · {doors ? `Doors ${clockOf(doors.starts_at)} · ` : ''}Show {clockOf(show.date_time)}
            </p>
            {headline && <p className="companion-status" data-tone={headline.tone} aria-live="polite">{headline.text}</p>}
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link href={showPath(show)} className="underline underline-offset-4 hover:text-foreground">Show page</Link>
              {data.festival && (
                <Link href={festivalCompanionPath(data.festival)} className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground">
                  <Tent aria-hidden="true" className="size-4" />Festival Mode for {data.festival.name}
                </Link>
              )}
            </div>
          </div>
        </header>

        <div className="companion-columns">
          <div className="companion-column">
            <section className="show-detail-section" aria-labelledby="companion-plan-title">
              <h2 id="companion-plan-title" className="mb-3 text-base font-bold">{isPast ? 'Were you there?' : 'Your plan'}</h2>
              <CompanionPlan show={show} isPast={isPast} onRsvp={(status) => updates.updateRsvp(show.id, status)} onTicket={(ticket) => updates.updateTicket(show.id, ticket)} onGuests={(guests) => updates.updateGuests(show.id, guests)} />
            </section>

            <section className="show-detail-section" aria-labelledby="companion-schedule-title">
              <div className="show-detail-section-head">
                <h2 id="companion-schedule-title" className="text-base font-bold">Schedule</h2>
                {isAdmin && <Button type="button" variant="outline" size="sm" onClick={() => setEditing('schedule')}><Pencil aria-hidden="true" />{data.schedule.length ? 'Edit times' : 'Add times'}</Button>}
              </div>
              {data.schedule.length > 0 ? (
                <ScheduleList items={data.schedule} now={now} live={isWindowOpen(data.window, now)} labelledBy="companion-schedule-title" />
              ) : (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>No times published yet. The show starts at {clockOf(show.date_time)}; set times appear here once the organizer announces them.</span>
                </p>
              )}
            </section>
          </div>

          <div className="companion-column">
            <section className="show-detail-section" aria-labelledby="companion-getting-there-title">
              <h2 id="companion-getting-there-title" className="mb-3 text-base font-bold">Getting there</h2>
              <GettingThere venue={data.venue} fallback={{ name: show.venue, city: show.city }} />
            </section>

            <section className="show-detail-section" aria-labelledby="companion-details-title">
              <div className="show-detail-section-head">
                <h2 id="companion-details-title" className="text-base font-bold">Know before you go</h2>
                {isAdmin && <Button type="button" variant="outline" size="sm" onClick={() => setEditing('details')}><Pencil aria-hidden="true" />Edit</Button>}
              </div>
              {data.details
                ? <p className="whitespace-pre-wrap break-words text-sm">{data.details}</p>
                : <p className="text-sm text-muted-foreground">No day-of information yet. Check the venue’s bag and ID policy before you leave.</p>}
              {show.notes && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">{show.notes}</p>}
            </section>

            {!isPast && (
              <section className="show-detail-section" aria-labelledby="companion-checklist-title">
                <h2 id="companion-checklist-title" className="mb-3 text-base font-bold">Checklist</h2>
                <ReadinessChecklist target={{ show_id: show.id }} rows={data.checklist} headingId="companion-checklist-title"
                  tickets={ticketLine(show.myStatus, show.myTicket)}
                  onChanged={(update) => patch((current) => ({ ...current, checklist: update(current.checklist) }))} />
              </section>
            )}

            <section className="show-detail-section" aria-labelledby="companion-going-title">
              <h2 id="companion-going-title" className="mb-3 text-base font-bold">{isPast ? 'Who went' : 'Who’s going'}</h2>
              <ShowAttendance rsvps={show.rsvps} isPast={isPast} variant="detailed" />
            </section>
          </div>
        </div>

        {isAdmin && (
          <>
            <ScheduleEditorDialog open={editing === 'schedule'} onOpenChange={(open) => setEditing(open ? 'schedule' : null)}
              showId={show.id} showTitle={show.title} showStart={show.date_time} lineup={data.lineup} items={data.schedule} onSaved={reload} />
            <DayOfDetailsDialog open={editing === 'details'} onOpenChange={(open) => setEditing(open ? 'details' : null)}
              showId={show.id} showTitle={show.title} details={data.details} autoTab={data.autoTab} onSaved={reload} />
          </>
        )}
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page">
      <DetailBackLink />
      <div className="companion-body">{content}</div>
      <PWAFeatures onRefresh={reload} />
    </main>
  )
}
