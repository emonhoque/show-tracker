'use client'

import { useMemo, useRef, useState } from 'react'
import { formatInTimeZone } from 'date-fns-tz'
import { FileUp, TriangleAlert } from 'lucide-react'
import { ValueChange } from '@/components/import-export/ValueChange'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { CopyButton } from '@/components/ui/copy-button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogSection, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { Disclosure } from '@/components/ui/disclosure'
import { CheckboxField, Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { useToast } from '@/components/ui/toast'
import { SCHEDULE_MAX_ITEMS, type ScheduleItem } from '@/lib/companion/schedule'
import { entriesFor, entryOf, festivalStages, noChoices, overLimit, planImport, sameEntries, setWords, stageClashes, type ImportDay, type ImportRow, type RowAction, type RowChoice } from '@/lib/companion/timetable-import'
import { TIMETABLE_MAX_CHARS, readTimetable } from '@/lib/companion/timetable-text'
import { failureText } from '@/lib/failure-text'
import { looseKey } from '@/lib/loose-key'
import { zoneOfShow } from '@/lib/show-calendar'
import './timetable-import.css'

/*
 * Import a festival timetable into the days the festival has (FT-0174, FT-0332), for administrators. Paste or open it, see what it would do to
 * each day beside what is there, choose, save. The rules are lib/companion/timetable-text.ts (reading) and timetable-import.ts (matching).
 *
 * Saving is the timetable editor's own route, day by day, with only the approved new and changed entries: it removes nothing, and it reads each
 * day once more first, so a time somebody changed during the review is shown and never overwritten unseen. Shows with their lineups are created
 * by the Bulk Importer; this neither creates a day nor an artist, and it is not part of Import & Export.
 */

const EXAMPLE = `Friday
Main Stage
9:00 PM - 10:15 PM Artist
10:15 PM - 11:30 PM Artist b2b Artist (Sunset set)`

/** For whichever tool the administrator uses to turn a poster into text. */
const INSTRUCTIONS = `Turn the attached festival timetable into CSV with exactly these columns:
day,stage,act,start,end,label
- day: the festival day the set belongs to, as YYYY-MM-DD. A set after midnight stays with the evening it belongs to.
- act: the name exactly as printed. Write back-to-back sets as "Artist b2b Artist".
- start and end: 24-hour time, HH:MM. Leave end empty when it is not printed.
- label: only the name of a special set, for example "Sunset set".
Do not guess or add anything that is not printed. Put a text with a comma in quotation marks. Answer with the CSV only.`

const ACTIONS: ReadonlyArray<{ value: RowAction; label: string }> = [
  { value: 'skip', label: 'Keep it as it is' }, { value: 'save', label: 'Replace it with the time in the text' }, { value: 'add', label: 'Keep it and add another set' },
]
const BY_NAME = 'name'
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function TimetableImportDialog({ festival, days: given, openDay, onClose, onSaved }: {
  festival: string
  days: readonly ImportDay[]
  /** The day the page shows: proposed for sets written without one. */
  openDay: string
  onClose: () => void
  /** Something was saved: the page reads the festival again. */
  onSaved: () => void
}) {
  const { showToast } = useToast()
  // Fixed when the dialog opens. A day read again while saving replaces its entries here.
  const [days, setDays] = useState(given)
  const [text, setText] = useState('')
  const [read, setRead] = useState<ReturnType<typeof readTimetable> | null>(null)
  const [choices, setChoices] = useState(noChoices)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const stages = useMemo(() => festivalStages(days), [days])
  const plan = useMemo(() => (read ? planImport(read.sets, days, choices) : null), [read, days, choices])
  const saveCount = plan ? plan.rows.filter((row) => entryOf(row)).length : 0
  const undecided = plan ? plan.rows.filter((row) => row.status === 'choose').length : 0
  const dayName = (day: ImportDay) => formatInTimeZone(day.start, zoneOfShow(day.zone), 'EEE, MMM d')
  const full = plan ? days.find((day) => overLimit(plan, day)) : undefined

  const review = () => {
    const found = readTimetable(text, stages)
    if (!found.sets.length) return setError(found.problems.length ? `No set was found. Line ${found.problems[0].line}: ${found.problems[0].message}` : 'Paste the timetable first.')
    setError('')
    setChoices({ ...noChoices, day: found.sets.some((set) => !set.day && !set.startDate) ? openDay : null })
    setRead(found)
  }
  const open = async (chosen: File | undefined) => {
    if (!chosen) return
    if (chosen.size > TIMETABLE_MAX_CHARS) return setError('This file is too large for a timetable.')
    try { setText(await chosen.text()); setError('') } catch { setError('This file could not be read.') }
  }
  const choose = (row: ImportRow, change: RowChoice) => setChoices((current) => ({ ...current, rows: { ...current.rows, [row.key]: { ...current.rows[row.key], ...change } } }))
  const close = () => { if (saving) return; if (text.trim()) setDiscardOpen(true); else onClose() }

  const save = async () => {
    if (!plan || saving) return
    setSaving(true)
    setError('')
    const saved: string[] = []
    let sets = 0
    let current = days
    try {
      for (const day of days) {
        const entries = entriesFor(plan, day.showId)
        if (!entries.length) continue
        const reading = await fetch(`/api/shows/${day.showId}/schedule`, { cache: 'no-store' })
        if (!reading.ok) throw new Error(`Could not read the times of ${dayName(day)}.`)
        const { items } = await reading.json() as { items: Array<Omit<ScheduleItem, 'show_id'>> }
        const withNow = (entriesNow: typeof items) => current.map((other) => (other.showId === day.showId ? { ...other, schedule: entriesNow.map((item) => ({ ...item, show_id: day.showId })) } : other))
        if (!sameEntries(day.schedule, items)) {
          current = withNow(items)
          throw new Error(`The times of ${dayName(day)} changed during the review. They are read again: check that day, then save.`)
        }
        // No known ids: the route then removes nothing. Entries that are not sent stay as they are.
        const response = await fetch(`/api/shows/${day.showId}/schedule`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: entries, known_ids: [], opened: { items: items.map((item) => ({ id: item.id, stage: item.stage })), stages: festivalStages(current) } }) })
        const body = await response.json().catch(() => ({})) as { error?: string }
        if (!response.ok) throw new Error(`${dayName(day)}: ${body.error || 'the times could not be saved.'}`)
        saved.push(dayName(day))
        sets += entries.length
        // Read back, so that trying again after a later day failed recognizes these as there already.
        const after = await fetch(`/api/shows/${day.showId}/schedule`, { cache: 'no-store' }).catch(() => null)
        if (after?.ok) current = withNow((await after.json() as { items: typeof items }).items)
      }
      onSaved()
      showToast({ title: `${count(sets, 'set')} saved`, description: saved.join(', '), type: 'success' })
      onClose()
    } catch (caught) {
      setDays(current)
      setError(`${saved.length ? `Saved: ${saved.join(', ')}. ` : ''}${failureText(caught, 'The times could not be saved.')}`)
      if (saved.length) onSaved()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next) close() }}>
      <DialogContent size="complex" busy={saving} onOpenAutoFocus={focusDialogTitle}>
        <DialogHeader>
          <DialogTitle tabIndex={-1}>{plan ? 'Review the timetable' : 'Import set times'}</DialogTitle>
          <DialogDescription>
            {plan ? `${count(read!.sets.length, 'set')} read for ${festival}. A ticked set is saved. A set that is there with other times stays as it is until you choose something else under it. Nothing is removed.`
              : `For the days ${festival} already has. You see what changes before anything is saved.`}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!plan ? (
            <>
              <Field label="Timetable" description="Paste it as text or a table. A line for the day, a line for the stage, then a time and an act on each line.">
                <Textarea rows={12} value={text} maxLength={TIMETABLE_MAX_CHARS} placeholder={EXAMPLE} spellCheck={false} onChange={(event) => { setText(event.target.value); setError('') }} />
              </Field>
              <div className="timetable-import-tools">
                <input ref={file} type="file" accept=".csv,.tsv,.txt,.json,text/csv,text/plain,application/json" hidden aria-label="Timetable file"
                  onChange={(event) => { const [chosen] = event.target.files ?? []; void open(chosen); event.target.value = '' }} />
                <Button type="button" variant="outline" onClick={() => file.current?.click()}><FileUp aria-hidden="true" />Open a file</Button>
                <CopyButton text={INSTRUCTIONS} what="Instructions">Copy instructions for an AI tool</CopyButton>
              </div>
              <p className="timetable-import-note">Have only a picture? Give it to an AI tool with the instructions, then paste its answer here.</p>
            </>
          ) : (
            <>
              {(plan.withoutDay > 0 || (choices.day !== null && days.length > 1)) && (
                <Field label="Day of the sets written without one">
                  <NativeSelect value={choices.day ?? ''} onChange={(event) => setChoices({ ...choices, day: event.target.value || null })}>
                    <option value="">Leave them out</option>
                    {days.map((day) => <option key={day.showId} value={day.showId}>{dayName(day)}</option>)}
                  </NativeSelect>
                </Field>
              )}
              {stages.length > 0 && plan.newStages.length + Object.keys(choices.stages).length > 0 && (
                <DialogSection title="Stages this festival does not have yet">
                  {[...plan.newStages, ...Object.keys(choices.stages)].map((stage) => (
                    <Field key={looseKey(stage)} label={`“${stage}” is`}>
                      <NativeSelect value={choices.stages[looseKey(stage)] ?? ''} onChange={(event) => {
                        const next = { ...choices.stages }
                        if (event.target.value) next[looseKey(stage)] = event.target.value
                        else delete next[looseKey(stage)]
                        setChoices({ ...choices, stages: next })
                      }}>
                        <option value="">a new stage</option>
                        {stages.map((name) => <option key={name} value={name}>{name}</option>)}
                      </NativeSelect>
                    </Field>
                  ))}
                </DialogSection>
              )}
              {read!.problems.length + plan.unplaced.length > 0 && (
                <Alert tone="warning">
                  <p>{count(read!.problems.length + plan.unplaced.length, 'line')} not used. Go back to correct the text.</p>
                  <ul className="timetable-import-lines">
                    {[...read!.problems, ...plan.unplaced.map(({ written, message }) => ({ line: written.line, text: written.act, message }))].sort((a, b) => a.line - b.line)
                      .map((problem) => <li key={`${problem.line}-${problem.message}`}>Line {problem.line}{problem.text ? `, “${problem.text}”` : ''}: {problem.message}</li>)}
                  </ul>
                </Alert>
              )}
              {days.map((day) => {
                const rows = plan.rows.filter((row) => row.showId === day.showId)
                if (!rows.length) return null
                const clashes = stageClashes(plan, day)
                const there = rows.filter((row) => row.status === 'same')
                const kept = day.schedule.length - rows.filter((row) => row.item).length
                return (
                  <DialogSection key={day.showId} title={dayName(day)}>
                    <ul className="timetable-import-rows">
                      {rows.filter((row) => row.status !== 'same').map((row) => (
                        <ImportLine key={row.key} row={row} day={day} clash={clashes.get(row.key)} disabled={saving} onChoose={(change) => choose(row, change)} linkChoice={choices.rows[row.key]?.link} />
                      ))}
                    </ul>
                    {there.length > 0 && (
                      <Disclosure title={`${count(there.length, 'set')} already there`}>
                        <ul className="timetable-import-lines">{there.map((row) => <li key={row.key}>{row.item!.label}, {setWords(row.item!, day)}</li>)}</ul>
                      </Disclosure>
                    )}
                    {kept > 0 && <p className="timetable-import-note">{count(kept, 'other entry', 'other entries')} of this day {kept === 1 ? 'is' : 'are'} not in the text and {kept === 1 ? 'stays' : 'stay'}.</p>}
                  </DialogSection>
                )
              })}
            </>
          )}
        </DialogBody>
        <DialogFooter error={error || (full && `${dayName(full)} would have more than ${SCHEDULE_MAX_ITEMS} entries.`) || undefined}>
          {plan ? (
            <>
              <Button type="button" variant="outline" disabled={saving} onClick={() => { setRead(null); setError('') }}>Back to the text</Button>
              <Button type="button" loading={saving} disabled={saveCount === 0 || Boolean(full)} onClick={() => void save()}>
                {saving ? 'Saving…' : saveCount ? `Save ${count(saveCount, 'set')}` : undecided ? 'Choose the acts first' : 'Nothing to save'}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={close}>Cancel</Button>
              <Button type="button" onClick={review} disabled={!text.trim()}>Review</Button>
            </>
          )}
        </DialogFooter>
        <DiscardConfirmDialog open={discardOpen} unsaved={text.trim() !== ''} onOpenChange={setDiscardOpen} subject="timetable" onDiscard={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function ImportLine({ row, day, clash, disabled, linkChoice, onChoose }: {
  row: ImportRow
  day: ImportDay
  clash: string | undefined
  disabled: boolean
  linkChoice: string | undefined
  onChoose: (change: RowChoice) => void
}) {
  const words = setWords(row, day)
  const written = looseKey(row.written.act) !== looseKey(row.label) && !looseKey(row.label).startsWith(looseKey(row.written.act)) ? `Written “${row.written.act}”.` : ''
  const saved = row.item && entryOf({ ...row, action: 'save' })
  const notes = [...row.notes, ...(written ? [written] : []), ...(clash ? [clash] : [])]
  return (
    <li className="timetable-import-row" data-status={row.status}>
      {row.status === 'change' ? (
        <>
          <p className="timetable-import-name">{row.item!.label}</p>
          <div className="timetable-import-change"><ValueChange from={setWords(row.item!, day)} to={setWords(saved!, day)} /></div>
          <Field label={`What to do with ${row.item!.label}`} hideLabel>
            <NativeSelect value={row.action} data-chosen={row.action === 'skip' ? undefined : ''} disabled={disabled} onChange={(event) => onChoose({ action: event.target.value as RowAction })}>
              {ACTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect>
          </Field>
        </>
      ) : row.status === 'choose' ? (
        <><p className="timetable-import-name">{row.written.act}</p><p className="timetable-import-change">{words}</p></>
      ) : (
        <CheckboxField label={row.item?.label ?? row.label} disabled={disabled} checked={row.action !== 'skip'}
          description={row.status === 'fill' ? `Is there already. Adds what is missing: ${setWords(saved!, day)}` : words}
          onChange={(event) => onChoose({ action: !event.target.checked ? 'skip' : row.status === 'duplicate' ? 'add' : 'save' })} />
      )}
      {row.options.length > 0 && (
        <Field label="Who is it?">
          <NativeSelect value={linkChoice === '' ? BY_NAME : linkChoice ?? ''} disabled={disabled} onChange={(event) => onChoose({ link: event.target.value === BY_NAME ? '' : event.target.value })}>
            <option value="" disabled>Choose</option>
            {row.options.map((option) => <option key={option.key} value={option.key}>{option.text}, on the lineup</option>)}
            <option value={BY_NAME}>Someone else: save by name only</option>
          </NativeSelect>
        </Field>
      )}
      {notes.length > 0 && <p className="timetable-import-warning"><TriangleAlert aria-hidden="true" /><span>{notes.join(' ')}</span></p>}
    </li>
  )
}
