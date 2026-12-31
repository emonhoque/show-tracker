import { SCHEDULE_MAX_ITEMS, SCHEDULE_LABEL_MAX, SCHEDULE_STAGE_MAX, clockOf, endAfter, fromEditorTime, stagesOf, type ScheduleItem } from '@/lib/companion/schedule'
import { dayForClock } from '@/lib/companion/schedule-editor'
import type { ReadSet, WrittenDay } from '@/lib/companion/timetable-text'
import { similarNames } from '@/lib/entity-names'
import { displayPerformances, performanceText, tagLabel, type DisplayPerformance } from '@/lib/lineup-display'
import { looseKey } from '@/lib/loose-key'
import { showDay } from '@/lib/show-calendar'
import type { ShowArtist } from '@/lib/types'

/*
 * What a read timetable would do to a festival's days (FT-0174, FT-0332), for an administrator to approve. Pure rules:
 *
 *   - A set goes to a day the festival has. No day is created.
 *   - An act is linked to the day's own lineup, a back-to-back or special set to its one entry. An act the lineup does not have is saved by its
 *     name only: no artist is created, and a similar name is a question, never an answer.
 *   - A set that is there already is recognized. Filling in a missing end, stage or link is proposed; replacing something is proposed but not
 *     ticked; nothing that the text leaves out is touched, and nothing is ever removed.
 */

const HOUR = 3_600_000
const at = (value: string) => Date.parse(value)

export interface ImportDay {
  showId: string
  start: string
  zone: string | null | undefined
  lineup: readonly ShowArtist[]
  schedule: readonly ScheduleItem[]
}

/** What the administrator chose for a line. Absent: what the plan proposes. */
export interface RowChoice {
  action?: RowAction
  /** The lineup performance (its key), or '' for the name alone. */
  link?: string
}
export type RowAction = 'skip' | 'save' | 'add'
export interface ImportChoices {
  /** The day of sets written without one. */
  day: string | null
  /** A stage as written (looseKey) → the festival's stage it is. */
  stages: Readonly<Record<string, string>>
  rows: Readonly<Record<string, RowChoice>>
}
export const noChoices: ImportChoices = { day: null, stages: {}, rows: {} }

export interface ImportRow {
  key: string
  line: number
  written: ReadSet
  showId: string
  /** The name the set is saved with. */
  label: string
  /** The performance it is linked to. */
  link: { key: string; entryId: string; text: string } | null
  /** Lineup performances to choose from: a similar name, or an artist who plays more than once. */
  options: ReadonlyArray<{ key: string; text: string }>
  stage: string | null
  starts_at: string
  ends_at: string | null
  /**
   * new: not there yet · same: there already · fill: adds what the stored set lacks · change: differs from the stored set ·
   * duplicate: written twice · choose: which artist it is has to be said first
   */
  status: 'new' | 'same' | 'fill' | 'change' | 'duplicate' | 'choose'
  /** The stored set it is, for same, fill and change. */
  item: ScheduleItem | null
  action: RowAction
  notes: string[]
}
export interface UnplacedSet { written: ReadSet; message: string }
export interface ImportPlan {
  rows: ImportRow[]
  unplaced: UnplacedSet[]
  /** Sets with no day of their own: the day has to be chosen. */
  withoutDay: number
  /** Stages the festival does not have yet, as written. */
  newStages: string[]
}

// ---- Which day ---------------------------------------------------------------------------------------------------------

/** The festival day a written day means, or null when it is none, or more than one. */
export function dayOf(written: WrittenDay, days: readonly ImportDay[]): ImportDay | null {
  const found = days.filter((day, index) => {
    const date = showDay(day.start, day.zone)
    if (written.iso && written.iso !== date) return false
    if (written.month && (Number(date.slice(5, 7)) !== written.month || Number(date.slice(8)) !== written.date)) return false
    if (written.weekday !== undefined && new Date(`${date}T12:00:00Z`).getUTCDay() !== written.weekday) return false
    return !written.nth || written.nth === index + 1
  })
  return found.length === 1 ? found[0] : null
}

/** The day a start with its own calendar date falls in: the last one that began (or is 8 hours from beginning) by then, for up to a day. */
function dayAt(date: string, clock: string, days: readonly ImportDay[]): { day: ImportDay; start: string } | null {
  for (const day of [...days].reverse()) {
    const start = fromEditorTime(date, clock, day.zone)
    if (start && at(start) >= at(day.start) - 8 * HOUR && at(start) < at(day.start) + 24 * HOUR) return { day, start }
  }
  return null
}

