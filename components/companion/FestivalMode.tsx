'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRightLeft, CalendarClock, CalendarX, Pencil } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowAttendance } from '@/components/ShowAttendance'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { IdentityThumb } from '@/components/ui/identity-row'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { CompanionPlan, GettingThere } from '@/components/companion/CompanionPlan'
import { DayOfDetailsDialog } from '@/components/companion/DayOfDetailsDialog'
import { ReadinessChecklist } from '@/components/companion/ReadinessChecklist'
import { ScheduleEditorDialog } from '@/components/companion/ScheduleEditorDialog'
import { ScheduleList } from '@/components/companion/ScheduleList'
import { useNow } from '@/components/companion/useCompanionNav'
import { hasShowStarted } from '@/lib/attendance'
import { isWindowOpen } from '@/lib/companion/lifecycle'
import type { FestivalCompanion, FestivalDay } from '@/lib/companion/read.server'
import { clockOf, stageChanges, stagesOf, type LineupEntry, type ScheduleItem } from '@/lib/companion/schedule'
import { companionHeadline, dayWord } from '@/lib/companion/status'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { seriesPath } from '@/lib/show-share'
import { showDay } from '@/lib/show-calendar'
import { showUpdates } from '@/lib/show-client'
import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'

type State = { phase: 'loading' } | { phase: 'ready'; data: FestivalCompanion } | { phase: 'missing' } | { phase: 'error' }
type Filter = 'all' | 'mine' | `stage:${string}`

/** The day to open on: the one whose companion is open, else the next one, else the last. */
export function defaultDay(days: readonly Pick<FestivalDay, 'show' | 'window'>[], now: Date): number {
  const open = days.findIndex((day) => isWindowOpen(day.window, now))
  if (open >= 0) return open
  const today = showDay(now)
  const next = days.findIndex((day) => showDay(day.show.date_time) >= today)
  return next >= 0 ? next : Math.max(days.length - 1, 0)
}

const dayLabel = (start: string) => formatInTimeZone(start, SHOW_TIME_ZONE, 'EEE d')

/*
 * Festival Mode (FT-0174, within the scope DEC-624 authorizes): one festival group, every day a show (MAINT-10), each with its
 * own published timetable by stage. Members plan the sets they want to see; plans are visible to members, may overlap (a
 * warning, never a block) and are never attendance: the day's RSVP stays the only attendance, and sets are never shows.
 * Stage-change reminders, maps, branding, offline copies and the festival importer are not part of this mode yet.
 */
