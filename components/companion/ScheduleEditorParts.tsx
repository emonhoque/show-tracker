'use client'

import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { SCHEDULE_STAGE_MAX } from '@/lib/companion/schedule'
import { joinOverlaps, searchActs, type LineupAct, type StageDay } from '@/lib/companion/schedule-editor'

/* The pieces of the timetable editor (ScheduleEditorDialog.tsx) that make a large festival day quick: choosing a stage and adding acts from the lineup. */

const NEW_STAGE = '\u0000new'

/** A new stage's name as the day writes it: one that is there in other capitals is that stage, so a slip never makes a second one. */
export const stageNamed = (typed: string, stages: readonly string[]): string => {
  const name = typed.trim().slice(0, SCHEDULE_STAGE_MAX)
  return stages.find((stage) => stage.toLowerCase() === name.toLowerCase()) ?? name
}

/**
 * A set's stage on a festival day: one of the festival's stages, none, or a new one that is typed. A typed name counts when the field
 * is left or Enter is pressed, never letter by letter, because a set leaves the shown stage as soon as its stage changes.
 */
export function StageField({ value, stages, hideLabel, onChange }: { value: string; stages: readonly string[]; hideLabel?: boolean; onChange: (stage: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const settle = () => {
    if (draft === null) return
    const name = stageNamed(draft, stages)
    setDraft(null)
    if (name && name !== value) onChange(name)
  }
  if (draft !== null) {
    return (
      <Field label="New stage" hideLabel={hideLabel}>
        <Input autoFocus value={draft} maxLength={SCHEDULE_STAGE_MAX} placeholder="Stage name" onChange={(event) => setDraft(event.target.value)} onBlur={settle}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); settle() } }} />
      </Field>
    )
  }
  return (
    <Field label="Stage" hideLabel={hideLabel}>
      <NativeSelect value={value} onChange={(event) => (event.target.value === NEW_STAGE ? setDraft('') : onChange(event.target.value))}>
        <option value="">No stage</option>
        {(value && !stages.includes(value) ? [value, ...stages] : stages).map((stage) => <option key={stage} value={stage}>{stage}</option>)}
        <option value={NEW_STAGE}>New stage…</option>
      </NativeSelect>
    </Field>
  )
}

/** At most this many overlaps are listed when two stages are combined. */
const OVERLAPS_SHOWN = 5

/** What combining two stages means, before it is done: which days have the other one, whose color stays, and which sets would be on together. */
export function JoinText({ from, to, days }: { from: string; to: string; days: readonly StageDay[] }) {
  const on = [...new Set(days.filter((day) => day.schedule.some((item) => item.stage === to)).map((day) => day.label))]
  const moving = days.reduce((count, day) => count + day.schedule.filter((item) => item.kind === 'set' && item.stage === from).length, 0)
  const overlaps = joinOverlaps(days, from, to)
  return (
    <span className="companion-editor-join">
      <span>{to} is already a stage of this festival ({on.join(', ')}). {moving === 1 ? 'The set' : `All ${moving} sets`} on {from} would move to {to}, on every day. Times and plans stay, and {to} keeps its color. Once saved, the two can’t be separated in one step.</span>
      {overlaps.length > 0 && (
        <span className="companion-editor-join-overlaps">
          <strong>{overlaps.length === 1 ? 'Two sets would be on at the same time:' : `${overlaps.length} pairs of sets would be on at the same time:`}</strong>
          {overlaps.slice(0, OVERLAPS_SHOWN).map(({ day, sets }, at) => <span key={at}>{day}: {sets[0]} and {sets[1]}</span>)}
          {overlaps.length > OVERLAPS_SHOWN && <span>and {overlaps.length - OVERLAPS_SHOWN} more</span>}
        </span>
      )}
    </span>
  )
}

/** At most this many names are drawn at once; the search finds the others. */
const SHOWN = 40

/** The lineup acts no row has yet, to add one after another: each press adds a row on the stage that is open, so a stage's running order is a few taps. */
export function LineupPicker({ acts, stage, onAdd, onClose }: { acts: readonly LineupAct[]; stage: string | null; onAdd: (act: LineupAct) => void; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [added, setAdded] = useState<string | null>(null)
  const titleId = useId()
  const found = searchActs(acts, search)
  return (
    <section className="companion-editor-picker" aria-labelledby={titleId}>
      <div className="companion-editor-head">
        <h3 id={titleId}>Add from the lineup{stage ? ` to ${stage}` : ''}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Done</Button>
      </div>
      <SearchField label="Search the lineup" value={search} onValueChange={setSearch}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          // Enter takes the only match, and never saves the timetable.
          event.preventDefault()
          if (found.length === 1) { onAdd(found[0]); setAdded(found[0].name); setSearch('') }
        }} />
      <div className="companion-editor-artists" role="group" aria-label="Lineup acts without a set time">
        {found.slice(0, SHOWN).map((act) => (
          <button key={act.id} type="button" className="companion-editor-artist" onClick={() => { onAdd(act); setAdded(act.name) }}>{act.name}</button>
        ))}
      </div>
      {found.length === 0 && <p className="companion-editor-hint">{acts.length === 0 ? 'Every act on the lineup has a row.' : 'No act without a row matches.'}</p>}
      {found.length > SHOWN && <p className="companion-editor-hint">{found.length - SHOWN} more. Search to find them.</p>}
      <p className="sr-only" role="status">{added ? `${added} added` : ''}</p>
    </section>
  )
}