function place(set: ReadSet, days: readonly ImportDay[], fallback: ImportDay | null): { day: ImportDay; start: string; end: string | null } | string {
  if (set.startDate) {
    const found = dayAt(set.startDate, set.start, days)
    if (!found) return 'The festival has no day at this date.'
    return { ...found, end: set.end ? endAfter(found.start, set.startDate, set.end, found.day.zone) : null }
  }
  const day = set.day ? dayOf(set.day, days) : fallback
  if (!day) return set.day ? 'The festival has no such day, or more than one.' : 'No day is written for it.'
  const date = dayForClock(day.start, set.start, day.zone)
  const start = date && fromEditorTime(date, set.start, day.zone)
  if (!start) return 'This time cannot be placed on the day.'
  return { day, start, end: set.end ? endAfter(start, date, set.end, day.zone) : null }
}

// ---- Which act ---------------------------------------------------------------------------------------------------------

const BACK_TO_BACK = /\s+(?:b2b(?:2b)*|b3b|back[ -]to[ -]back(?:\s+with)?|vs\.?)\s+/i
const namesOf = (act: string) => act.split(BACK_TO_BACK).map(looseKey).filter(Boolean)
/** Whether a set the timetable has by name only is this artist's, alone or back to back. Its time under the lineup entry as well would be a second set. */
export const isSetOf = (label: string, artist: string): boolean =>
  label.split(BACK_TO_BACK).some((act) => [act, act.replace(/\s*[([][^()[\]]*[)\]]\s*$/, '')].some((name) => looseKey(name) === looseKey(artist)))
const sameNames = (performance: DisplayPerformance, names: readonly string[]) => {
  const entries = performance.entries.map((entry) => [looseKey(entry.artist), looseKey(entry.artist_name)])
  return entries.length === names.length && names.every((name) => entries.some((keys) => keys.includes(name))) && entries.every((keys) => names.some((name) => keys.includes(name)))
}

interface Match { found: DisplayPerformance | null; options: DisplayPerformance[]; note: string | null }

/** The performance of the lineup a written act is. Only the same name (accents, case and punctuation aside) is taken; the rest is offered. */
export function matchAct(act: string, label: string | null, performances: readonly DisplayPerformance[]): Match {
  const names = namesOf(act)
  const whole = looseKey(act)
  let same = performances.filter((performance) => sameNames(performance, names) || sameNames(performance, [whole]))
  // "Alpha: Detox" and "Alpha Detox" name the special set in one breath.
  if (!same.length) same = performances.filter((performance) => tagLabel(performance.tag) && looseKey(performanceText(performance)) === whole)
  if (same.length > 1) {
    const tagged = label ? same.filter((performance) => looseKey(performance.tag) === looseKey(label)) : same.filter((performance) => !tagLabel(performance.tag))
    if (tagged.length === 1) same = tagged
  }
  if (same.length === 1) return { found: same[0], options: [], note: null }
  if (same.length > 1) return { found: null, options: same, note: 'This act is on the lineup more than once.' }
  const each = names.map((name) => performances.find((performance) => performance.entries.some((entry) => looseKey(entry.artist) === name || looseKey(entry.artist_name) === name)))
  if (names.length > 1 && each.every(Boolean)) return { found: null, options: [], note: 'The lineup has these acts apart, so the set is saved by its name.' }
  const similar = performances.filter((performance) => each.includes(performance)
    || performance.entries.some((entry) => names.some((name) => similarNames(entry.artist, name))))
  return similar.length ? { found: null, options: similar, note: 'Not written as on the lineup.' } : { found: null, options: [], note: 'Not on this day’s lineup. Saved by name only.' }
}

// ---- The plan ----------------------------------------------------------------------------------------------------------

/** Every stage name the festival's times use, in running order. */
export const festivalStages = (days: readonly ImportDay[]) => [...new Set(days.flatMap((day) => stagesOf(day.schedule)))]
/** "MAINSTAGE" and "Main Stage" are one stage. */
const stageKey = (name: string) => looseKey(name).replace(/ /g, '')

const sameInstant = (a: string | null, b: string | null) => (a && b ? at(a) === at(b) : a === b)

function identify(row: Pick<ImportRow, 'link' | 'label' | 'written'>, item: ScheduleItem): boolean {
  if (row.written.kind === 'doors') return item.kind === 'doors'
  if (item.kind === 'doors') return false
  if (row.link && item.entry_id) return row.link.entryId === item.entry_id
  return [row.label, row.written.act].some((name) => looseKey(name) === looseKey(item.label))
}

