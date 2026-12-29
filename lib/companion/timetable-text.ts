import { readCsv } from '@/lib/data-transfer/csv'
import { looseKey } from '@/lib/loose-key'

/*
 * Reads a published festival timetable (FT-0174, FT-0332): pasted from a website, typed, or a CSV or JSON table made from a poster. It only reads:
 * which festival day, lineup artist and existing set a line means is decided in timetable-import.ts, and nothing is saved before an
 * administrator approves it. A line that cannot be read is reported with its number, never guessed at or dropped silently. Pure.
 *
 *   Friday                         a day: a weekday, a date or "Day 1", for everything under it
 *   Main Stage                     a stage, for everything under it
 *   9:00 PM - 10:15 PM Alpha b2b Beta (Sunset set)
 *   Alpha 9-10:15pm @ Main Stage
 *
 * A table needs a header row with at least an act and a start (day, stage, act, start, end, label, type).
 */

export const TIMETABLE_MAX_CHARS = 200_000
export const TIMETABLE_MAX_SETS = 1_000

/** A day as written: exact, or as little as a weekday. */
export interface WrittenDay { iso?: string; month?: number; date?: number; weekday?: number; nth?: number }
export interface ReadSet {
  /** The line of the text or table, from 1. */
  line: number
  day: WrittenDay | null
  stage: string | null
  act: string
  /** "Sunset set" in "Alpha (Sunset set)". */
  label: string | null
  kind: 'doors' | 'set' | 'other'
  /** `HH:mm`. */
  start: string
  end: string | null
  /** The calendar date written with the start itself ("2026-09-19 00:30"), which wins over the day. */
  startDate: string | null
  /** AM or PM was not written and is worked out from the running order. */
  guessed: boolean
}
export interface ReadProblem { line: number; text: string; message: string }
export interface TimetableText { sets: ReadSet[]; problems: ReadProblem[] }

// ---- Times -------------------------------------------------------------------------------------------------------------

interface Clock { hour: number; minute: number; half: 'a' | 'p' | null; zero: boolean }
/** Minutes or an AM/PM make a number a time, so "2 Chainz" and "Blink-182" stay names. */
const CLOCK = String.raw`(?:noon|midnight|\d{1,2}[:.]\d{2}(?:\s*[ap]\.?m\b\.?|[ap]\b)?(?![\d:])|\d{1,2}\s*[ap]\.?m\b\.?)`
const UNTIL = String.raw`\s*(?:-|–|—|\bto\b|\buntil\b|\btill?\b)\s*`
const RANGE = new RegExp(String.raw`(?<![\w:.])(${CLOCK}|\d{1,2})${UNTIL}(${CLOCK})(?!\w)`, 'i')
const SINGLE = new RegExp(String.raw`(?<![\w:.])(${CLOCK})(?!\w)`, 'i')

function readClock(text: string): Clock | null {
  const word = text.trim().toLowerCase()
  if (word === 'noon') return { hour: 12, minute: 0, half: 'p', zero: false }
  if (word === 'midnight') return { hour: 12, minute: 0, half: 'a', zero: false }
  const [, hours, minutes, half] = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?m?\.?$/.exec(word) ?? []
  if (!hours) return null
  const [hour, minute] = [Number(hours), Number(minutes ?? 0)]
  if (minute > 59 || hour > 24 || (half && (hour < 1 || hour > 12))) return null
  return { hour: hour === 24 ? 0 : hour, minute, half: (half as 'a' | 'p' | undefined) ?? null, zero: /^0\d/.test(hours) || hour === 0 || hour === 24 }
}
const DAY = 24 * 60
/** Minutes after midnight, with a half chosen for a clock that names none. */
const minutesOf = (clock: Clock, half: 'a' | 'p' | null = clock.half) => (half ? (clock.hour % 12) + (half === 'p' ? 12 : 0) : clock.hour) * 60 + clock.minute
const written = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
/** How long after `from` the clock next shows `to`. */
const ahead = (from: number, to: number) => (to - from + DAY) % DAY || DAY

