import { displayPerformances, performanceText, tagLabel } from '@/lib/lineup-display'
import { SCHEDULE_LABEL_MAX, clockOf, editorDays, endAfter, fromEditorTime, toEditorTime, type LineupEntry, type ScheduleItem, type ScheduleKind } from '@/lib/companion/schedule'

/*
 * What the timetable editor works out for the member (V2.1.3, FT-0330), so they only type times: the day of an entry from its
 * clock time, how long it runs, the start the previous entry's end suggests, and which entries overlap. Pure rules; the form is
 * components/companion/ScheduleEditorDialog.tsx. Times are exact to the minute: nothing here rounds, snaps or offers fixed
 * lengths, because a set can run 1:45 to 2:31.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const time = (value: string) => new Date(value).getTime()
/** The venue's zone, always passed (null when it has none); see clockOf. */
type Zone = string | null | undefined

/** An entry listed more than this long gets a "check the end time" note (a mistyped AM or PM). */
export const LONG_ENTRY_MINUTES = 6 * 60
/** Doors are suggested this long before the show starts. */
export const DOORS_LEAD_MINUTES = 60

export interface EditorRow {
  key: string
  id?: string
  kind: ScheduleKind
  entryId: string
  label: string
  stage: string
  day: string
  start: string
  end: string
  /** The day follows the start time until the member chooses one themselves. */
  dayAuto: boolean
}

/**
 * The day an entry at this clock time is on when nothing says otherwise: the first of the editor's three days (the day before the
 * show, its day, the next day) that is not more than 8 hours before the show starts. For an 8:00 PM show, 7:00 PM and 11:30 PM are
 * the show day and 12:30 AM or 2:31 AM is the next morning; for a 1:00 PM festival day, 12:00 PM gates are the same day. Before
 * 6 AM only 4 hours count, so a festival day that opens at noon has its 4:30 AM closing set the next morning, not before its gates.
 */
export function dayForClock(showStart: string, clock: string, zone: Zone): string | null {
  const lead = (clock < '06:00' ? 4 : 8) * HOUR
  for (const day of editorDays(showStart, zone)) {
    const at = fromEditorTime(day, clock, zone)
    if (at && time(at) >= time(showStart) - lead) return day
  }
  return null
}

type RowTimes = Pick<EditorRow, 'day' | 'start' | 'end'>
/** Reading a zone's clock is slow, a festival day has hundreds of rows, and a row is never changed in place: each is worked out once. */
const known = new WeakMap<RowTimes, { zone: Zone; start: string | null; end: string | null }>()

/** The start and end instants of a row, or null where they are not (yet) valid. An end at or before the start is the next day. */
export function rowInstants(row: RowTimes, zone: Zone): { start: string | null; end: string | null } {
  const before = known.get(row)
  if (before && before.zone === zone) return before
  const start = fromEditorTime(row.day, row.start, zone)
  const instants = { zone, start, end: start && row.end ? endAfter(start, row.day, row.end, zone) : null }
  known.set(row, instants)
  return instants
}

/** Whole minutes between a row's start and end, or null without both. */
export function rowMinutes(row: Pick<EditorRow, 'day' | 'start' | 'end'>, zone: Zone): number | null {
  const { start, end } = rowInstants(row, zone)
  return start && end ? Math.round((time(end) - time(start)) / MINUTE) : null
}

/** "Next day" or "Day before" for a row not on the show's own day; null on the show day. */
export function dayNote(showStart: string, day: string, zone: Zone): string | null {
  const [before, , after] = editorDays(showStart, zone)
  if (day === before) return 'Day before'
  if (day === after) return 'Next day'
  return null
}

const stageKey = (row: Pick<EditorRow, 'stage'>) => row.stage.trim().toLowerCase()

/**
 * The clock ("21:45") the previous rows' last end suggests for a row's start, or null: the nearest row above that has an end. Only
 * its own stage counts, so a festival day listed whole never offers another stage's end.
 */
export function suggestedStart(rows: readonly EditorRow[], index: number, zone: Zone): { clock: string; day: string } | null {
  const stage = stageKey(rows[index])
  for (let i = index - 1; i >= 0; i--) {
    if (rows[i].kind !== 'doors' && stageKey(rows[i]) !== stage) continue
    const { end } = rowInstants(rows[i], zone)
    if (end) { const parts = toEditorTime(end, zone); return { clock: parts.time, day: parts.day } }
  }
  return null
}

