// Event Companion eligibility (DEC-624): only a member marked Going gets the temporary Concert or Festival entry; Maybe, Not
// going and no answer never do; Going on any day of a festival edition qualifies the edition. This runs the real
// readCompanionNav (lib/companion/read.server.ts) against an in-memory session client that applies the same filters
// PostgREST would (eq, in, gte, lte, order, and the inner-joined RSVP filter). The database's own row rules are in
// tests/db/features/event-companion-database.mjs.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { shortCircuit: true, url: 'data:text/javascript,' }
    return next(specifier, context)
  },
})

const { readCompanionNav } = await import('../../lib/companion/read.server.ts')

const ME = '17200000-0000-4000-8000-0000000000d1'
const OTHER = '17200000-0000-4000-8000-0000000000d2'
const id = (n) => `17200000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** What was asked for: one entry per read, with its table, its columns and how many timetable entries it brought. */
const asked = []
const at = (value) => (value === 'infinity' ? Infinity : value === '-infinity' ? -Infinity : Date.parse(value))

/** A session client over plain rows, with the joins the reader names. Each test gets its own tables. */
function client(tables) {
  return {
    from(table) {
      const filters = []
      const orders = {}
      const limits = {}
      let columns = ''
      const where = (column, test) => { filters.push([column, test]); return builder }
      const of = (name, row, column) => filters.filter(([key]) => key.startsWith(`${name}.`)).every(([key, test]) => test(row[key.slice(name.length + 1)], column))
      const builder = {
        select(list) { columns = list; return builder },
        eq: (column, value) => where(column, (v) => v === value),
        neq: (column, value) => where(column, (v) => v !== value),
        is: (column, value) => where(column, (v) => (v ?? null) === value),
        in: (column, values) => where(column, (v) => values.includes(v)),
        gte: (column, value) => where(column, (v) => at(v) >= at(value)),
        lte: (column, value) => where(column, (v) => at(v) <= at(value)),
        lt: (column, value) => where(column, (v) => v != null && at(v) < at(value)),
        gt: (column, value) => where(column, (v) => v != null && at(v) > at(value)),
        order(column, { referencedTable = '', ascending = true } = {}) { orders[referencedTable] = [column, ascending ? 1 : -1]; return builder },
        limit(count, { referencedTable = '' } = {}) { limits[referencedTable] = count; return builder },
        then(resolve, reject) {
          try {
            const arranged = (name, rows) => {
              const [column, way] = orders[name] ?? []
              return (column ? [...rows].sort((x, y) => way * (at(x[column]) - at(y[column]))) : rows).slice(0, limits[name] ?? Infinity)
            }
            let sets = 0
            const joined = (row) => {
              const whole = { ...row }
              for (const [, alias] of columns.matchAll(/(\w+):show_schedule_items\(/g)) {
                whole[alias] = arranged(alias, (tables.show_schedule_items ?? []).filter((item) => item.show_id === row.id && of(alias, item)))
                sets += whole[alias].length
              }
              whole.companion = (tables.show_companion ?? []).find((own) => own.show_id === row.id) ?? null
              if (columns.includes('group:show_series(')) whole.group = (tables.show_series ?? []).find((series) => series.id === row.series_id) ?? null
              if (columns.includes('rsvps!inner(')) whole.rsvps = (tables.rsvps ?? []).filter((answer) => answer.show_id === row.id && of('rsvps', answer))
              return whole
            }
            const own = filters.filter(([column]) => !column.includes('.'))
            const rows = (tables[table] ?? []).filter((row) => own.every(([column, test]) => test(row[column]))).map(joined).filter((row) => !row.rsvps || row.rsvps.length > 0)
            asked.push({ table, columns, rows: rows.length, sets })
            resolve({ data: arranged('', rows), error: null })
          } catch (error) { reject(error) }
        },
      }
      return builder
    },
  }
}

// Saturday 12 June 2027, 9:00 PM Eastern (summer time): a concert that began at 8:00 PM is on.
const NOW = new Date('2027-06-13T01:00:00.000Z')
const CONCERT = { id: id(1), slug: 'tonight', title: 'Tonight', date_time: '2027-06-13T00:00:00.000Z', series_id: null }

function concertTables(status) {
  return {
    shows: [CONCERT],
    rsvps: [
      ...(status ? [{ show_id: CONCERT.id, user_id: ME, status }] : []),
      { show_id: CONCERT.id, user_id: OTHER, status: 'going' },
    ],
  }
}

test('a concert qualifies only when the member is marked Going', async () => {
  const going = await readCompanionNav(client(concertTables('going')), ME, NOW)
  assert.equal(going.length, 1)
  assert.equal(going[0].kind, 'show')
  assert.equal(going[0].id, CONCERT.id)
  for (const status of ['maybe', 'not_going', null]) {
    const events = await readCompanionNav(client(concertTables(status)), ME, NOW)
    assert.deepEqual(events, [], `status ${status ?? 'none'} must not qualify (another member's Going never counts)`)
  }
})

test('a postponed or cancelled show opens nothing, and a festival opens on the days that take place (FT-0293)', async () => {
  for (const lifecycle_status of ['postponed', 'cancelled']) {
    const tables = concertTables('going')
    tables.shows = [{ ...CONCERT, lifecycle_status }]
    assert.deepEqual(await readCompanionNav(client(tables), ME, NOW), [], lifecycle_status)
    const festival = festivalTables(DAYS.map((d) => [d, 'going']))
    festival.shows = festival.shows.map((show) => (show.id === DAYS[0].id ? { ...show, lifecycle_status } : show))
    const [event] = await readCompanionNav(client(festival), ME, new Date('2027-06-12T18:00:00.000Z'))
    assert.equal(event.id, FESTIVAL.id)
    assert.ok(Date.parse(event.opensAt) > Date.parse(FRIDAY), 'Friday is off, so the festival opens on Saturday')
  }
})