interface Draft extends Omit<ReadSet, 'start' | 'end' | 'guessed'> { from: Clock; to: Clock | null }

/** Settles AM and PM over the whole timetable: it is one source with one way of writing times. */
function settle(drafts: readonly Draft[]): ReadSet[] {
  const clocks = drafts.flatMap(({ from, to }) => (to ? [from, to] : [from]))
  const whole = clocks.every((clock) => !clock.half) && clocks.some((clock) => clock.zero || clock.hour > 12)
  const lastOn = new Map<string, number>()
  return drafts.map(({ from, to, ...rest }) => {
    let start: number
    let guessed = false
    if (whole || from.half || from.hour > 12 || from.hour === 0) start = minutesOf(from)
    else if (to?.half) {
      // "9 - 10:15 PM" and "11 - 12:30 AM": the start is the one that makes the shorter set.
      const [am, pm] = [minutesOf(from, 'a'), minutesOf(from, 'p')]
      start = ahead(am, minutesOf(to)) < ahead(pm, minutesOf(to)) ? am : pm
    } else {
      // Nothing says which half: the next one in the running order of its stage; the first of a stage is in the afternoon or evening.
      guessed = true
      const place = `${JSON.stringify(rest.day)}|${looseKey(rest.stage)}`
      const before = lastOn.get(place)
      const [am, pm] = [minutesOf(from, 'a'), minutesOf(from, 'p')]
      start = before === undefined ? pm : (am - before + DAY) % DAY < (pm - before + DAY) % DAY ? am : pm
    }
    lastOn.set(`${JSON.stringify(rest.day)}|${looseKey(rest.stage)}`, start)
    let end: number | null = null
    if (to) {
      if (whole || to.half || to.hour > 12 || to.hour === 0) end = minutesOf(to)
      else end = ahead(start, minutesOf(to, 'a')) < ahead(start, minutesOf(to, 'p')) ? minutesOf(to, 'a') : minutesOf(to, 'p')
    }
    return { ...rest, start: written(start), end: end === null ? null : written(end), guessed }
  })
}

// ---- Days --------------------------------------------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`
const two = (value: number) => String(value).padStart(2, '0')

/** A text that is a day and nothing else, or null: a stage called "Friday Stage" is not one. */
export function readDay(text: string): WrittenDay | null {
  let rest = ` ${text.toLowerCase()} `
  const day: WrittenDay = {}
  const take = (pattern: RegExp, found: (match: RegExpExecArray) => void) => {
    const match = pattern.exec(rest)
    if (!match) return
    found(match)
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`
  }
  take(/\b(\d{4})-(\d{2})-(\d{2})\b(?:t[\d:.]*z?)?/, ([, year, month, date]) => { day.iso = `${year}-${month}-${date}` })
  if (!day.iso) {
    take(new RegExp(String.raw`\b${MONTH}\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?`), ([, month, date, year]) => {
      day.month = MONTHS.indexOf(month.slice(0, 3)) + 1; day.date = Number(date)
      if (year) day.iso = `${year}-${two(day.month)}-${two(day.date)}`
    })
    if (!day.month) take(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH}(?:,?\s+(\d{4})\b)?`), ([, date, month, year]) => {
      day.month = MONTHS.indexOf(month.slice(0, 3)) + 1; day.date = Number(date)
      if (year) day.iso = `${year}-${two(day.month)}-${two(day.date)}`
    })
    if (!day.month) take(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/, ([, month, date, year]) => {
      if (Number(month) > 12 || Number(date) > 31) return
      day.month = Number(month); day.date = Number(date)
      if (year) day.iso = `${year.length === 2 ? `20${year}` : year}-${two(day.month)}-${two(day.date)}`
    })
  }
  take(/\b(sun|mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?)(?:day)?\b/, ([, name]) => { day.weekday = WEEKDAYS.indexOf(name.slice(0, 3)) })
  take(/\bday\s*(\d{1,2}|one|two|three|four|five)\b/, ([, nth]) => { day.nth = ['one', 'two', 'three', 'four', 'five'].indexOf(nth) + 1 || Number(nth) })
  if (/[\p{L}\p{N}]/u.test(rest)) return null
  return Object.keys(day).length ? day : null
}