/** Doors' default start: an hour before the show. */
export function doorsStart(showStart: string, zone: Zone): { clock: string; day: string } {
  const parts = toEditorTime(new Date(time(showStart) - DOORS_LEAD_MINUTES * MINUTE).toISOString(), zone)
  return { clock: parts.time, day: parts.day }
}

/** Something a row says about its times: a likely slip to correct, or sets at the same time, which may well be right. */
export interface RowNote { kind: 'slip' | 'overlap'; text: string }

/**
 * What each row may say, by key. A length over 6 hours looks like a slip. Sets at the same time are only pointed out: on one stage,
 * with when (a guest set or a changeover can overlap on purpose), and one lineup act on two stages at once. Sets on different stages
 * are a festival, and sets of a festival whose stage is not named yet say nothing about each other. Nothing here blocks a save.
 */
export function rowNotes(rows: readonly EditorRow[], zone: Zone, festival = false): Map<string, RowNote[]> {
  const notes = new Map<string, RowNote[]>()
  const note = (key: string, kind: RowNote['kind'], text: string) => notes.set(key, [...(notes.get(key) ?? []), { kind, text }])
  const timed: Array<{ row: EditorRow; from: number; to: number }> = []
  for (const row of rows) {
    const { start, end } = rowInstants(row, zone)
    if (!start || !end) continue
    const [from, to] = [time(start), time(end)]
    if (row.kind !== 'doors' && (to - from) / MINUTE > LONG_ENTRY_MINUTES) note(row.key, 'slip', 'That runs over 6 hours. Check the end time (AM or PM).')
    if (row.kind === 'set') timed.push({ row, from, to })
  }
  timed.sort((a, b) => a.from - b.from)
  timed.forEach((x, index) => {
    // In start order, so the first set after x's end closes the search.
    for (let next = index + 1; next < timed.length && timed[next].from < x.to; next++) {
      const y = timed[next]
      const stage = x.row.stage.trim()
      if (stageKey(x.row) === stageKey(y.row)) {
        if (festival && !stage) continue
        const when = `${clockOf(new Date(y.from).toISOString(), zone)} to ${clockOf(new Date(Math.min(x.to, y.to)).toISOString(), zone)}`
        const where = stage ? ` on ${stage}` : ''
        note(x.row.key, 'overlap', `Overlaps ${y.row.label.trim() || 'another set'}${where}, ${when}.`)
        note(y.row.key, 'overlap', `Overlaps ${x.row.label.trim() || 'another set'}${where}, ${when}.`)
      } else if (x.row.entryId && x.row.entryId === y.row.entryId) {
        note(x.row.key, 'overlap', `Also on ${y.row.stage.trim() || 'no stage'} at this time.`)
        note(y.row.key, 'overlap', `Also on ${stage || 'no stage'} at this time.`)
      }
    }
  })
  return notes
}

/** A row moved by whole minutes, its end with it. Its day follows the clock again if the rule agrees. */
export function shiftRow(row: EditorRow, minutes: number, showStart: string, zone: Zone): EditorRow {
  const { start, end } = rowInstants(row, zone)
  if (!start) return row
  const moved = (at: string) => toEditorTime(new Date(time(at) + minutes * MINUTE).toISOString(), zone)
  const to = moved(start)
  return { ...row, day: to.day, start: to.time, end: end ? moved(end).time : row.end, dayAuto: dayForClock(showStart, to.time, zone) === to.day }
}

/** What follows from a saved set's start being changed: its end, and the later sets of its stage, that still stand where they were. */
export interface Followers { minutes: number; end: string | null; later: EditorRow[] }

/** The furthest a changed start is offered to its followers: further is another slot, not a delay. */
const FOLLOW_MINUTES = 3 * 60

/**
 * When a timetable moves, one start is typed and the rest can follow: the set's own end (the length it was saved with), and the later
 * sets on the same stage. Only times still as saved are offered; nothing moves until the member says so. null when nothing would.
 */
export function followers(rows: readonly EditorRow[], saved: ReadonlyMap<string, EditorRow>, row: EditorRow, zone: Zone): Followers | null {
  const before = saved.get(row.key)
  if (!before || row.kind === 'doors') return null
  const [was, is] = [rowInstants(before, zone), rowInstants(row, zone)]
  if (!was.start || !is.start || was.start === is.start) return null
  const minutes = Math.round((time(is.start) - time(was.start)) / MINUTE)
  const sameTimes = (a: EditorRow, b: EditorRow) => a.day === b.day && a.start === b.start && a.end === b.end
  const end = was.end && row.end === before.end ? toEditorTime(new Date(time(was.end) + minutes * MINUTE).toISOString(), zone).time : null
  const later = Math.abs(minutes) > FOLLOW_MINUTES ? [] : rows.filter((other) => {
    const stood = saved.get(other.key)
    if (other.key === row.key || other.kind === 'doors' || !stood || !sameTimes(other, stood) || stageKey(other) !== stageKey(row)) return false
    const at = rowInstants(other, zone).start
    return at !== null && time(at) > time(was.start!)
  })
  return end || later.length ? { minutes, end, later } : null
}

