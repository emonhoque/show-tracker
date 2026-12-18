'use client'

import { useId, useState } from 'react'
import { DoorOpen, Mic, Plus, Trash2 } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import {
  SCHEDULE_KIND_LABELS, SCHEDULE_LABEL_MAX, SCHEDULE_MAX_ITEMS, SCHEDULE_STAGE_MAX, editorDays, endAfter, fromEditorTime,
  sortSchedule, stagesOf, toEditorTime, type LineupEntry, type ScheduleItem, type ScheduleKind,
} from '@/lib/companion/schedule'
import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'

/*
 * The timetable editor (FT-0171), open to every member since the members-edit-times change (MIG-082): the owner cannot be at
 * every show. Only what the organizer published belongs here: every field but the type,
 * the name and the start is optional, and a show may have no timetable at all. Times are entered in the show time zone; an
 * end at or before its start is the next day. Saving sends the whole list with the ids it loaded, so the server keeps the
 * ids (and members' plans) of edited entries and never deletes an entry someone else added meanwhile.
 */

interface Row {
  key: string
  id?: string
  kind: ScheduleKind
  entryId: string
  label: string
  stage: string
  day: string
  start: string
  end: string
}

let counter = 0
const newKey = () => `row-${++counter}`

function toRow(item: ScheduleItem): Row {
  const start = toEditorTime(item.starts_at)
  return {
    key: item.id, id: item.id, kind: item.kind, entryId: item.entry_id ?? '', label: item.label, stage: item.stage ?? '',
    day: start.day, start: start.time, end: item.ends_at ? toEditorTime(item.ends_at).time : '',
  }
}

export function ScheduleEditorDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  showId: string
  showTitle: string
  showStart: string
  lineup: readonly LineupEntry[]
  items: readonly ScheduleItem[]
  onSaved: () => void
}) {
  // Remounted on every opening, so the form always starts from the stored timetable.
  return props.open ? <ScheduleEditor {...props} /> : null
}