export function FestivalMode({ seriesId }: { seriesId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const now = useNow()
  const { showToast } = useToast()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<{ is_admin: boolean }>({ noCache: true })
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [chosenDay, setChosenDay] = useState<string | null>(null)
  // A filter belongs to the day it was chosen on: when the day changes (by hand or because the next day began) it resets.
  const [filterState, setFilterState] = useState<{ day: string | null; value: Filter }>({ day: null, value: 'all' })
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  // The day an editor was opened for, fixed while it is open.
  const [editing, setEditing] = useState<{ kind: 'schedule'; day: FestivalDay; lineup: LineupEntry[] } | { kind: 'details'; day: FestivalDay } | null>(null)
  const [openingEditor, setOpeningEditor] = useState(false)
  const isAdmin = profile?.is_admin ?? false

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/series/${seriesId}/festival`, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (signal?.aborted) return
      if (response.status === 401) { router.push('/auth/login'); return }
      if (response.status === 404) { setState({ phase: 'missing' }); return }
      if (!response.ok) throw new Error('Could not load the festival')
      const data = await response.json() as FestivalCompanion
      if (!signal?.aborted) setState({ phase: 'ready', data })
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading the festival:', error instanceof Error ? error.message : 'unknown')
      setState({ phase: 'error' })
    }
  }, [seriesId, router])

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt])

  const reload = () => setAttempt((count) => count + 1)
  const data = state.phase === 'ready' ? state.data : null
  const chosenIndex = data && chosenDay ? data.days.findIndex((day) => day.show.id === chosenDay) : -1
  const dayIndex = !data ? 0 : chosenIndex >= 0 ? chosenIndex : defaultDay(data.days, now)

  const patch = (change: (current: FestivalCompanion) => FestivalCompanion) =>
    setState((current) => (current.phase === 'ready' ? { phase: 'ready', data: change(current.data) } : current))
  const patchDay = (showId: string, change: (day: FestivalDay) => FestivalDay) =>
    patch((current) => ({ ...current, days: current.days.map((day) => (day.show.id === showId ? change(day) : day)) }))
  const updates = showUpdates<FestivalDay['show']>({
    patchShow: (id, change) => patchDay(id, (day) => ({ ...day, show: change(day.show) })),
    storeAttendance: (id, rsvps) => patchDay(id, (day) => ({ ...day, show: { ...day.show, rsvps } })),
  })

  const togglePlan = async (item: ScheduleItem, planned: boolean) => {
    if (!data) return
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
      showToast({ title: 'Plan not saved', description: caught instanceof Error ? caught.message : 'Could not save your plan.', type: 'error', duration: 4000 })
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

  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  let content: React.ReactNode
  if (!mounted || state.phase === 'loading') {
    content = (
      <div aria-label="Loading the festival" className="grid gap-4">
        <h1 className="sr-only">Loading the festival</h1>
        <Skeleton className="h-28 w-full rounded-card" />
        <Skeleton className="h-64 w-full rounded-card" />
      </div>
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
        <ErrorState title="Could not load this festival" onRetry={() => { setState({ phase: 'loading' }); reload() }} />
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
    const filter: Filter = filterState.day === show.id ? filterState.value : 'all'
    const setFilter = (value: Filter) => setFilterState({ day: show.id, value })
    const stages = stagesOf(day.schedule)
    const visible = filter === 'all' ? day.schedule
      : filter === 'mine' ? day.schedule.filter((item) => item.kind === 'set' && mine.has(item.id))
        : day.schedule.filter((item) => item.stage === filter.slice('stage:'.length))
    const plannedToday = day.schedule.filter((item) => item.kind === 'set' && mine.has(item.id))
    const changes = stageChanges(plannedToday)
    const headline = companionHeadline(show.date_time, day.window, day.schedule, now)
    const isPast = hasShowStarted(show.date_time, now)
    const first = data.days[0].show.date_time
    const last = data.days[data.days.length - 1].show.date_time
    const span = showDay(first) === showDay(last)
      ? formatInTimeZone(first, SHOW_TIME_ZONE, 'EEE, MMM d')
      : `${formatInTimeZone(first, SHOW_TIME_ZONE, 'EEE, MMM d')} – ${formatInTimeZone(last, SHOW_TIME_ZONE, 'EEE, MMM d')}`
    const planningCount = data.days.reduce((count, festivalDay) => count + festivalDay.schedule.filter((item) => item.kind === 'set' && mine.has(item.id)).length, 0)

    content = (
      <>
        <header className="companion-hero">
          <IdentityThumb src={data.festival.artwork_url ?? show.poster_url} kind="group" size={72} className="companion-hero-poster" />
          <div className="grid min-w-0 gap-1">
            <h1 className="companion-title">{data.festival.name}</h1>
            <p className="text-sm text-muted-foreground">{span} · {data.days.length} {data.days.length === 1 ? 'day' : 'days'}</p>
            <p className="text-sm text-muted-foreground">
              {planningCount === 0 ? 'No sets planned yet' : `${planningCount} ${planningCount === 1 ? 'set' : 'sets'} in your plan`}
            </p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link href={seriesPath(data.festival)} className="underline underline-offset-4 hover:text-foreground">Festival page</Link>
            </div>
          </div>
        </header>

        {data.days.length > 1 && (
          <SegmentedControl label="Festival day" className="companion-days" value={show.id}
            onValueChange={(id) => setChosenDay(id)}
            options={data.days.map((festivalDay) => ({ value: festivalDay.show.id, label: dayLabel(festivalDay.show.date_time) }))} />
        )}

        <div className="companion-columns">
          <div className="companion-column">
            <section className="show-detail-section" aria-labelledby="festival-schedule-title">
              <div className="show-detail-section-head">
                <h2 id="festival-schedule-title" className="text-base font-bold">{dayWord(show.date_time, now)} · {show.title}</h2>
                {isAdmin && <Button type="button" variant="outline" size="sm" loading={openingEditor} onClick={() => void openScheduleEditor(day)}><Pencil aria-hidden="true" />{day.schedule.length ? 'Edit times' : 'Add times'}</Button>}
              </div>
              {headline && <p className="companion-status mb-3" data-tone={headline.tone} aria-live="polite">{headline.text}</p>}
              {day.schedule.length > 0 ? (
                <>
                  <ChipGroup label="Show sets" scroll className="mb-3">
                    <FilterChip selected={filter === 'all'} onClick={() => setFilter('all')}>All sets</FilterChip>
                    <FilterChip selected={filter === 'mine'} count={plannedToday.length} onClick={() => setFilter('mine')}>My plan</FilterChip>
                    {stages.map((stage) => (
                      <FilterChip key={stage} selected={filter === `stage:${stage}`} onClick={() => setFilter(`stage:${stage}`)}>{stage}</FilterChip>
                    ))}
                  </ChipGroup>
                  {visible.length > 0 ? (
                    <ScheduleList items={visible} context={day.schedule} now={now} live={isWindowOpen(day.window, now)} labelledBy="festival-schedule-title"
                      planning={{ viewerId: data.viewerId, mine, planners: data.planners, busy, onToggle: (item, planned) => void togglePlan(item, planned) }} />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {filter === 'mine' ? 'Nothing planned for this day yet. Choose Plan on the sets you want to see.' : 'Nothing on this stage.'}
                    </p>
                  )}
                  {filter === 'mine' && changes.length > 0 && (
                    <div className="mt-3 grid gap-1.5">
                      <h3 className="text-sm font-semibold">Stage changes</h3>
                      <ul className="grid gap-1.5">
                        {changes.map(({ from, to, minutes }) => (
                          <li key={`${from.id}-${to.id}`} className="flex items-start gap-2 text-sm text-muted-foreground">
                            <ArrowRightLeft aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                            <span>
                              {from.stage} to {to.stage} for {to.label} at {clockOf(to.starts_at)}
                              {minutes === null ? '' : minutes < 0 ? ` (overlaps by ${-minutes} min)` : ` (${minutes} min after ${from.label} ends)`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <p className="mt-3 text-xs text-muted-foreground">Plans show who intends to see a set. They are not attendance; your RSVP for the day is.</p>
                </>
              ) : (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>No set times published for this day yet. Gates open around {clockOf(show.date_time)}; times appear here once the festival announces them.</span>
                </p>
              )}
            </section>
          </div>

          <div className="companion-column">
            <section className="show-detail-section" aria-labelledby="festival-plan-title">
              <h2 id="festival-plan-title" className="mb-3 text-base font-bold">{isPast ? 'Were you there?' : 'Your day'}</h2>
              <CompanionPlan key={show.id} show={show} isPast={isPast} onRsvp={(status) => updates.updateRsvp(show.id, status)} onTicket={(ticket) => updates.updateTicket(show.id, ticket)} onGuests={(guests) => updates.updateGuests(show.id, guests)} />
            </section>

            <section className="show-detail-section" aria-labelledby="festival-details-title">
              <div className="show-detail-section-head">
                <h2 id="festival-details-title" className="text-base font-bold">Know before you go</h2>
                {isAdmin && <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ kind: 'details', day })}><Pencil aria-hidden="true" />Edit</Button>}
              </div>
              {day.details && <p className="whitespace-pre-wrap break-words text-sm">{day.details}</p>}
              {data.festival.description && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{data.festival.description}</p>}
              {!day.details && !data.festival.description && <p className="text-sm text-muted-foreground">No festival information yet. Check the festival’s bag, ID and re-entry rules before you go.</p>}
            </section>

            <section className="show-detail-section" aria-labelledby="festival-getting-there-title">
              <h2 id="festival-getting-there-title" className="mb-3 text-base font-bold">Getting there</h2>
              <GettingThere venue={day.venue} fallback={{ name: show.venue, city: show.city }} />
            </section>

            <section className="show-detail-section" aria-labelledby="festival-checklist-title">
              <h2 id="festival-checklist-title" className="mb-3 text-base font-bold">Festival checklist</h2>
              <ReadinessChecklist target={{ show_id: data.days[0].show.id }} rows={data.checklist} headingId="festival-checklist-title"
                tickets={festivalTicketLine(data.days)}
                onChanged={(update) => patch((current) => ({ ...current, checklist: update(current.checklist) }))} />
            </section>

            <section className="show-detail-section" aria-labelledby="festival-going-title">
              <h2 id="festival-going-title" className="mb-3 text-base font-bold">{isPast ? 'Who went' : 'Who’s going'} · {dayLabel(show.date_time)}</h2>
              <ShowAttendance rsvps={show.rsvps} isPast={isPast} variant="detailed" />
            </section>
          </div>
        </div>

        {isAdmin && editing?.kind === 'schedule' && (
          <ScheduleEditorDialog open onOpenChange={(open) => { if (!open) setEditing(null) }}
            showId={editing.day.show.id} showTitle={editing.day.show.title} showStart={editing.day.show.date_time} lineup={editing.lineup} items={editing.day.schedule} onSaved={reload} />
        )}
        {isAdmin && editing?.kind === 'details' && (
          <DayOfDetailsDialog open onOpenChange={(open) => { if (!open) setEditing(null) }}
            showId={editing.day.show.id} showTitle={editing.day.show.title} details={editing.day.details} autoTab={editing.day.autoTab} tabLabel="Festival" onSaved={reload} />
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

/** The festival's ticket line: every day the member is Going to has a secured ticket. */
export function festivalTicketLine(days: readonly Pick<FestivalDay, 'show'>[]) {
  const planned = days.filter((day) => day.show.myStatus === 'going')
  if (planned.length === 0) return null
  const secured = planned.filter((day) => day.show.myTicket?.status === 'secured').length
  if (secured === planned.length) return { done: true, label: planned.length === 1 ? 'Ticket secured' : `Tickets secured for all ${planned.length} days` }
  return { done: false, label: `Tickets secured for ${secured} of ${planned.length} days` }
}