let counter = 0
export const newRowKey = () => `row-${++counter}`

/** A stored entry as a row. Its day follows its start time only if it already agrees with the rule, so nothing moves on opening. */
export function rowOf(item: ScheduleItem, showStart: string, zone: Zone): EditorRow {
  const start = toEditorTime(item.starts_at, zone)
  return {
    key: item.id, id: item.id, kind: item.kind, entryId: item.entry_id ?? '', label: item.label, stage: item.stage ?? '',
    day: start.day, start: start.time, end: item.ends_at ? toEditorTime(item.ends_at, zone).time : '', dayAuto: dayForClock(showStart, start.time, zone) === start.day,
  }
}

/**
 * The rows the editor opens with: the stored entries in time order, or one empty set when there are none, so a timetable is filled in
 * from the top down in running order. Nothing is prefilled from the lineup (the lineup's own order is billing, not time); the lineup's
 * artists are offered one tap away instead (unplacedActs).
 */
export function openingRows(items: readonly ScheduleItem[], showStart: string, zone: Zone): EditorRow[] {
  const rows = [...items].sort((a, b) => time(a.starts_at) - time(b.starts_at) || a.label.localeCompare(b.label)).map((item) => rowOf(item, showStart, zone))
  if (rows.length === 0) rows.push(blankSet(showStart, zone))
  return rows
}

/** An empty set row. */
export function blankSet(showStart: string, zone: Zone): EditorRow {
  return { key: newRowKey(), kind: 'set', entryId: '', label: '', stage: '', day: editorDays(showStart, zone)[1], start: '', end: '', dayAuto: true }
}

// ---- The lineup as acts ------------------------------------------------------------------------------------------------