// ---- Acts --------------------------------------------------------------------------------------------------------------

const STAGE_WORD = /\b(stage|tent|arena|floor|room|garden|terrace|barn|dome|hangar|field|yard|deck|pavilion|theat(?:er|re))\b/i
const DOORS = /^(doors?|gates?)(\s+(open|opens|opening))?$/i
const trim = (text: string) => text.replace(/^[\s\-–—|:;,•·*>@]+|[\s\-–—|:;,•·*@]+$/g, '').replace(/\s+/g, ' ')

/** "Alpha (Sunset set)" as the act and what stands behind it in brackets. */
function splitBrackets(text: string): { act: string; inside: string[] } {
  const inside: string[] = []
  let act = text
  for (let match = /\s*[([]([^()[\]]+)[)\]]\s*$/.exec(act); match && match.index > 0; match = /\s*[([]([^()[\]]+)[)\]]\s*$/.exec(act)) {
    inside.unshift(match[1].trim())
    act = act.slice(0, match.index)
  }
  return { act: trim(act), inside }
}

// ---- Tables ------------------------------------------------------------------------------------------------------------

const COLUMNS: Record<string, readonly string[]> = {
  day: ['day', 'date', 'festival day', 'show'], stage: ['stage', 'stage name', 'room'], act: ['act', 'artist', 'artists', 'performer', 'name', 'title', 'set'],
  start: ['start', 'starts', 'start time', 'starts at', 'time', 'from', 'set time'], end: ['end', 'ends', 'end time', 'ends at', 'to', 'until'],
  label: ['label', 'set label', 'special', 'special set', 'note'], type: ['type', 'kind'],
}
const columnOf = (header: string) => Object.entries(COLUMNS).find(([, names]) => names.includes(looseKey(header.replace(/_/g, ' '))))?.[0] ?? null

function readRecord(line: number, cells: ReadonlyMap<string, string>, sets: Draft[], problems: ReadProblem[]) {
  const cell = (name: string) => cells.get(name)?.trim() ?? ''
  const text = [...cells.values()].map((value) => value.trim()).filter(Boolean).join(' | ')
  const fail = (message: string) => { problems.push({ line, text, message }) }
  const kind = /^(doors?|gates?)$/i.test(cell('type')) || DOORS.test(cell('act')) ? 'doors' : /^other$/i.test(cell('type')) ? 'other' : 'set'
  const { act, inside } = splitBrackets(cell('act'))
  if (!act && kind !== 'doors') return fail('No act.')
  const [, startDate, startClock] = /^(\d{4}-\d{2}-\d{2})[T ]+(.+)$/.exec(cell('start')) ?? [null, null, cell('start')]
  const range = RANGE.exec(startClock)
  const from = readClock(range ? range[1] : startClock)
  const endText = range ? range[2] : cell('end').replace(/^\d{4}-\d{2}-\d{2}[T ]+/, '')
  const to = endText ? readClock(endText) : null
  if (!from) return fail(startClock ? `“${startClock}” is not a time.` : 'No start time.')
  if (endText && !to) return fail(`“${endText}” is not a time.`)
  const day = cell('day') ? readDay(cell('day')) : null
  if (cell('day') && !day) return fail(`“${cell('day')}” is not a day.`)
  sets.push({ line, day, stage: trim(cell('stage')) || null, act: act || 'Doors', label: trim(cell('label')) || inside.at(-1) || null, kind, from, to, startDate })
}

function readTable(rows: ReadonlyArray<{ line: number; cells: readonly string[] }>, sets: Draft[], problems: ReadProblem[]) {
  const columns = rows[0].cells.map(columnOf)
  for (const { line, cells } of rows.slice(1)) {
    if (cells.every((value) => !value.trim())) continue
    // The first column of a kind wins, so "Artist" beside "Set" keeps the artist.
    const named = new Map<string, string>()
    columns.forEach((name, index) => { if (name && !named.has(name)) named.set(name, cells[index] ?? '') })
    readRecord(line, named, sets, problems)
  }
}

