'use client'

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDownUp, ChevronDown, DoorOpen, Info, ListPlus, Mic, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog, DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { JoinText, LineupPicker, StageField, stageNamed } from '@/components/companion/ScheduleEditorParts'
import {
  SCHEDULE_KIND_LABELS, SCHEDULE_LABEL_MAX, SCHEDULE_MAX_ITEMS, SCHEDULE_STAGE_MAX, clockOf, editorDays, lengthText, stagesOf, toEditorTime,
  type LineupEntry, type ScheduleItem, type ScheduleKind,
} from '@/lib/companion/schedule'
import {
  blankSet, dayForClock, dayNote, doorsStart, followers, isEmptyRow, lineupActs, lineupMatch, newRowKey, noteRename, openingRows, renamedDays, rowInstants, rowMinutes, rowNotes, shiftRow, strayLink,
  suggestedStart, unplacedActs, type EditorRow, type LineupAct, type StageDay, type StageRename,
} from '@/lib/companion/schedule-editor'
import { formatInTimeZone } from 'date-fns-tz'
import { failureText } from '@/lib/failure-text'
import { zoneName } from '@/lib/time'

/*
 * The timetable editor (FT-0171), open to every member since the members-edit-times change (MIG-082): the owner cannot be at
 * every show. V2.1.3 (FT-0330) makes it quick to fill in at home: it opens with one row for every lineup artist (opener first), each
 * row is a name and two times, the day follows the time (12:30 AM is the next morning) and the type, stage, day and artist live under
 * "More", the length is shown (never chosen) so a slip stands out, and a row left empty is simply not saved, so a partial timetable is
 * fine. Times are exact to the minute, entered as the venue's clock. Saving sends the whole list with the ids it loaded, so the
 * server keeps the ids (and members' plans) of edited entries and never deletes an entry someone else added meanwhile.
 *
 * Two arrangements of the same fields (FT-0366). A phone or tablet has one card per entry. From 900px the entries are the rows of one
 * table (act, starts, ends, length, stage) under a single header, for typing a whole timetable from a poster: Tab goes along the row,
 * Enter goes to the next act and adds one after the last. The stage choice stays above the scrolling rows and Add set below them.
 *
 * A festival day has a hundred sets on six stages, so what repeats is offered instead of typed: the festival's stages (also those only
 * its other days have so far), the lineup's acts one press each onto the open stage, a back-to-back or labelled set as the one act it
 * is, and, when a start is changed, the end and the stage's later sets to go with it. Sets at the same time are pointed out, not refused.
 */

/** Names offered on a blank row; a longer lineup is added from the searchable list (LineupPicker). */
const NAMES_ON_A_ROW = 12

/** Room for the table: not a phone on its side. */
const WIDE = '(min-width: 900px) and (min-height: 520px)'
const subscribeWide = (change: () => void) => {
  const media = window.matchMedia(WIDE)
  media.addEventListener('change', change)
  return () => media.removeEventListener('change', change)
}
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false)

export function ScheduleEditorDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  showId: string
  showTitle: string
  showStart: string
  /** The venue's time zone, null when it has none (then Eastern). */
  zone: string | null | undefined
  lineup: readonly LineupEntry[]
  items: readonly ScheduleItem[]
  /** A festival day: the stage is shown on every row, not tucked under More. */
  festival?: boolean
  /** The other days of the same festival edition: their stages are offered here, and a renamed stage is renamed on them too. */
  otherDays?: readonly StageDay[]
  onSaved: () => void
}) {
  // Remounted on every opening, so the form always starts from the stored timetable.
  return props.open ? <ScheduleEditor {...props} /> : null
}