/** One performance of the lineup, as the editor offers it: a back-to-back set is one act, and a set label is part of its name. */
export interface LineupAct {
  /** The entry a row links to: the first of a back-to-back set. */
  id: string
  /** Every entry of the act, so a row linked to any of them has the act. */
  entryIds: string[]
  /** "Alpha b2b Beta", "Excision (Detox)": what the row is called. */
  name: string
  slot: number
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
/** An act's name to compare: accents, capitals and the order inside a back-to-back set aside. */
const actKey = (name: string) => plain(name).split(/\s+(?:b2b|vs\.?|back to back)\s+/).sort().join(' b2b ')

/** The lineup's performances (lib/lineup-display.ts), in lineup order. */
export function lineupActs(lineup: readonly LineupEntry[]): LineupAct[] {
  const slots = new Map(lineup.map((entry) => [entry.id, entry.slot]))
  return displayPerformances([...lineup].sort((a, b) => a.slot - b.slot).map((entry) => ({
    artist: entry.billed_name, position: 'Support', spotify_id: '', spotify_url: '', entry_id: entry.id, set_tag: entry.set_tag, b2b_group: entry.b2b_group,
  }))).map((performance) => {
    const entryIds = performance.entries.map((entry) => entry.entry_id!)
    return { id: entryIds[0], entryIds, name: performanceText(performance).slice(0, SCHEDULE_LABEL_MAX).trim(), slot: slots.get(entryIds[0]) ?? 0 }
  })
}

/** The acts no row has yet, in running-order guess (opener first: billing reversed), for the one-tap names. */
export function unplacedActs(acts: readonly LineupAct[], rows: readonly Pick<EditorRow, 'entryId' | 'label'>[]): LineupAct[] {
  const used = new Set(rows.map((row) => row.entryId).filter(Boolean))
  const named = new Set(rows.map((row) => actKey(row.label)).filter(Boolean))
  return [...acts].sort((a, b) => b.slot - a.slot).filter((act) => !act.entryIds.some((id) => used.has(id)) && !named.has(actKey(act.name)))
}

/** The acts whose name holds every word typed. */
export function searchActs(acts: readonly LineupAct[], text: string): LineupAct[] {
  const words = plain(text).split(' ').filter(Boolean)
  return acts.filter((act) => words.every((word) => plain(act.name).includes(word)))
}

/** Whether a row carries nothing to save: no times, and it was never saved. */
export const isEmptyRow = (row: EditorRow) => !row.id && !row.start && !row.end

/**
 * The lineup entry a typed name means: an exact match (capitals and accents aside) with an act no other row has, so typing "glass
 * pilots" links the row to the artist (artwork, plans) without anyone choosing from a list. A name alone also finds an artist who is
 * only on the lineup inside a back-to-back or labelled set. null when nothing matches.
 */
export function lineupMatch(lineup: readonly LineupEntry[], rows: readonly Pick<EditorRow, 'key' | 'entryId'>[], key: string, text: string): { id: string } | null {
  const wanted = actKey(text)
  if (!wanted) return null
  const used = new Set(rows.filter((row) => row.key !== key).map((row) => row.entryId).filter(Boolean))
  const act = lineupActs(lineup).find((candidate) => !candidate.entryIds.some((id) => used.has(id)) && actKey(candidate.name) === wanted)
  if (act) return { id: act.id }
  const entry = lineup.find((candidate) => !used.has(candidate.id) && plain(candidate.billed_name) === wanted)
  return entry ? { id: entry.id } : null
}

/**
 * The act a row is linked to although its name says someone else, so a renamed row is not saved with the wrong artist unnoticed. A
 * name that still holds one of the act's artists ("Alpha sunrise set") is the same act; null for that and for a row without a link.
 */
export function strayLink(lineup: readonly LineupEntry[], row: Pick<EditorRow, 'entryId' | 'label' | 'kind'>): LineupAct | null {
  const act = row.kind === 'set' && row.entryId && row.label.trim() ? lineupActs(lineup).find((candidate) => candidate.entryIds.includes(row.entryId)) : undefined
  if (!act) return null
  const label = plain(row.label)
  const names = lineup.filter((entry) => act.entryIds.includes(entry.id)).flatMap((entry) => [entry.billed_name, tagLabel(entry.set_tag)]).filter(Boolean)
  return names.some((name) => label.includes(plain(name))) ? null : act
}

/** A stage of the stored festival edition and the name it has now; `join` when it was combined with another stage on purpose. */
export interface StageRename { from: string; to: string; join?: true }

/**
 * The renames after one more: always from a stored name to the last one given, so a stage renamed twice is one rename and one that got
 * its old name back is none. A name that was only made up in this session is no rename. Stages once combined stay so under a later name.
 */
export function noteRename(renames: readonly StageRename[], stored: readonly string[], from: string, to: string, join = false): StageRename[] {
  const joined = join || renames.some((rename) => rename.to === from && rename.join) ? { join: true as const } : {}
  const own = stored.includes(from) && !renames.some((rename) => rename.from === from) ? [{ from, to, ...joined }] : []
  return [...renames.map((rename) => (rename.to === from ? { ...rename, to, ...joined } : rename)), ...own].filter((rename) => rename.from !== rename.to)
}

/** A day of the festival edition as the stage names see it: what it is called in the editor, and its entries. */
export interface StageDay { label: string; schedule: ReadonlyArray<Pick<ScheduleItem, 'kind' | 'label' | 'stage' | 'starts_at' | 'ends_at'>> }

/** The other days with the names their stages have after the renames. */
export function renamedDays(days: readonly StageDay[], renames: readonly StageRename[]): StageDay[] {
  const named = new Map(renames.map((rename) => [rename.from, rename.to]))
  return days.map((day) => ({ ...day, schedule: day.schedule.map((item) => ({ ...item, stage: item.stage ? named.get(item.stage.trim()) ?? item.stage.trim() : null })) }))
}

/** The sets of two stages that would be on at the same time if the stages were one, day by day. A set without an end counts from its start. */
export function joinOverlaps(days: readonly StageDay[], one: string, other: string): Array<{ day: string; sets: [string, string] }> {
  const on = (day: StageDay, stage: string) => day.schedule.filter((item) => item.kind === 'set' && item.stage === stage)
    .map((item) => ({ label: item.label, from: time(item.starts_at), to: item.ends_at ? time(item.ends_at) : time(item.starts_at) + 1 }))
    .sort((a, b) => a.from - b.from)
  return days.flatMap((day) => on(day, one).flatMap((a) => on(day, other).filter((b) => a.from < b.to && b.from < a.to)
    .map((b) => ({ day: day.label, sets: [a.label, b.label] as [string, string] }))))
}