export function planImport(sets: readonly ReadSet[], days: readonly ImportDay[], choices: ImportChoices = noChoices): ImportPlan {
  const fallback = days.find((day) => day.showId === choices.day) ?? (days.length === 1 ? days[0] : null)
  const stages = festivalStages(days)
  const known = new Map(stages.map((stage) => [stageKey(stage), stage]))
  const newStages: string[] = []
  const performances = new Map(days.map((day) => [day.showId, displayPerformances(day.lineup)]))
  const unplaced: UnplacedSet[] = []
  const rows: ImportRow[] = []

  sets.forEach((set, index) => {
    const placed = place(set, days, fallback)
    if (typeof placed === 'string') { unplaced.push({ written: set, message: placed }); return }
    const { day, start, end } = placed
    let stage: string | null = null
    if (set.stage) {
      const text = set.stage.slice(0, SCHEDULE_STAGE_MAX).trim()
      stage = choices.stages[looseKey(text)] ?? known.get(stageKey(text)) ?? null
      if (!stage) {
        // The first way a new stage is written is the way it is saved.
        stage = newStages.find((name) => stageKey(name) === stageKey(text)) ?? text
        if (!newStages.includes(stage)) newStages.push(stage)
      }
    }
    const key = `${index}:${set.line}`
    const choice = choices.rows[key] ?? {}
    const list = performances.get(day.showId)!
    const match: Match = set.kind === 'set' ? matchAct(set.act, set.label, list) : { found: null, options: [], note: null }
    const chosen = choice.link === undefined ? match.found : list.find((performance) => performance.key === choice.link) ?? null
    const entryId = chosen?.entries[0].entry_id
    const written = set.label ? `${set.act} (${set.label})` : set.act
    const linked = chosen && performanceText(chosen)
    // A special set the lineup does not label keeps its label from the timetable.
    const label = (linked ? (set.label && !looseKey(linked).includes(looseKey(set.label)) ? `${linked} (${set.label})` : linked) : written).slice(0, SCHEDULE_LABEL_MAX).trim()
    const notes: string[] = []
    if (match.note && choice.link === undefined) notes.push(match.note)
    if (set.guessed) notes.push('AM or PM is not written. Check the time.')
    rows.push({
      key, line: set.line, written: set, showId: day.showId, label, link: chosen && entryId ? { key: chosen.key, entryId, text: linked! } : null,
      options: match.options.map((performance) => ({ key: performance.key, text: performanceText(performance) })),
      stage, starts_at: start, ends_at: end, status: match.options.length > 0 && choice.link === undefined ? 'choose' : 'new', item: null, action: 'save', notes,
    })
  })

  for (const day of days) {
    const mine = rows.filter((row) => row.showId === day.showId)
    const taken = new Set<string>()
    const claim = (row: ImportRow, item: ScheduleItem) => { taken.add(item.id); row.item = item }
    const seen: ImportRow[] = []
    const open = mine.filter((row) => {
      if (row.status === 'choose') return false
      const twin = seen.find((other) => sameInstant(other.starts_at, row.starts_at) && looseKey(other.label) === looseKey(row.label))
      if (twin) { row.status = 'duplicate'; row.notes.push(`Also on line ${twin.line}.`); return false }
      seen.push(row)
      return true
    })
    // An act may play twice: the set at the same time first, then the nearest one that is left.
    for (const row of open) {
      const item = day.schedule.find((candidate) => !taken.has(candidate.id) && identify(row, candidate) && sameInstant(candidate.starts_at, row.starts_at))
      if (item) claim(row, item)
    }
    for (const row of open) {
      if (row.item) continue
      const [item] = day.schedule.filter((candidate) => !taken.has(candidate.id) && identify(row, candidate))
        .sort((a, b) => Math.abs(at(a.starts_at) - at(row.starts_at)) - Math.abs(at(b.starts_at) - at(row.starts_at)))
      if (item) claim(row, item)
    }
    for (const row of open) {
      if (!row.item) continue
      const item = row.item
      const moves = !sameInstant(item.starts_at, row.starts_at) || Boolean(row.ends_at && item.ends_at && !sameInstant(item.ends_at, row.ends_at))
        || Boolean(row.stage && item.stage && stageKey(row.stage) !== stageKey(item.stage))
      const adds = Boolean((row.ends_at && !item.ends_at) || (row.stage && !item.stage) || (row.link && !item.entry_id && item.kind === 'set'))
      row.status = moves ? 'change' : adds ? 'fill' : 'same'
    }
  }

  for (const row of rows) {
    const choice = choices.rows[row.key]?.action
    const proposed: RowAction = row.status === 'new' || row.status === 'fill' ? 'save' : 'skip'
    row.action = row.status === 'choose' || row.status === 'same' ? 'skip' : row.status === 'duplicate' && choice === 'add' ? 'add' : row.status === 'change' ? choice ?? proposed : choice === 'skip' ? 'skip' : proposed
  }
  return { rows, unplaced, withoutDay: unplaced.filter(({ written }) => !written.day && !written.startDate).length, newStages }
}