function ScheduleEditor({ open, onOpenChange, showId: openedShowId, showTitle, showStart, lineup, items, onSaved }: Parameters<typeof ScheduleEditorDialog>[0]) {
  const stageListId = useId()
  // Fixed when the editor opens: a reload or a day change behind the dialog never makes it save to another show or delete
  // entries it did not load (another member's additions are kept by the server).
  const [showId] = useState(openedShowId)
  const [knownIds] = useState(() => items.map((item) => item.id))
  const days = editorDays(showStart)
  const showDayValue = days[1]
  const [rows, setRows] = useState<Row[]>(() => sortSchedule(items).map(toRow))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const stages = stagesOf(rows.map((row) => ({ kind: row.kind, starts_at: fromEditorTime(row.day, row.start) ?? showStart, stage: row.stage.trim() || null, label: row.label })))
  const unplacedEntries = lineup.filter((entry) => !rows.some((row) => row.entryId === entry.id))

  const update = (key: string, change: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)))
  const add = (kind: ScheduleKind) => {
    const entry = kind === 'set' ? unplacedEntries[0] : undefined
    setRows((current) => [...current, {
      key: newKey(), kind, entryId: entry?.id ?? '', label: kind === 'doors' ? 'Doors' : entry?.billed_name ?? '', stage: current.at(-1)?.stage ?? '',
      day: current.at(-1)?.day ?? showDayValue, start: '', end: '',
    }])
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (rows.length > SCHEDULE_MAX_ITEMS) return setError(`A schedule can list at most ${SCHEDULE_MAX_ITEMS} entries.`)
    const payload = []
    for (const [index, row] of rows.entries()) {
      const number = `Entry ${index + 1}`
      const label = row.label.trim()
      if (!label) return setError(`${number}: give it a name.`)
      const startsAt = fromEditorTime(row.day, row.start)
      if (!startsAt) return setError(`${number} (${label}): enter its start time.`)
      const endsAt = row.end ? endAfter(startsAt, row.day, row.end) : null
      if (row.end && !endsAt) return setError(`${number} (${label}): the end time is not valid.`)
      payload.push({
        ...(row.id ? { id: row.id } : {}), kind: row.kind, label, entry_id: row.kind === 'set' && row.entryId ? row.entryId : null,
        stage: row.stage.trim() || null, starts_at: startsAt, ends_at: endsAt,
      })
    }
    setSaving(true)
    try {
      const response = await fetch(`/api/shows/${showId}/schedule`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: payload, known_ids: knownIds }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save the schedule.')
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the schedule.')
    } finally {
      setSaving(false)
    }
  }

  const dayLabel = (day: string) => {
    const label = formatInTimeZone(`${day}T12:00:00Z`, SHOW_TIME_ZONE, 'EEE, MMM d')
    return day === showDayValue ? `${label} (show day)` : label
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogContent size="complex" busy={saving}>
        <DialogHeader>
          <DialogTitle>Edit schedule</DialogTitle>
          <DialogDescription>
            Times for {showTitle}, in Eastern time. Everyone in the group sees them, and any member can change them later, so
            add only what the organizer has published. An end at or before the start is the next morning.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="contents" noValidate>
          <DialogBody>
            <datalist id={stageListId}>{stages.map((stage) => <option key={stage} value={stage} />)}</datalist>
            {rows.length === 0 && <p className="text-sm text-muted-foreground">No entries yet. Add the doors time or a set.</p>}
            <ol className="grid gap-3">
              {rows.map((row, index) => (
                <li key={row.key}>
                  <fieldset className="companion-editor-row">
                    <legend className="sr-only">Entry {index + 1}{row.label ? `: ${row.label}` : ''}</legend>
                    <Field label="Type">
                      <NativeSelect value={row.kind} onChange={(event) => {
                        const kind = event.target.value as ScheduleKind
                        update(row.key, { kind, entryId: kind === 'set' ? row.entryId : '', label: kind === 'doors' && !row.label ? 'Doors' : row.label })
                      }}>
                        {(Object.keys(SCHEDULE_KIND_LABELS) as ScheduleKind[]).map((kind) => <option key={kind} value={kind}>{SCHEDULE_KIND_LABELS[kind]}</option>)}
                      </NativeSelect>
                    </Field>
                    {row.kind === 'set' && lineup.length > 0 && (
                      <Field label="Artist">
                        <NativeSelect value={row.entryId} onChange={(event) => {
                          const entry = lineup.find((candidate) => candidate.id === event.target.value)
                          update(row.key, { entryId: event.target.value, label: entry ? entry.billed_name : row.label })
                        }}>
                          <option value="">Not on the lineup</option>
                          {lineup.map((entry) => <option key={entry.id} value={entry.id}>{entry.billed_name}</option>)}
                        </NativeSelect>
                      </Field>
                    )}
                    <Field label="Name" required>
                      <Input value={row.label} maxLength={SCHEDULE_LABEL_MAX} onChange={(event) => update(row.key, { label: event.target.value })}
                        placeholder={row.kind === 'set' ? 'Artist or act' : row.kind === 'doors' ? 'Doors' : 'Last entry, curfew…'} />
                    </Field>
                    <Field label="Stage">
                      <Input value={row.stage} maxLength={SCHEDULE_STAGE_MAX} list={stageListId} placeholder="Optional"
                        onChange={(event) => update(row.key, { stage: event.target.value })} />
                    </Field>
                    <Field label="Day">
                      <NativeSelect value={row.day} onChange={(event) => update(row.key, { day: event.target.value })}>
                        {days.map((day) => <option key={day} value={day}>{dayLabel(day)}</option>)}
                      </NativeSelect>
                    </Field>
                    <div className="companion-editor-times">
                      <Field label="Starts" required>
                        <Input type="time" value={row.start} onChange={(event) => update(row.key, { start: event.target.value })} />
                      </Field>
                      <Field label="Ends">
                        <Input type="time" value={row.end} onChange={(event) => update(row.key, { end: event.target.value })} />
                      </Field>
                    </div>
                    <IconButton label={`Remove entry ${index + 1}${row.label ? ` (${row.label})` : ''}`} className="companion-editor-remove"
                      onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))}>
                      <Trash2 aria-hidden="true" />
                    </IconButton>
                  </fieldset>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => add('set')}><Mic aria-hidden="true" />Add set</Button>
              <Button type="button" variant="outline" onClick={() => add('doors')} disabled={rows.some((row) => row.kind === 'doors')}><DoorOpen aria-hidden="true" />Add doors</Button>
              <Button type="button" variant="ghost" onClick={() => add('other')}><Plus aria-hidden="true" />Add other</Button>
            </div>
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" loading={saving}>Save schedule</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