test('an administrator hiding the show removes it even for a Going member', async () => {
  const tables = { ...concertTables('going'), show_companion: [{ show_id: CONCERT.id, details: null, hidden: true }] }
  assert.deepEqual(await readCompanionNav(client(tables), ME, NOW), [])
})

// A three-day festival, Friday 11 to Sunday 13 June 2027, gates 1:00 PM Eastern each day; now is Friday 2:00 PM.
const FESTIVAL = { id: id(50), slug: 'fest', name: 'Fest', type: 'festival' }
const FRIDAY = '2027-06-11T17:00:00.000Z'
const day = (n, date_time) => ({ id: id(60 + n), slug: `fest-${n}`, title: `Fest day ${n}`, date_time, series_id: FESTIVAL.id })
const DAYS = [day(1, FRIDAY), day(2, '2027-06-12T17:00:00.000Z'), day(3, '2027-06-13T17:00:00.000Z')]
// Last year's edition of the same group.
const LAST_YEAR = day(9, '2026-06-12T17:00:00.000Z')
const FRIDAY_AFTERNOON = new Date('2027-06-11T18:00:00.000Z')

function festivalTables(rsvps) {
  return { shows: [...DAYS, LAST_YEAR], show_series: [FESTIVAL], rsvps: rsvps.map(([show, status]) => ({ show_id: show.id, user_id: ME, status })) }
}

test('Going on any day of the edition qualifies the festival, including a day later in the edition', async () => {
  for (const goingDay of DAYS) {
    const events = await readCompanionNav(client(festivalTables([[goingDay, 'going']])), ME, FRIDAY_AFTERNOON)
    assert.equal(events.length, 1, `Going on ${goingDay.title} only`)
    assert.equal(events[0].kind, 'festival')
    assert.equal(events[0].id, FESTIVAL.id)
  }
})

test('Maybe on every day of a festival does not qualify, nor does Going to last year\'s edition', async () => {
  const maybe = festivalTables(DAYS.map((d) => [d, 'maybe']))
  assert.deepEqual(await readCompanionNav(client(maybe), ME, FRIDAY_AFTERNOON), [])
  const lastYear = festivalTables([[LAST_YEAR, 'going'], ...DAYS.map((d) => [d, 'not_going'])])
  assert.deepEqual(await readCompanionNav(client(lastYear), ME, FRIDAY_AFTERNOON), [])
})

test('a festival day is part of its festival, never a separate concert entry', async () => {
  const events = await readCompanionNav(client(festivalTables(DAYS.map((d) => [d, 'going']))), ME, FRIDAY_AFTERNOON)
  assert.deepEqual(events.map((event) => event.kind), ['festival'])
})

test('a festival is read once, however many of its days and sets there are, and an ordinary night asks one question', async () => {
  asked.length = 0
  await readCompanionNav(client(concertTables('going')), ME, NOW)
  assert.equal(asked.length, 1)

  const tables = festivalTables(DAYS.map((day) => [day, 'going']))
  const days = tables.shows.filter((show) => show.series_id)
  const set = (show, minute, extra = {}) => ({ show_id: show.id, kind: 'set', starts_at: new Date(Date.parse(show.date_time) + minute * 60_000).toISOString(), ends_at: new Date(Date.parse(show.date_time) + (minute + 45) * 60_000).toISOString(), ...extra })
  tables.show_schedule_items = days.flatMap((show) => [{ show_id: show.id, kind: 'doors', starts_at: new Date(Date.parse(show.date_time) - 3_600_000).toISOString(), ends_at: null },
    ...Array.from({ length: 200 }, (_, n) => set(show, n * 2)), set(show, 500, { ends_at: null })])
  asked.length = 0
  const [event] = await readCompanionNav(client(tables), ME, FRIDAY_AFTERNOON)
  assert.equal(asked.length, 2)
  assert.deepEqual([asked[1].rows, asked[1].sets], [days.length, days.length * 3], 'each day once, with the entries that bound it only')
  assert.doesNotMatch(asked.map(({ columns }) => columns).join(), /label|stage|artist/)
  const edition = days.filter((show) => show.date_time > '2027').sort((x, y) => x.date_time.localeCompare(y.date_time))
  const last = edition.at(-1)
  assert.equal(event.closesAt, new Date(Date.parse(last.date_time) + (500 + 60 + 120) * 60_000).toISOString(), 'the last set has no end and counts an hour, then the two hours of grace')
  assert.equal(event.launch[0].from, new Date(Date.parse(edition[0].date_time) - 3_600_000).toISOString(), 'from the doors')
})

test('the window is the one the whole timetable gives, whatever the entries are', async () => {
  const { showWindow, launchWindow } = await import('../../lib/show-lifecycle.ts')
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let turn = 0; turn < 200; turn++) {
    const tables = concertTables('going')
    const start = Date.parse(CONCERT.date_time)
    const when = (from, to) => new Date(start + (from + random() * (to - from)) * 3_600_000).toISOString()
    tables.show_schedule_items = Array.from({ length: Math.floor(random() * 7) }, () => ({ show_id: CONCERT.id, kind: ['doors', 'set', 'set', 'other'][Math.floor(random() * 4)], starts_at: when(-4, 5), ends_at: random() < 0.5 ? null : when(5, 9) }))
    const [event] = await readCompanionNav(client(tables), ME, NOW)
    assert.deepEqual({ opensAt: event.opensAt, closesAt: event.closesAt, launch: event.launch }, { ...showWindow(CONCERT.date_time, tables.show_schedule_items), launch: [launchWindow(CONCERT.date_time, tables.show_schedule_items)] })
  }
})
