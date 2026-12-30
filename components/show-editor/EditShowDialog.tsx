'use client'

// Edit Show on the one show form (V2.2.5). Everything changed here is one request; what another member changed meanwhile is never overwritten.
import { useCallback, useEffect, useState } from 'react'
import { CorrectionEffect } from '@/components/admin/MemberEffect'
import { MoveShowsDialog } from '@/components/groups/MoveShowsDialog'
import { SeriesField } from '@/components/SeriesField'
import { ShowEditor } from '@/components/show-editor/ShowEditor'
import { useAppLookups } from '@/components/show-editor/use-app-lookups'
import { useShowForm } from '@/components/show-editor/use-show-form'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import type { ImportEffect } from '@/lib/data-transfer/effects.server'
import { DEMO_UI } from '@/lib/demo/presentation'
import { failureText } from '@/lib/failure-text'
import type { MoveQuestion } from '@/lib/group-membership'
import { fetchNew } from '@/lib/create-once'
import { emptyPresaleDraft, presaleDraftEntered, presaleRequest } from '@/lib/presale-draft'
import { changedSets, toEditorArtist, toShowArtists, withStoredSets, type EditorArtist, type ShowDraft, type TimetableEntry } from '@/lib/show-editor/draft'
import { clockLabel, withoutSeconds } from '@/lib/show-start-times'
import { showClockOf } from '@/lib/time'
import type { Show } from '@/lib/types'

type Conflict = 'lineup' | 'fields' | 'details' | 'set_times'
const CONFLICTS: Record<Conflict, { text: string; button: string }> = {
  lineup: { text: 'Reloading replaces your lineup changes with the current lineup. Everything else you typed stays.', button: 'Reload lineup' },
  fields: { text: 'Reloading shows what somebody else changed. Everything they left as it was stays as you typed it.', button: 'Reload the changes' },
  details: { text: 'Reloading uses the current ticket information and poster. Your other edits stay in the form.', button: 'Reload ticket information and poster' },
  set_times: { text: 'Reloading replaces the set times you typed with the current ones. Everything else you typed stays.', button: 'Reload set times' },
}

const draftOf = (show: Show): ShowDraft => ({
  title: show.title,
  // The day at the venue and the stored clock itself, so saving without a change never moves the show.
  date: showClockOf(show.date_time, show.venue_time_zone).date, time: withoutSeconds(show.time_local),
  venue: {
    kind: show.venue_id ? 'linked' : 'text', id: show.venue_id ?? null, name: show.venue, city: show.city,
    region: show.venue_place?.region ?? null, country: show.venue_place?.country ?? null, time_zone: show.venue_time_zone ?? null,
  },
  series_id: show.series_id || '', lineup: (show.show_artists ?? []).map(toEditorArtist),
  ticket_url: show.ticket_url || '', ticket_provider: show.ticket_provider || '', presale: emptyPresaleDraft(), poster_url: show.poster_url || '',
  notes: show.notes || '', google_photos_url: show.google_photos_url || '',
})

/** The stored details this form started from. The save names them, so that only what was changed here is written. */
const openedOf = (show: Show) => ({
  title: show.title, notes: show.notes ?? null, google_photos_url: show.google_photos_url ?? null, series_id: show.series_id ?? null,
  date_time: show.date_time, time_local: show.time_local, venue_id: show.venue_id ?? null, venue: show.venue, city: show.city,
})
/** The parts of `fresh` that are not as this form had loaded them: what somebody else changed. The start and the place belong together. */
const changedMeanwhile = (loaded: ShowDraft, fresh: ShowDraft): Partial<ShowDraft> => ({
  ...(fresh.title !== loaded.title ? { title: fresh.title } : {}), ...(fresh.notes !== loaded.notes ? { notes: fresh.notes } : {}),
  ...(fresh.google_photos_url !== loaded.google_photos_url ? { google_photos_url: fresh.google_photos_url } : {}),
  ...(fresh.series_id !== loaded.series_id ? { series_id: fresh.series_id } : {}),
  ...(fresh.date !== loaded.date || fresh.time !== loaded.time || fresh.venue.id !== loaded.venue.id || fresh.venue.name !== loaded.venue.name || fresh.venue.city !== loaded.venue.city
    ? { date: fresh.date, time: fresh.time, venue: fresh.venue } : {}),
})