// ---- What is saved -----------------------------------------------------------------------------------------------------

export interface SavedEntry { id?: string; kind: ScheduleItem['kind']; label: string; entry_id: string | null; stage: string | null; starts_at: string; ends_at: string | null }

/** The entry an approved row is saved as. What the timetable does not say about a stored set stays as it is. */
export function entryOf(row: ImportRow): SavedEntry | null {
  if (row.action === 'skip') return null
  const { item } = row
  if (!item || row.action === 'add') return { kind: row.written.kind, label: row.label, entry_id: row.link?.entryId ?? null, stage: row.stage, starts_at: row.starts_at, ends_at: row.ends_at }
  const kept = item.ends_at && at(item.ends_at) > at(row.starts_at) ? item.ends_at : null
  return { id: item.id, kind: item.kind, label: item.label, entry_id: item.entry_id ?? (item.kind === 'set' ? row.link?.entryId ?? null : null), stage: row.stage ?? item.stage, starts_at: row.starts_at, ends_at: row.ends_at ?? kept }
}

/** The approved entries of one day: new and changed ones only. The save adds and updates these and touches no other entry. */
export const entriesFor = (plan: ImportPlan, showId: string): SavedEntry[] => plan.rows.filter((row) => row.showId === showId).flatMap((row) => entryOf(row) ?? [])

export function overLimit(plan: ImportPlan, day: ImportDay): boolean {
  return day.schedule.length + entriesFor(plan, day.showId).filter((entry) => !entry.id).length > SCHEDULE_MAX_ITEMS
}

/** Sets on one stage at one time once this day is saved, by row. A clash is told, never refused: a timetable can print one. */
export function stageClashes(plan: ImportPlan, day: ImportDay): Map<string, string> {
  const saved = plan.rows.filter((row) => row.showId === day.showId).flatMap((row) => { const entry = entryOf(row); return entry ? [{ row, entry }] : [] })
  const updated = new Set(saved.flatMap(({ entry }) => entry.id ?? []))
  const all = [...saved.map(({ entry }) => entry), ...day.schedule.filter((item) => !updated.has(item.id))]
  const clashes = new Map<string, string>()
  for (const { row, entry } of saved) {
    if (entry.kind !== 'set' || !entry.stage) continue
    const other = all.find((candidate) => candidate !== entry && candidate.kind === 'set' && candidate.stage && stageKey(candidate.stage) === stageKey(entry.stage!)
      && at(candidate.starts_at) < (entry.ends_at ? at(entry.ends_at) : at(entry.starts_at) + 1) && at(entry.starts_at) < (candidate.ends_at ? at(candidate.ends_at) : at(candidate.starts_at) + 1))
    if (other) clashes.set(row.key, `Same time as ${other.label} on ${entry.stage}.`)
  }
  return clashes
}

/** Whether a day's stored entries are still the ones the plan was made from. */
export function sameEntries(a: readonly ScheduleItem[], b: readonly Omit<ScheduleItem, 'show_id'>[]): boolean {
  const text = (items: readonly Omit<ScheduleItem, 'show_id'>[]) => JSON.stringify([...items].sort((x, y) => x.id.localeCompare(y.id))
    .map((item) => [item.id, item.kind, item.label, item.entry_id, item.stage, at(item.starts_at), item.ends_at && at(item.ends_at)]))
  return text(a) === text(b)
}

/** "9:00 PM – 10:15 PM · Main Stage", as a set is or would be. A time after midnight says that it is on the day after the festival day. */
export function setWords(set: { starts_at: string; ends_at: string | null; stage: string | null }, { start, zone }: Pick<ImportDay, 'start' | 'zone'>): string {
  const own = showDay(start, zone)
  const time = (instant: string) => ({ clock: clockOf(instant, zone), next: showDay(instant, zone) > own })
  const from = time(set.starts_at), until = set.ends_at ? time(set.ends_at) : null
  // Said once: after the start when the whole set is past midnight, else after the end.
  return `${from.clock}${from.next ? ' (next day)' : ''}${until ? ` – ${until.clock}${until.next && !from.next ? ' (next day)' : ''}` : ''}${set.stage ? ` · ${set.stage}` : ''}`
}