function ScheduleEditor({ open, onOpenChange, showId: openedShowId, showTitle, showStart, zone, lineup, items, festival = false, otherDays = [], onSaved }: Parameters<typeof ScheduleEditorDialog>[0]) {
  const stageListId = useId()
  const artistListId = useId()
  // Fixed when the editor opens: a reload or a day change behind the dialog never makes it save to another show or delete
  // entries it did not load (another member's additions are kept by the server).
  const [showId] = useState(openedShowId)
  const [knownIds] = useState(() => items.map((item) => item.id))
  const days = editorDays(showStart, zone)
  const [rows, setRows] = useState<EditorRow[]>(() => openingRows(items, showStart, zone))
  const [more, setMore] = useState<ReadonlySet<string>>(() => new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  /** Something changed behind this editor: what is typed cannot be saved any more, so reloading is offered beside the message. */
  const [outdated, setOutdated] = useState(false)
  /** The field that stopped the last save: it is marked, and the keyboard goes there. */
  const [faulty, setFaulty] = useState<{ key: string; field: 'name' | 'start' | 'end' } | null>(null)
  const wide = useWide()
  // Compared by what would be saved, so opening More or adding an empty row is not a change.
  const [renames, setRenames] = useState<readonly StageRename[]>([])
  const written = JSON.stringify([renames, rows.filter((row) => !isEmptyRow(row)).map(({ id, kind, label, entryId, stage, day, start, end }) => [id, kind, label, entryId, stage, day, start, end])])
  const [opened] = useState(written)
  const [discardOpen, setDiscardOpen] = useState(false)
  const close = () => { if (written !== opened) setDiscardOpen(true); else onOpenChange(false) }
  const list = useRef<HTMLOListElement>(null)
  // The row just added gets the keyboard, so adding an act is: Add set, type its name, set its times.
  const [freshKey, setFreshKey] = useState<string | null>(null)
  /** The rows as they were stored, to tell what a changed start leaves behind. */
  const [savedRows] = useState<ReadonlyMap<string, EditorRow>>(() => new Map(rows.filter((row) => row.id).map((row) => [row.key, row])))
  const notes = rowNotes(rows, zone, festival)
  const acts = lineupActs(lineup)
  const [picking, setPicking] = useState(false)
  const stages = stagesOf(rows.map((row) => ({ kind: row.kind, starts_at: rowInstants(row, zone).start ?? showStart, stage: row.stage.trim() || null, label: row.label })))
  /** The edition's other days as they will be: a stage renamed here has its new name there too (MIG-147). */
  const [storedDays] = useState(otherDays)
  const festivalDays = renamedDays(storedDays, renames)
  const festivalStages = stagesOf(festivalDays.flatMap((day) => day.schedule))
  // A festival day can be filled in one stage at a time: pick a stage, add its sets (they take that stage), and the Stage field and the
  // suggested start both follow it. A stage named here exists only for this session until a set is saved on it.
  const [view, setView] = useState<'all' | 'stage'>(() => (festival && (stages.length > 0 || (items.length === 0 && festivalStages.length > 0)) ? 'stage' : 'all'))
  const [extraStages, setExtraStages] = useState<readonly string[]>([])
  /** The stages of the stored edition: only a rename of one of these is sent with the timetable. */
  const [storedStages] = useState(() => stagesOf([...items, ...storedDays.flatMap((day) => day.schedule)]))
  // Fixed from the start: the stages are listed by first set, so an edited time would otherwise open another stage by itself.
  const [pickedStage, setPickedStage] = useState<string | null>(() => stages[0] ?? festivalStages[0] ?? null)
  const [namingStage, setNamingStage] = useState(false)
  const [stageDraft, setStageDraft] = useState('')
  /** The new name being typed for the open stage, null when it is not being renamed. */
  const [renaming, setRenaming] = useState<string | null>(null)
  /** Sent with the save, which is refused when somebody renamed or changed a stage meanwhile (MIG-148). */
  const [openedStages] = useState(() => ({ items: items.map((item) => ({ id: item.id, stage: item.stage ?? null })), stages: storedStages }))
  /** The two stages a rename would make one, while the member is asked about it. */
  const [joining, setJoining] = useState<{ from: string; to: string } | null>(null)
  const hasUnstaged = rows.some((row) => row.kind !== 'doors' && !row.stage.trim() && !isEmptyRow(row))
  const stageTabs = [...stages, ...[...extraStages, ...festivalStages].filter((name, index, all) => all.indexOf(name) === index && !stages.some((stage) => stage.toLowerCase() === name.toLowerCase()))]
  const NO_STAGE = ''
  const tabs = hasUnstaged ? [...stageTabs, NO_STAGE] : stageTabs
  const byStage = festival && view === 'stage'
  const activeStage = pickedStage !== null && tabs.includes(pickedStage) ? pickedStage : (tabs[0] ?? NO_STAGE)
  const visible = byStage ? rows.filter((row) => row.kind === 'doors' || row.stage.trim() === activeStage) : rows
  const canAddSet = !byStage || tabs.length > 0
  // In the table a festival's stage is a column, and so is a concert's that already names one; otherwise it is under More.
  const [concertStages] = useState(() => items.some((item) => item.stage))
  const stageColumn = festival ? !byStage : concertStages
  const stageCount = (name: string) => rows.filter((row) => row.kind === 'set' && row.stage.trim() === name && !isEmptyRow(row)).length
  const addStage = () => {
    const name = stageNamed(stageDraft, stageTabs)
    if (!name) return
    if (!tabs.includes(name)) setExtraStages((current) => [...current, name])
    setPickedStage(name)
    setStageDraft('')
    setNamingStage(false)
    // In the table a new stage is ready for its first act.
    if (wide && !tabs.includes(name)) add('set', name)
  }

  /** The open stage's new name goes on every set it has, on every day of the festival. A name another stage has would join the two: asked first. */
  const renameStage = () => {
    const name = stageNamed(renaming ?? '', stageTabs.filter((stage) => stage !== activeStage))
    if (!name || name === activeStage) return setRenaming(null)
    if (stages.includes(name) || festivalStages.includes(name)) return setJoining({ from: activeStage, to: name })
    giveName(activeStage, name)
  }
  const giveName = (from: string, to: string, join = false) => {
    setRenaming(null)
    setJoining(null)
    setRows((current) => current.map((row) => (row.kind !== 'doors' && row.stage.trim() === from ? { ...row, stage: to } : row)))
    setExtraStages((current) => [...current.filter((stage) => stage !== from && stage !== to), to])
    setRenames((current) => noteRename(current, storedStages, from, to, join))
    setPickedStage(to)
  }

  /** A name typed: it keeps the row's artist link unless it now names another lineup artist exactly. */
  const setName = (row: EditorRow, label: string) => {
    const match = row.kind === 'set' ? lineupMatch(lineup, rows, row.key, label) : null
    update(row.key, { label, ...(match ? { entryId: match.id } : {}) })
  }
  const update = (key: string, change: Partial<EditorRow>) => {
    if (faulty?.key === key) { setFaulty(null); setError('') }
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)))
  }
  /** A row goes with its button: the keyboard moves to the next row's Remove, or to the button that adds a set (DR-406). */
  const afterRemoval = useRef<string | null>(null)
  const addSet = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (afterRemoval.current === null) return
    const next = list.current?.querySelector<HTMLElement>(`[data-row="${afterRemoval.current}"] .companion-editor-remove`)
    afterRemoval.current = null
    ;(next ?? addSet.current)?.focus()
  }, [rows])
  const leaveRow = (row: EditorRow) => {
    const index = visible.indexOf(row)
    afterRemoval.current = (visible[index + 1] ?? visible[index - 1])?.key ?? ''
  }
  const removeRow = (row: EditorRow) => {
    leaveRow(row)
    if (faulty?.key === row.key) { setFaulty(null); setError('') }
    setRows((current) => current.filter((candidate) => candidate.key !== row.key))
  }
  /** A set moved to another stage leaves the list of the stage that is open, like a removed one. */
  const setStage = (row: EditorRow, stage: string) => {
    if (byStage && stage.trim() !== activeStage) leaveRow(row)
    update(row.key, { stage })
  }
  /** A start typed or picked: the day follows it unless the member chose a day for this row. */
  const setStart = (row: EditorRow, start: string) => update(row.key, { start, ...(row.dayAuto ? { day: dayForClock(showStart, start, zone) ?? row.day } : {}) })
  const toggleMore = (key: string) => setMore((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next })
  const add = (kind: ScheduleKind, stage?: string) => {
    const doors = kind === 'doors' ? doorsStart(showStart, zone) : null
    const key = newRowKey()
    setFreshKey(kind === 'doors' && !wide ? null : key)
    setRows((current) => {
      const row: EditorRow = {
        ...blankSet(showStart, zone), key, kind, label: kind === 'doors' ? 'Doors' : '', stage: kind === 'doors' ? '' : stage ?? (byStage ? activeStage : (current.at(-1)?.stage ?? '')),
        day: doors?.day ?? days[1], start: doors?.clock ?? '', dayAuto: !doors,
      }
      // Doors open the table; on a phone every new entry joins at the end, beside the button that added it.
      return doors && wide ? [row, ...current] : [...current, row]
    })
  }
  /** An act from the lineup, added to the end of the open stage; its times are typed next. The first one takes the blank row a new day opens with. */
  const addAct = (act: LineupAct) => setRows((current) => {
    const stage = byStage ? activeStage : (current.at(-1)?.stage ?? '')
    const row: EditorRow = { ...blankSet(showStart, zone), label: act.name, entryId: act.id, stage }
    const blank = current.length === 1 && isEmptyRow(current[0]) && !current[0].label.trim()
    return blank ? [row] : [...current, row]
  })
  /** Enter in the table: the next act, or a new one after the last. It never saves a half-typed timetable. */
  const onRowEnter = (event: React.KeyboardEvent, row: EditorRow) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || (event.target as HTMLElement).tagName !== 'INPUT') return
    event.preventDefault()
    const next = visible[visible.indexOf(row) + 1]
    if (next) list.current?.querySelector<HTMLInputElement>(`[data-row="${next.key}"] input`)?.focus()
    else if (canAddSet && (row.label.trim() || !isEmptyRow(row))) add('set')
  }
  const startOf = (row: EditorRow) => rowInstants(row, zone).start
  const visibleStarts = visible.map(startOf).filter((start) => start !== null)
  const outOfOrder = visibleStarts.some((start, index) => index > 0 && start < visibleStarts[index - 1])
  const sortByTime = () => setRows((current) => [...current].sort((a, b) => (startOf(a) ?? '~').localeCompare(startOf(b) ?? '~')))

  // This day as it would be saved, for what combining two stages means.
  const dayName = formatInTimeZone(`${days[1]}T12:00:00Z`, 'UTC', 'EEE d')
  const ownDay = rows.filter((row) => !isEmptyRow(row)).flatMap((row) => {
    const { start, end } = rowInstants(row, zone)
    return start ? [{ kind: row.kind, label: row.label.trim() || 'An entry', stage: row.stage.trim() || null, starts_at: start, ends_at: end }] : []
  })

  const actChoices = unplacedActs(acts, rows)
  // Said once for the whole day, because the stage they are on may not be the one that is open.
  const overlapStages = festival ? stagesOf(rows.filter((row) => notes.get(row.key)?.some((note) => note.kind === 'overlap')).map((row) => ({ kind: row.kind, starts_at: rowInstants(row, zone).start ?? showStart, stage: row.stage.trim() || null, label: row.label }))) : []

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    setFaulty(null)
    const stop = (row: EditorRow, field: 'name' | 'start' | 'end', text: string) => {
      // Its row may stand on a stage that is not shown.
      if (!visible.includes(row)) setView('all')
      setFaulty({ key: row.key, field })
      setError(text)
    }
    const saved = rows.filter((row) => !isEmptyRow(row))
    if (saved.length > SCHEDULE_MAX_ITEMS) return setError(`A schedule can list at most ${SCHEDULE_MAX_ITEMS} entries.`)
    const payload = []
    for (const row of saved) {
      const label = row.label.trim()
      const who = label || 'An entry'
      if (!label) return stop(row, 'name', `${who}: give it a name.`)
      const { start, end } = rowInstants(row, zone)
      if (!start) return stop(row, 'start', `${label}: enter its start time, or remove it.`)
      if (row.end && !end) return stop(row, 'end', `${label}: the end time is not valid.`)
      payload.push({
        ...(row.id ? { id: row.id } : {}), kind: row.kind, label, entry_id: row.kind === 'set' && row.entryId ? row.entryId : null,
        stage: row.stage.trim() || null, starts_at: start, ends_at: end,
      })
    }
    setSaving(true)
    try {
      const response = await fetch(`/api/shows/${showId}/schedule`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: payload, known_ids: knownIds, opened: openedStages, ...(renames.length > 0 ? { renames } : {}) }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (response.status === 409) setOutdated(true)
      if (!response.ok) throw new Error(body.error || 'Could not save the schedule.')
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      setError(failureText(caught, 'Could not save the schedule.'))
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (faulty) list.current?.querySelector<HTMLElement>(`[data-row="${faulty.key}"] [data-field="${faulty.field}"]`)?.focus()
  }, [faulty])
  const wrong = (row: EditorRow, field: 'name' | 'start' | 'end') => (faulty?.key === row.key && faulty.field === field ? true : undefined)

  const dayLabel = (day: string) => {
    const label = formatInTimeZone(`${day}T12:00:00Z`, 'UTC', 'EEE, MMM d')
    return day === days[1] ? `${label} (show day)` : label
  }

  const viewControls = festival ? (
    <div className="companion-editor-view">
      <SegmentedControl<'all' | 'stage'> label="Edit the schedule" value={view} onValueChange={setView}
        options={[{ value: 'stage', label: 'By stage' }, { value: 'all', label: 'All sets' }]} />
      {byStage && (
        <ChipGroup label="Stage" scroll>
          {tabs.map((name) => (
            <FilterChip key={name || 'none'} selected={name === activeStage} count={stageCount(name)} onClick={() => { setPickedStage(name); setRenaming(null) }}>
              {name || 'No stage'}
            </FilterChip>
          ))}
          <FilterChip selected={false} onClick={() => { setRenaming(null); setNamingStage(true) }}><Plus aria-hidden="true" />New stage</FilterChip>
          {activeStage && (stages.includes(activeStage) || festivalStages.includes(activeStage)) && (
            <FilterChip selected={renaming !== null} onClick={() => { setNamingStage(false); setRenaming(renaming === null ? activeStage : null) }}><Pencil aria-hidden="true" />Rename {activeStage}</FilterChip>
          )}
        </ChipGroup>
      )}
      {byStage && renaming !== null && (
        <div className="companion-editor-newstage">
          <Input value={renaming} maxLength={SCHEDULE_STAGE_MAX} aria-label={`New name for ${activeStage}`} autoFocus onChange={(event) => setRenaming(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); renameStage() } }} />
          <Button type="button" variant="outline" onClick={renameStage} disabled={!renaming.trim()}>Rename stage</Button>
          <p className="companion-editor-renameday">{activeStage} gets the new name on every day of this festival edition. Its color, sets and times stay. Other years are not changed.</p>
        </div>
      )}
      {byStage && (namingStage || tabs.length === 0) && (
        <div className="companion-editor-newstage">
          <Input value={stageDraft} maxLength={SCHEDULE_STAGE_MAX} aria-label="New stage name" placeholder="Stage name, for example Main Stage" autoFocus={namingStage}
            onChange={(event) => setStageDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addStage() } }} />
          <Button type="button" variant="outline" onClick={addStage} disabled={!stageDraft.trim()}>Add stage</Button>
        </div>
      )}
    </div>
  ) : null

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) close() }}>
      <DialogContent size="complex" busy={saving} onOpenAutoFocus={wide ? undefined : focusDialogTitle} className={wide ? 'companion-editor-dialog' : undefined}>
        <DialogHeader tools={wide ? viewControls : undefined}>
          <DialogTitle tabIndex={-1}>Edit schedule</DialogTitle>
          <DialogDescription>
            Set times for {showTitle}, {zoneName(showStart, zone)}, to the minute.{wide ? '' : ` Add the acts in running order, top to bottom${byStage ? ', one stage at a time' : ''}.`} Everyone in the group sees them.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="contents" noValidate>
          <DialogBody className={wide ? 'companion-editor-sheet' : undefined}>
            <datalist id={artistListId}>{acts.map((act) => <option key={act.id} value={act.name} />)}</datalist>
            <datalist id={stageListId}>{stageTabs.map((stage) => <option key={stage} value={stage} />)}</datalist>
            {!wide && viewControls}
            {overlapStages.length > 0 && (
              <p className="companion-editor-warning companion-editor-overlaps"><Info aria-hidden="true" />Sets overlap on {overlapStages.join(', ')}. That can be right, and it saves as it is.</p>
            )}
            {rows.length === 0 && <p className="text-sm text-muted-foreground">No entries yet. Add the doors time or a set.</p>}
            {byStage && tabs.length > 0 && !visible.some((row) => row.kind !== 'doors') && (
              <p className="text-sm text-muted-foreground">Nothing on {activeStage || 'this stage'} yet. Add its first set below.</p>
            )}
            {wide && visible.length > 0 && (
              <div className="companion-editor-cols" data-stage={stageColumn ? '' : undefined} aria-hidden="true">
                <span /><span>Act</span><span>Starts</span><span>Ends</span><span>Length</span>{stageColumn && <span>Stage</span>}
              </div>
            )}
            <ol ref={list} className="companion-editor-list" data-stage={stageColumn ? '' : undefined}>
              {visible.map((row, index) => {
                const title = row.label
                const minutes = rowMinutes(row, zone)
                const note = dayNote(showStart, row.day, zone)
                const endInstant = rowInstants(row, zone).end
                const endsNextDay = endInstant !== null && toEditorTime(endInstant, zone).day !== row.day
                const suggestion = !row.start ? suggestedStart(visible, index, zone) : null
                const rowNoteList = notes.get(row.key) ?? []
                const follow = followers(rows, savedRows, row, zone)
                const stray = strayLink(lineup, row)
                const opened = more.has(row.key)
                const detailsId = `${row.key}-more`
                const entry = `entry ${index + 1}${title ? ` (${title})` : ''}`
                const stageField = festival ? (
                  <StageField value={row.stage} stages={stageTabs} hideLabel={wide && stageColumn} onChange={(stage) => setStage(row, stage)} />
                ) : (
                  <Field label="Stage" hideLabel={wide && stageColumn}>
                    <Input value={row.stage} maxLength={SCHEDULE_STAGE_MAX} list={stageListId} placeholder="Optional"
                      onChange={(event) => update(row.key, { stage: event.target.value })} />
                  </Field>
                )
                const nameField = (
                  <Field label="Name" hideLabel>
                    <Input value={row.label} data-field="name" aria-invalid={wrong(row, 'name')} maxLength={SCHEDULE_LABEL_MAX} aria-label={`Name of entry ${index + 1}`} list={row.kind === 'set' ? artistListId : undefined}
                      autoFocus={row.key === freshKey} className="companion-editor-name" onChange={(event) => setName(row, event.target.value)}
                      placeholder={row.kind === 'set' ? 'Artist or act' : 'Last entry, curfew…'} />
                  </Field>
                )
                const removeButton = (
                  <IconButton type="button" label={`Remove entry ${index + 1}${title ? ` (${title})` : ''}`} className="companion-editor-remove"
                    onClick={() => removeRow(row)}>
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                )
                const typeField = row.kind !== 'doors' && (
                  <Field label="Type">
                    <NativeSelect value={row.kind} onChange={(event) => {
                      const kind = event.target.value as ScheduleKind
                      update(row.key, { kind, entryId: kind === 'set' ? row.entryId : '', label: kind === 'doors' && !row.label ? 'Doors' : row.label })
                    }}>
                      {(Object.keys(SCHEDULE_KIND_LABELS) as ScheduleKind[]).map((kind) => <option key={kind} value={kind}>{SCHEDULE_KIND_LABELS[kind]}</option>)}
                    </NativeSelect>
                  </Field>
                )
                const dayField = (
                  <Field label="Day" description="Follows the start time unless you choose one.">
                    <NativeSelect value={row.day} onChange={(event) => update(row.key, { day: event.target.value, dayAuto: false })}>
                      {days.map((day) => <option key={day} value={day}>{dayLabel(day)}</option>)}
                    </NativeSelect>
                  </Field>
                )
                const rowNotices = rowNoteList.map(({ kind, text }) => (
                  <p key={text} className="companion-editor-warning" data-kind={kind} role="status">{kind === 'slip' ? <TriangleAlert aria-hidden="true" /> : <Info aria-hidden="true" />}{text}</p>
                ))
                // What a changed start leaves behind is offered, never moved by itself.
                const move = follow && `${lengthText(Math.abs(follow.minutes))} ${follow.minutes > 0 ? 'later' : 'earlier'}`
                const followOffers = follow && (
                  <div className="companion-editor-follow" role="group" aria-label={`After the new start of ${title || `entry ${index + 1}`}`}>
                    {follow.end && <Button type="button" variant="outline" size="sm" onClick={() => update(row.key, { end: follow.end! })}>End at {clockOf(rowInstants({ day: row.day, start: follow.end, end: '' }, zone).start ?? showStart, zone)} too</Button>}
                    {follow.later.length > 0 && (
                      <Button type="button" variant="outline" size="sm" onClick={() => {
                        const moving = new Set(follow.later.map((other) => other.key))
                        setRows((current) => current.map((other) => (moving.has(other.key) ? shiftRow(other, follow.minutes, showStart, zone) : other)))
                      }}>
                        Move the {follow.later.length === 1 ? 'later set' : `${follow.later.length} later sets`}{row.stage.trim() ? ` on ${row.stage.trim()}` : ''} {move}
                      </Button>
                    )}
                  </div>
                )
                const strayNote = stray && (
                  <p className="companion-editor-warning"><Info aria-hidden="true" /><span>Still linked to {stray.name} on the lineup. <button type="button" className="companion-editor-unlink" onClick={() => update(row.key, { entryId: '' })}>Unlink<span className="sr-only"> {title}</span></button></span></p>
                )
                // A name or start taken with a click leaves its button behind, so in the table the keyboard moves on to the next field.
                const moveTo = (field: 'start' | 'end') => { if (wide) list.current?.querySelector<HTMLInputElement>(`[data-row="${row.key}"] [data-field="${field}"]`)?.focus() }
                const lineupNames = row.kind === 'set' && !row.label.trim() && actChoices.length > 0 && !picking && (
                  <div className="companion-editor-artists" role="group" aria-label="Lineup artists">
                    {actChoices.slice(0, NAMES_ON_A_ROW).map((choice) => (
                      <button key={choice.id} type="button" className="companion-editor-artist" onClick={() => { moveTo('start'); update(row.key, { label: choice.name, entryId: choice.id }) }}>
                        {choice.name}
                      </button>
                    ))}
                  </div>
                )
                const takeSuggestion = () => {
                  if (!suggestion) return
                  moveTo('end')
                  update(row.key, { start: suggestion.clock, ...(row.dayAuto ? { day: suggestion.day } : {}) })
                }
                const suggestedClock = suggestion && clockOf(rowInstants({ day: suggestion.day, start: suggestion.clock, end: '' }, zone).start ?? showStart, zone)
                const dayText = note && row.start ? note : !note && endsNextDay ? 'Ends next day' : null

                if (wide) {
                  const stageInRow = stageColumn && row.kind !== 'doors'
                  return (
                    <li key={row.key} data-row={row.key} onKeyDown={(event) => onRowEnter(event, row)}>
                      <fieldset className="companion-editor-line">
                        <legend className="sr-only">Entry {index + 1}{title ? `: ${title}` : ''}</legend>
                        <span className="companion-editor-order" aria-hidden="true">{row.kind === 'set' ? visible.slice(0, index + 1).filter((other) => other.kind === 'set').length : ''}</span>
                        {row.kind === 'doors' ? <p className="companion-editor-title">{title || SCHEDULE_KIND_LABELS[row.kind]}</p> : nameField}
                        <Field label="Starts" hideLabel>
                          <Input type="time" data-field="start" aria-invalid={wrong(row, 'start')} value={row.start} autoFocus={row.kind === 'doors' && row.key === freshKey} onChange={(event) => setStart(row, event.target.value)} />
                        </Field>
                        <Field label="Ends" hideLabel>
                          <Input type="time" data-field="end" aria-invalid={wrong(row, 'end')} value={row.end} onChange={(event) => update(row.key, { end: event.target.value })} />
                        </Field>
                        <div className="companion-editor-length">
                          {suggestedClock && <button type="button" onClick={takeSuggestion}>Start at {suggestedClock}<span className="sr-only">, when the last one ends</span></button>}
                          {minutes !== null && <span>{lengthText(minutes)}</span>}
                          {dayText && <small>{dayText}</small>}
                        </div>
                        {stageColumn && (stageInRow ? stageField : <span />)}
                        <div className="companion-editor-actions">
                          <IconButton type="button" label={`More for ${entry}`} className="companion-editor-toggle"
                            title={row.kind === 'doors' ? 'Day' : stageInRow ? 'Type and day' : 'Type, stage and day'} aria-expanded={opened} aria-controls={detailsId} onClick={() => toggleMore(row.key)}>
                            <ChevronDown aria-hidden="true" />
                          </IconButton>
                          {removeButton}
                        </div>
                        {(rowNoteList.length > 0 || follow || stray || lineupNames || opened) && (
                          <div className="companion-editor-under">
                            {rowNotices}
                            {strayNote}
                            {followOffers}
                            {lineupNames}
                            {opened && <div id={detailsId} className="companion-editor-extra">{typeField}{!stageInRow && row.kind !== 'doors' && stageField}{dayField}</div>}
                          </div>
                        )}
                      </fieldset>
                    </li>
                  )
                }

                return (
                  <li key={row.key} data-row={row.key}>
                    <fieldset className="companion-editor-card" data-empty={isEmptyRow(row) ? '' : undefined}>
                      <legend className="sr-only">Entry {index + 1}{title ? `: ${title}` : ''}</legend>
                      <div className="companion-editor-head">
                        {row.kind === 'doors' ? (
                          <p className="companion-editor-title">{title || SCHEDULE_KIND_LABELS[row.kind]}</p>
                        ) : nameField}
                        {removeButton}
                      </div>
                      {lineupNames}
                      <div className="companion-editor-times">
                        <Field label="Starts">
                          <Input type="time" data-field="start" aria-invalid={wrong(row, 'start')} value={row.start} onChange={(event) => setStart(row, event.target.value)} />
                        </Field>
                        <Field label="Ends">
                          <Input type="time" data-field="end" aria-invalid={wrong(row, 'end')} value={row.end} onChange={(event) => update(row.key, { end: event.target.value })} />
                        </Field>
                      </div>
                      {(minutes !== null || note || suggestion) && (
                        <p className="companion-editor-facts">
                          {suggestion && (
                            <button type="button" className="companion-editor-suggest" onClick={takeSuggestion}>
                              Start when the last one ends, {suggestedClock}
                            </button>
                          )}
                          {minutes !== null && <span>{lengthText(minutes)}</span>}
                          {dayText && <span>{dayText}</span>}
                        </p>
                      )}
                      {followOffers}
                      {rowNotices}
                      {strayNote}
                      {festival && !byStage && row.kind !== 'doors' && stageField}
                      <button type="button" className="companion-editor-more" aria-expanded={opened} aria-controls={detailsId} onClick={() => toggleMore(row.key)}>
                        More<ChevronDown aria-hidden="true" />
                      </button>
                      {opened && (
                        <div id={detailsId} className="companion-editor-extra">
                          {typeField}
                          {(!festival || byStage) && row.kind !== 'doors' && stageField}
                          {dayField}
                        </div>
                      )}
                    </fieldset>
                  </li>
                )
              })}
            </ol>
            {picking && <LineupPicker acts={actChoices} stage={byStage ? activeStage || null : null} onAdd={addAct} onClose={() => { setPicking(false); addSet.current?.focus() }} />}
            <div className="companion-editor-add">
              <Button ref={addSet} type="button" variant="outline" onClick={() => add('set')} disabled={!canAddSet}><Mic aria-hidden="true" />Add set{byStage && activeStage ? ` on ${activeStage}` : ''}</Button>
              {acts.length > 1 && canAddSet && !picking && <Button type="button" variant="outline" onClick={() => setPicking(true)}><ListPlus aria-hidden="true" />Add from lineup</Button>}
              <Button type="button" variant="outline" onClick={() => add('doors')} disabled={rows.some((row) => row.kind === 'doors')}><DoorOpen aria-hidden="true" />Add doors</Button>
              <Button type="button" variant="ghost" onClick={() => add('other')}><Plus aria-hidden="true" />Add other</Button>
              {outOfOrder
                ? <Button type="button" variant="ghost" className="companion-editor-sort" onClick={sortByTime}><ArrowDownUp aria-hidden="true" />Sort by time</Button>
                : wide && <p className="companion-editor-keys">Enter goes to the next act</p>}
            </div>
          </DialogBody>
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={close} disabled={saving}>Cancel</Button>
            {outdated
              ? <Button type="button" onClick={() => { onSaved(); onOpenChange(false) }}>Reload schedule</Button>
              : <Button type="submit" loading={saving}>Save schedule</Button>}
          </DialogFooter>
        </form>
        <ConfirmDialog open={joining !== null} onOpenChange={(next) => { if (!next) setJoining(null) }} tone="default" title="Combine two stages?"
          confirmLabel="Combine stages" onConfirm={() => { if (joining) giveName(joining.from, joining.to, true) }}
          description={joining && <JoinText {...joining} days={[{ label: dayName, schedule: ownDay }, ...festivalDays]} />} />
        <DiscardConfirmDialog open={discardOpen} unsaved={open && written !== opened} onOpenChange={setDiscardOpen} subject="schedule" onDiscard={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