const withoutSets = (lineup: readonly EditorArtist[]) => lineup.map((entry): EditorArtist => ({ ...entry, start: '', end: '', stored: null, timetable: undefined }))
const setsOf = (show: Show, lineup: readonly EditorArtist[], items: readonly TimetableEntry[]) =>
  withStoredSets(lineup, items, show.date_time, show.venue_time_zone, (instant) => clockLabel(showClockOf(instant, show.venue_time_zone).time))

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('read failed')
  return response.json() as Promise<T>
}
const readTimetable = async (showId: string) => (await readJson<{ items?: TimetableEntry[] }>(`/api/shows/${showId}/schedule`)).items ?? []

/**
 * What this save was already told, asked one after the other: whether the show may leave its group, and what an added artist changes for
 * members. The request that finally saves carries both answers, and the poster that was stored for the first one.
 */
interface Agreed { poster: string; group?: MoveQuestion; effect?: string }

export function EditShowDialog({ open, onOpenChange, show, onShowUpdated, isPast = false, mayGroup = false }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Null while the show is read: the dialog is open and says so. */
  show: Show | null
  onShowUpdated: () => void
  isPast?: boolean
  /** Whether the person may change which group the show is in. */
  mayGroup?: boolean
}) {
  const form = useShowForm(() => null)
  const { lookups, dialog } = useAppLookups()
  const [revision, setRevision] = useState<number | null>(null)
  const [opened, setOpened] = useState<ReturnType<typeof openedOf> | null>(null)
  const [timetable, setTimetable] = useState<{ items: TimetableEntry[]; failed: boolean }>({ items: [], failed: false })
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [reloading, setReloading] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  /** The answer where the stored start and the stored clock of an older import disagree (DR-519). */
  const [rightStart, setRightStart] = useState<'' | 'start' | 'clock'>('')
  /** What an artist added to a past show changes for members: an administrator sees it before it is saved. */
  const [effect, setEffect] = useState<{ value: ImportEffect; again?: string; agreed: Agreed } | null>(null)
  /** What the server asks before the show leaves its group. */
  const [leaving, setLeaving] = useState<{ question: MoveQuestion; agreed: Agreed; last: boolean } | null>(null)
  const { change, setInitial } = form

  // Another show, or the same one read again: the form starts over. Done while rendering, as React describes for a changed prop.
  const [lastShow, setLastShow] = useState<Show | null>(null)
  if (show && show !== lastShow) {
    setLastShow(show)
    form.restart(draftOf(show))
    setRevision(show.lineup_revision ?? null)
    setOpened(openedOf(show))
    setTimetable({ items: [], failed: false })
    setConflict(null)
    setDiscardOpen(false)
    setRightStart('')
    setEffect(null)
    setLeaving(null)
  }

  /** Puts the stored set times beside the artists, in the form and in what it is compared with. */
  const placeSets = useCallback((from: Show, items: TimetableEntry[], drop: boolean) => {
    const place = (draft: ShowDraft): ShowDraft => ({ ...draft, lineup: setsOf(from, drop ? withoutSets(draft.lineup) : draft.lineup, items) })
    change(place)
    setInitial((now) => now && place(now))
    setTimetable({ items, failed: false })
  }, [change, setInitial])

  useEffect(() => {
    if (!open || !show) return
    let current = true
    readTimetable(show.id).then((items) => { if (current) placeSets(show, items, false) }, () => { if (current) setTimetable({ items: [], failed: true }) })
    return () => { current = false }
  }, [open, show, placeSets])

  const { draft, initial } = form
  const check = { tickets: !isPast, presale: !isPast && !DEMO_UI, photos: isPast, openedVenue: initial && { name: initial.venue.name, city: initial.venue.city }, savedLineup: initial?.lineup }
  const moved = Boolean(draft && initial && (draft.date !== initial.date || draft.time !== initial.time || (draft.venue.time_zone ?? null) !== (initial.venue.time_zone ?? null)))
  const others = timetable.items.some((item) => item.kind !== 'set' || item.entry_id === null) || Boolean(draft?.lineup.some((entry) => entry.timetable))

  const closeQuestions = () => { setEffect(null); setLeaving(null) }

  const save = async (agreed?: Agreed) => {
    if (!show || !draft || !initial) return
    form.setError('')
    form.setWork('saving')
    setConflict(null)
    try {
      const poster_url = agreed ? agreed.poster : await form.storePoster(draft.poster_url)
      form.setWork('saving')
      const tickets = draft.ticket_url !== initial.ticket_url || draft.ticket_provider !== initial.ticket_provider
      const poster = poster_url !== initial.poster_url
      const lineup = toShowArtists(draft.lineup)
      const lineupChanged = JSON.stringify(lineup) !== JSON.stringify(toShowArtists(initial.lineup))
      const sets = changedSets(draft.lineup, initial.lineup, moved)
      // With a key, so that a new presale is added, and announced, once.
      const response = await fetchNew(`/api/shows/${show.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draft.title, date_local: draft.date, time_local: draft.time, venue: draft.venue.name, city: draft.venue.city, venue_id: draft.venue.id,
          // Only when it was changed here: a group somebody else changed meanwhile is never put back.
          ...(draft.series_id !== initial.series_id ? { series_id: draft.series_id, ...(agreed?.group ? { series_from: agreed.group.moving[0].group.id } : {}) } : {}),
          notes: draft.notes, google_photos_url: draft.google_photos_url,
          ...(rightStart === 'clock' ? { correct_start: true } : {}),
          ...(tickets ? { ticket_url: draft.ticket_url, ticket_provider: draft.ticket_provider } : {}),
          ...(poster ? { poster_url } : {}),
          ...(opened ? { opened_show: opened } : {}),
          expected_details: {
            ...(tickets ? { ticket_url: initial.ticket_url || null, ticket_provider: initial.ticket_provider || null } : {}),
            ...(poster ? { poster_url: initial.poster_url || null } : {}),
          },
          ...(lineupChanged ? { show_artists: lineup, lineup_revision: revision } : {}),
          ...(sets.length > 0 ? { set_times: sets } : {}),
          ...(agreed?.effect ? { effect_print: agreed.effect } : {}),
          ...(check.presale && presaleDraftEntered(draft.presale) ? { presale: presaleRequest(draft.presale) } : {}),
        }),
      })
      if (!response.ok) {
        const answer = await response.json().catch(() => ({})) as { error?: string; reason?: string; effect?: ImportEffect } & Partial<MoveQuestion>
        closeQuestions()
        const told: Agreed = { ...agreed, poster: poster_url }
        if (response.status === 409 && answer.reason === 'group' && answer.moving?.length) {
          return setLeaving({ question: { moving: answer.moving, to: answer.to ?? null, notes: answer.notes ?? [] }, agreed: told, last: !(isPast && lineupChanged) })
        }
        if (response.status === 409 && answer.effect) return setEffect({ value: answer.effect, again: agreed?.effect && answer.error, agreed: told })
        if (response.status === 409 && answer.reason && answer.reason in CONFLICTS) setConflict(answer.reason as Conflict)
        throw new Error(answer.error || 'Could not update show')
      }
      closeQuestions()
      onOpenChange(false)
      onShowUpdated()
    } catch (error) {
      closeQuestions()
      console.error('Error updating show:', error)
      form.failure(failureText(error, 'Could not update show'))
    } finally {
      form.setWork(null)
    }
  }

  const reload = async () => {
    if (!show || !conflict) return
    setReloading(true)
    try {
      const [fresh, items] = await Promise.all([conflict === 'set_times' ? null : readJson<Show>(`/api/shows/${show.id}`), conflict === 'details' || conflict === 'fields' ? null : readTimetable(show.id)])
      if (conflict === 'details') {
        const details = { ticket_url: fresh!.ticket_url || '', ticket_provider: fresh!.ticket_provider || '', poster_url: fresh!.poster_url || '' }
        change((now) => ({ ...now, ...details }))
        setInitial((now) => now && { ...now, ...details })
        form.poster.reset(details.poster_url || null)
      } else if (conflict === 'fields') {
        const theirs = initial ? changedMeanwhile(initial, draftOf(fresh!)) : {}
        change((now) => ({ ...now, ...theirs }))
        setInitial((now) => now && { ...now, ...theirs })
        setOpened(openedOf(fresh!))
      } else if (conflict === 'lineup') {
        const lineup = (fresh!.show_artists ?? []).map(toEditorArtist)
        change((now) => ({ ...now, lineup }))
        setInitial((now) => now && { ...now, lineup })
        setRevision(fresh!.lineup_revision ?? null)
        placeSets(show, items!, true)
      } else {
        placeSets(show, items!, true)
      }
      setConflict(null)
      form.setError('')
    } catch {
      form.setError('Could not reload. Try again.')
    } finally {
      setReloading(false)
    }
  }

  const leave = () => {
    // A question above the form takes the focus from it: that is no wish to leave.
    if (effect || leaving) return
    if (form.changed) setDiscardOpen(true)
    else onOpenChange(false)
  }

  const stored = show && showClockOf(show.date_time, show.venue_time_zone).time
  const clock = show && withoutSeconds(show.time_local).padStart(5, '0')
  const disagrees = Boolean(stored && clock && stored !== clock)
  const notice = draft && (disagrees || (moved && others)) ? (
    <>
      {disagrees && (
        <Alert tone="warning">
          <p>This show says {clockLabel(clock!)}, but its countdown and calendar entries use {clockLabel(stored!)}. Which one is right?</p>
          <SegmentedControl<'' | 'start' | 'clock'> className="mt-2" label="The right start time" value={rightStart}
            onValueChange={(answer) => { setRightStart(answer); change((now) => ({ ...now, time: answer === 'start' ? stored! : withoutSeconds(show!.time_local) })) }}
            options={[{ value: 'clock', label: clockLabel(clock!) }, { value: 'start', label: clockLabel(stored!) }]} />
        </Alert>
      )}
      {moved && others && <Alert tone="info">Doors and other timetable entries keep their times. Change them in the timetable of the show.</Alert>}
    </>
  ) : undefined

  return (
    <>
      <ShowEditor open={open} title="Edit show" draft={show && draft} onChange={change} lookups={lookups} check={check} poster={form.poster} onSubmit={() => void save()}
        submitLabel="Save changes" busyLabel={form.busyLabel} onClose={leave} hasPresales
        group={<SeriesField value={draft?.series_id ?? ''} onChange={form.setSeries} onCreated={form.setCreatedSeries} disabled={form.work !== null} current={show?.series ?? null} locked={!mayGroup} />}
        groupType={form.groupType(show?.series)} savedTitle={initial?.title}
        whenNotice={notice}
        lineupNotice={timetable.failed ? <Alert tone="warning">The set times could not be loaded. You can still save everything else.</Alert> : undefined}
        error={form.error || conflict ? (
          <div className="grid gap-2">
            {form.error && <Alert tone="danger">{form.error}</Alert>}
            {conflict && (
              <Alert tone="warning">
                <p>{CONFLICTS[conflict].text}</p>
                <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void reload()} loading={reloading}>{CONFLICTS[conflict].button}</Button>
              </Alert>
            )}
          </div>
        ) : undefined} />
      <DiscardConfirmDialog open={discardOpen} unsaved={open && form.changed} onOpenChange={setDiscardOpen} subject="show" onDiscard={() => onOpenChange(false)}
        extra={form.createdSeries ? `The group “${form.createdSeries.name}” was created and will stay.` : undefined} />
      <Dialog open={effect !== null} onOpenChange={(next) => { if (!next && form.work === null) setEffect(null) }}>
        <DialogContent size="confirm" busy={form.work !== null}>
          <DialogHeader>
            <DialogTitle>What changes for members</DialogTitle>
            <DialogDescription>An added artist counts as seen for everyone who was Going. Whoever did not see it can deselect it in Artists Seen. Whoever had left that artist out before is not counted.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="show-editor-stack">
              {effect?.again && <Alert tone="warning">{effect.again}</Alert>}
              {effect && <CorrectionEffect effect={effect.value} />}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEffect(null)} disabled={form.work !== null}>Back to the show</Button>
            <Button type="button" onClick={() => { if (effect) void save({ ...effect.agreed, effect: effect.value.print }) }} loading={form.work !== null}>{form.busyLabel ?? 'Save changes'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Only the last question says that it saves: an artist added to a past show is asked about after it. */}
      {leaving && <MoveShowsDialog question={leaving.question} saves={leaving.last} busy={form.work !== null} onCancel={() => setLeaving(null)}
        onConfirm={() => void save({ ...leaving.agreed, group: leaving.question })} />}
      {dialog}
    </>
  )
}
