'use client'

import { useId, useState } from 'react'
import { ChevronDown, DoorOpen, Mic, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import {
  SCHEDULE_KIND_LABELS, SCHEDULE_LABEL_MAX, SCHEDULE_MAX_ITEMS, SCHEDULE_STAGE_MAX, clockOf, editorDays, stagesOf, toEditorTime,
  type LineupEntry, type ScheduleItem, type ScheduleKind,
} from '@/lib/companion/schedule'
import {
  blankSet, dayForClock, dayNote, doorsStart, isEmptyRow, lengthText, lineupMatch, newRowKey, openingRows, unplacedArtists, rowInstants, rowMinutes, rowWarnings, suggestedStart,
  type EditorRow,
} from '@/lib/companion/schedule-editor'
import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'

/*
 * The timetable editor (FT-0171), open to every member since the members-edit-times change (MIG-082): the owner cannot be at
 * every show. V2.1.3 (FT-0330) makes it quick to fill in at home: it opens with one row for every lineup artist (opener first), each
 * row is a name and two times, the day follows the time (12:30 AM is the next morning) and the type, stage, day and artist live under
 * "More", the length is shown (never chosen) so a slip stands out, and a row left empty is simply not saved, so a partial timetable is
 * fine. Times are exact to the minute, entered in the show time zone. Saving sends the whole list with the ids it loaded, so the
 * server keeps the ids (and members' plans) of edited entries and never deletes an entry someone else added meanwhile.
 */

export function ScheduleEditorDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  showId: string
  showTitle: string
  showStart: string
  lineup: readonly LineupEntry[]
  items: readonly ScheduleItem[]
  /** A festival day: the stage is shown on every row, not tucked under More. */
  festival?: boolean
  onSaved: () => void
}) {
  // Remounted on every opening, so the form always starts from the stored timetable.
  return props.open ? <ScheduleEditor {...props} /> : null
}