const splitBy = (line: string, mark: string) => (mark === '|' ? line.trim().replace(/^\||\|$/g, '') : line).split(mark)
const isHeader = (cells: readonly string[]) => { const names = cells.map(columnOf); return names.includes('act') && names.includes('start') }

function readJson(text: string, sets: Draft[], problems: ReadProblem[]): boolean {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return false }
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw).find(Array.isArray) as unknown[] | undefined : undefined
  if (!list) return false
  list.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const named = new Map<string, string>()
    for (const [key, value] of Object.entries(item)) {
      const name = columnOf(key)
      if (name && !named.has(name) && value !== null) named.set(name, Array.isArray(value) ? value.join(' b2b ') : String(value))
    }
    readRecord(index + 1, named, sets, problems)
  })
  return true
}

// ---- Free text ---------------------------------------------------------------------------------------------------------

interface Line { line: number; text: string; span: { from: Clock; to: Clock | null } | null; rest: string; gap: boolean }

function readLines(input: string): Line[] {
  const lines: Line[] = []
  let gap = true
  input.split(/\r?\n/).forEach((raw, index) => {
    const text = raw.replace(/\s+/g, ' ').trim()
    if (!text) { gap = true; return }
    const match = RANGE.exec(text) ?? SINGLE.exec(text)
    const from = match ? readClock(match[1]) : null
    const span = match && from ? { from, to: match[2] ? readClock(match[2]) : null } : null
    lines.push({ line: index + 1, text, span, gap, rest: span ? trim(`${trim(text.slice(0, match!.index))} | ${trim(text.slice(match!.index + match![0].length))}`) : trim(text.replace(/^#+/, '')) })
    gap = false
  })
  return lines
}

function readFreeText(input: string, knownStages: readonly string[], sets: Draft[], problems: ReadProblem[]) {
  const lines = readLines(input)
  const known = new Set(knownStages.map(looseKey))
  // A time alone on its line belongs to the name above it or below it: whichever the text does throughout. The last one has a name on one side only.
  const alone = lines.filter((line) => line.span && !line.rest)
  const lastAlone = alone.at(-1)
  const after = lastAlone ? lines[lines.indexOf(lastAlone) + 1] : undefined
  const nameBelow = Boolean(after && !after.span && !after.gap)
  let day: WrittenDay | null = null
  let stage: string | null = null

  const push = (line: Line, act: string, span: NonNullable<Line['span']>) => {
    const parts = act.split(/\s*[|\t]\s*/).map(trim).filter(Boolean)
    let place: string | null = null
    let label: string | null = null
    const names = parts.filter((part) => {
      if (parts.length > 1 && place === null && (known.has(looseKey(part)) || STAGE_WORD.test(part))) { place = part; return false }
      return true
    })
    // "Eta 6 PM @ Forest": what stands behind the time is the stage, unless it is only a note in brackets.
    if (names.length === 2 && place === null && !/^[([]/.test(names[1])) place = names.pop()!
    let name = names.join(' ')
    const at = /^(.*\S)\s+@\s+(\S.*)$/.exec(name)
    if (at) { name = at[1]; place ??= trim(at[2]) }
    const { act: who, inside } = splitBrackets(name)
    // Show Tracker's own copied times put the stage last: "Alpha (Sunset set) (Forest)".
    if (inside.length > 1 && place === null) place = inside.pop()!
    for (const note of inside) {
      if (place === null && (known.has(looseKey(note)) || STAGE_WORD.test(note))) place = note
      else label = note
    }
    if (!who) { problems.push({ line: line.line, text: line.text, message: 'No act beside this time.' }); return }
    sets.push({ line: line.line, day, stage: place ?? stage, act: who, label, kind: DOORS.test(who) ? 'doors' : 'set', from: span.from, to: span.to, startDate: null })
  }

  lines.forEach((line, index) => {
    if (line.span) {
      if (line.rest) return push(line, line.rest, line.span)
      const beside = nameBelow ? lines[index + 1] : lines[index - 1]
      if (!beside || beside.span || !isName(beside)) problems.push({ line: line.line, text: line.text, message: 'No act beside this time.' })
      else push(line, beside.rest, line.span)
      return
    }
    // The name of a time that stands alone was, or will be, read with it.
    const own = nameBelow ? lines[index - 1] : lines[index + 1]
    if (own?.span && !own.rest && isName(line)) return
    const parts = line.rest.split(/\s*[|·:]\s*|\s+[-–—]\s+/).map(trim).filter(Boolean)
    const dayPart = [line.rest, ...parts].map((part) => ({ part, day: readDay(part) })).find((found) => found.day)
    if (dayPart) {
      day = dayPart.day
      stage = null
      const other = dayPart.part === line.rest ? undefined : parts.find((part) => part !== dayPart.part && (known.has(looseKey(part)) || STAGE_WORD.test(part)))
      if (other) stage = other
      return
    }
    const name = trim(line.rest.replace(/^stage\s*:\s*/i, ''))
    // A heading: it says so, or it stands above a time where a new part begins.
    const heads = known.has(looseKey(name)) || STAGE_WORD.test(name) || /:$|^#/.test(line.text) || /^stage\s*:/i.test(line.rest)
      || ((line.gap || index === 0 || (!lines[index - 1].span && lines[index - 1].gap)) && Boolean(lines[index + 1]?.span))
    if (heads && name) stage = name
    else problems.push({ line: line.line, text: line.text, message: 'No time on this line.' })
  })

  // A word in brackets behind three acts or more is where they play, not what they play.
  const behind = new Map<string, Set<string>>()
  for (const set of sets) if (set.label && !set.stage) behind.set(looseKey(set.label), (behind.get(looseKey(set.label)) ?? new Set()).add(looseKey(set.act)))
  for (const set of sets) if (set.label && !set.stage && behind.get(looseKey(set.label))!.size >= 3) { set.stage = set.label; set.label = null }

  function isName(line: Line): boolean {
    return !readDay(line.rest) && !known.has(looseKey(line.rest)) && !/\bstage\b/i.test(line.rest)
  }
}

/** Reads the whole text. `knownStages` are the festival's stages, so that a heading or bracket with one of their names is taken as a stage. */
export function readTimetable(input: string, knownStages: readonly string[] = []): TimetableText {
  const text = input.replace(/^\uFEFF/, '').slice(0, TIMETABLE_MAX_CHARS)
  const sets: Draft[] = []
  const problems: ReadProblem[] = []
  if (!text.trim()) return { sets: [], problems }
  if (/^\s*[[{]/.test(text) && readJson(text, sets, problems)) return { sets: settle(sets).slice(0, TIMETABLE_MAX_SETS), problems }
  const lines = text.split(/\r?\n/)
  const first = lines.find((line) => line.trim())!
  // Copied from a spreadsheet (tabs) or a chat (a table of bars): no quotation marks to read. Everything else is CSV.
  const mark = ['\t', '|'].find((candidate) => isHeader(splitBy(first, candidate)))
  const csv = mark ? null : readCsv(text)
  if (mark) readTable(lines.flatMap((line, index) => (line.trim() && !/^[\s|:-]+$/.test(line) ? [{ line: index + 1, cells: splitBy(line, mark) }] : [])), sets, problems)
  else if (csv && csv.length > 0 && isHeader(csv[0].cells)) readTable(csv, sets, problems)
  else readFreeText(text, knownStages, sets, problems)
  if (sets.length > TIMETABLE_MAX_SETS) problems.push({ line: sets[TIMETABLE_MAX_SETS].line, text: '', message: `Only the first ${TIMETABLE_MAX_SETS.toLocaleString('en-US')} sets are read.` })
  return { sets: settle(sets.slice(0, TIMETABLE_MAX_SETS)), problems }
}