function ScheduleEditor({ open, onOpenChange, showId: openedShowId, showTitle, showStart, lineup, items, festival = false, onSaved }: Parameters<typeof ScheduleEditorDialog>[0]) {
  const stageListId = useId()
  const artistListId = useId()
  // Fixed when the editor opens: a reload or a day change behind the dialog never makes it save to another show or delete
  // entries it did not load (another member's additions are kept by the server).
  const [showId] = useState(openedShowId)
  const [knownIds] = useState(() => items.map((item) => item.id))
  const days = editorDays(showStart)
  const [rows, setRows] = useState<EditorRow[]>(() => openingRows(items, showStart))
  const [more, setMore] = useState<ReadonlySet<string>>(() => new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // The row just added gets the keyboard, so adding an act is: Add set, type its name, set its times.
  const [freshKey, setFreshKey] = useState<string | null>(null)
  const warnings = rowWarnings(rows)
  const stages = stagesOf(rows.map((row) => ({ kind: row.kind, starts_at: rowInstants(row).start ?? showStart, stage: row.stage.trim() || null, label: row.label })))

  /** A name typed: it keeps the row's artist link unless it now names another lineup artist exactly. */
  const setName = (row: EditorRow, label: string) => {
    const match = row.kind === 'set' ? lineupMatch(lineup, rows, row.key, label) : null
    update(row.key, { label, ...(match ? { entryId: match.id } : {}) })
  }
  const update = (key: string, change: Partial<EditorRow>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)))
  /** A start typed or picked: the day follows it unless the member chose a day for this row. */
  const setStart = (row: EditorRow, start: string) => update(row.key, { start, ...(row.dayAuto ? { day: dayForClock(showStart, start) ?? row.day } : {}) })
  const toggleMore = (key: string) => setMore((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next })
  const add = (kind: ScheduleKind) => {
    const doors = kind === 'doors' ? doorsStart(showStart) : null
    const key = newRowKey()
    setFreshKey(kind === 'doors' ? null : key)
    setRows((current) => [...current, {
      ...blankSet(showStart), key, kind, label: kind === 'doors' ? 'Doors' : '', stage: current.at(-1)?.stage ?? '',
      day: doors?.day ?? days[1], start: doors?.clock ?? '', dayAuto: !doors,
    }])
  }

  const artistChoices = unplacedArtists(lineup, rows)

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    const saved = rows.filter((row) => !isEmptyRow(row))
    if (saved.length > SCHEDULE_MAX_ITEMS) return setError(`A schedule can list at most ${SCHEDULE_MAX_ITEMS} entries.`)
    const payload = []
    for (const row of saved) {
      const label = row.label.trim()
      const who = label || 'An entry'
      if (!label) return setError(`${who}: give it a name.`)
      const { start, end } = rowInstants(row)
      if (!start) return setError(`${label}: enter its start time, or remove it.`)
      if (row.end && !end) return setError(`${label}: the end time is not valid.`)
      payload.push({
        ...(row.id ? { id: row.id } : {}), kind: row.kind, label, entry_id: row.kind === 'set' && row.entryId ? row.entryId : null,
        stage: row.stage.trim() || null, starts_at: start, ends_at: end,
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
    return day === days[1] ? `${label} (show day)` : label
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogContent size="complex" busy={saving}>
        <DialogHeader>
          <DialogTitle>Edit schedule</DialogTitle>
          <DialogDescription>
            Set times for {showTitle}, Eastern time, to the minute. Add the acts in running order, top to bottom. Everyone in the group sees them.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="contents" noValidate>
          <DialogBody>
            <datalist id={artistListId}>{lineup.map((entry) => <option key={entry.id} value={entry.billed_name} />)}</datalist>
            <datalist id={stageListId}>{stages.map((stage) => <option key={stage} value={stage} />)}</datalist>
            {rows.length === 0 && <p className="text-sm text-muted-foreground">No entries yet. Add the doors time or a set.</p>}
            <ol className="companion-editor-list">
              {rows.map((row, index) => {
                const title = row.label
                const minutes = rowMinutes(row)
                const note = dayNote(showStart, row.day)
                const endInstant = rowInstants(row).end
                const endsNextDay = endInstant !== null && toEditorTime(endInstant).day !== row.day
                const suggestion = !row.start ? suggestedStart(rows, index) : null
                const rowWarningList = warnings.get(row.key) ?? []
                const opened = more.has(row.key)
                const detailsId = `${row.key}-more`
                const stageField = (
                  <Field label="Stage">
                    <Input value={row.stage} maxLength={SCHEDULE_STAGE_MAX} list={stageListId} placeholder="Optional"
                      onChange={(event) => update(row.key, { stage: event.target.value })} />
                  </Field>
                )
                return (
                  <li key={row.key}>
                    <fieldset className="companion-editor-card" data-empty={isEmptyRow(row) ? '' : undefined}>
                      <legend className="sr-only">Entry {index + 1}{title ? `: ${title}` : ''}</legend>
                      <div className="companion-editor-head">
                        {row.kind === 'doors' ? (
                          <p className="companion-editor-title">{title || SCHEDULE_KIND_LABELS[row.kind]}</p>
                        ) : (
                          <Field label="Name" hideLabel>
                            <Input value={row.label} maxLength={SCHEDULE_LABEL_MAX} aria-label={`Name of entry ${index + 1}`} list={row.kind === 'set' ? artistListId : undefined}
                              autoFocus={row.key === freshKey} className="companion-editor-name" onChange={(event) => setName(row, event.target.value)}
                              placeholder={row.kind === 'set' ? 'Artist or act' : 'Last entry, curfew…'} />
                          </Field>
                        )}
                        <IconButton label={`Remove entry ${index + 1}${title ? ` (${title})` : ''}`} className="companion-editor-remove"
                          onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))}>
                          <Trash2 aria-hidden="true" />
                        </IconButton>
                      </div>
                      {row.kind === 'set' && !row.label.trim() && artistChoices.length > 0 && (
                        <div className="companion-editor-artists" role="group" aria-label="Lineup artists">
                          {artistChoices.map((entry) => (
                            <button key={entry.id} type="button" className="companion-editor-artist" onClick={() => update(row.key, { label: entry.billed_name, entryId: entry.id })}>
                              {entry.billed_name}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="companion-editor-times">
                        <Field label="Starts">
                          <Input type="time" value={row.start} onChange={(event) => setStart(row, event.target.value)} />
                        </Field>
                        <Field label="Ends">
                          <Input type="time" value={row.end} onChange={(event) => update(row.key, { end: event.target.value })} />
                        </Field>
                      </div>
                      {(minutes !== null || note || suggestion) && (
                        <p className="companion-editor-facts">
                          {suggestion && (
                            <button type="button" className="companion-editor-suggest"
                              onClick={() => update(row.key, { start: suggestion.clock, ...(row.dayAuto ? { day: suggestion.day } : {}) })}>
                              Start when the last one ends, {clockOf(rowInstants({ day: suggestion.day, start: suggestion.clock, end: '' }).start ?? showStart)}
                            </button>
                          )}
                          {minutes !== null && <span>{lengthText(minutes)}</span>}
                          {note && row.start && <span>{note}</span>}
                          {!note && endsNextDay && <span>Ends next day</span>}
                        </p>
                      )}
                      {rowWarningList.map((text) => <p key={text} className="companion-editor-warning" role="status"><TriangleAlert aria-hidden="true" />{text}</p>)}
                      {festival && row.kind !== 'doors' && stageField}
                      <button type="button" className="companion-editor-more" aria-expanded={opened} aria-controls={detailsId} onClick={() => toggleMore(row.key)}>
                        More<ChevronDown aria-hidden="true" />
                      </button>
                      {opened && (
                        <div id={detailsId} className="companion-editor-extra">
                          {row.kind !== 'doors' && (
                            <Field label="Type">
                              <NativeSelect value={row.kind} onChange={(event) => {
                                const kind = event.target.value as ScheduleKind
                                update(row.key, { kind, entryId: kind === 'set' ? row.entryId : '', label: kind === 'doors' && !row.label ? 'Doors' : row.label })
                              }}>
                                {(Object.keys(SCHEDULE_KIND_LABELS) as ScheduleKind[]).map((kind) => <option key={kind} value={kind}>{SCHEDULE_KIND_LABELS[kind]}</option>)}
                              </NativeSelect>
                            </Field>
                          )}
                          {!festival && stageField}
                          <Field label="Day" description="Follows the start time unless you choose one.">
                            <NativeSelect value={row.day} onChange={(event) => update(row.key, { day: event.target.value, dayAuto: false })}>
                              {days.map((day) => <option key={day} value={day}>{dayLabel(day)}</option>)}
                            </NativeSelect>
                          </Field>
                        </div>
                      )}
                    </fieldset>
                  </li>
                )
              })}
            </ol>
            <div className="companion-editor-add">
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
