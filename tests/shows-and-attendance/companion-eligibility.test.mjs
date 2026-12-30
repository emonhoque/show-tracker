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

/** A session client over plain rows. Each test gets its own tables. */
function client(tables) {
  return {
    from(table) {
      const filters = []
      let joined = null
      let grouped = false
      let offDays = false
      let ordered = null
      const builder = {
        select(columns) { if (/rsvps!inner/.test(columns)) joined = 'rsvps'; grouped = /group:show_series\(.*days:shows\(/.test(columns); return builder },
        eq(column, value) { filters.push([column, (v) => v === value]); return builder },
        is(column, value) {
          if (column === 'group.days.lifecycle_status') offDays = true
          else filters.push([column, (v) => (v ?? null) === value])
          return builder
        },
        in(column, values) { filters.push([column, (v) => values.includes(v)]); return builder },
        gte(column, value) { filters.push([column, (v) => Date.parse(v) >= Date.parse(value)]); return builder },
        lte(column, value) { filters.push([column, (v) => Date.parse(v) <= Date.parse(value)]); return builder },
        order(column) { ordered = column; return builder },
        then(resolve, reject) {
          try {
            let rows = (tables[table] ?? []).map((row) => ({ ...row }))
            const own = filters.filter(([column]) => !column.includes('.'))
            const nested = filters.filter(([column]) => column.includes('.'))
            rows = rows.filter((row) => own.every(([column, test]) => test(row[column])))
            if (joined) {
              rows = rows.map((row) => ({
                ...row,
                [joined]: (tables[joined] ?? []).filter((r) => r.show_id === row.id && nested.every(([column, test]) => test(r[column.split('.')[1]]))),
              })).filter((row) => row[joined].length > 0)
            }
            const withInformation = (row) => ({ ...row, schedule: (tables.show_schedule_items ?? []).filter((item) => item.show_id === row.id), companion: (tables.show_companion ?? []).find((own) => own.show_id === row.id) ?? null })
            if (grouped) rows = rows.map((row) => {
              const group = (tables.show_series ?? []).find((series) => series.id === row.series_id)
              return { ...withInformation(row), group: group ? { ...group, days: tables.shows.filter((day) => day.series_id === group.id && !(offDays && day.lifecycle_status)).map(withInformation) } : null }
            })
            if (ordered) rows.sort((a, b) => String(a[ordered]).localeCompare(String(b[ordered])))
            resolve({ data: rows, error: null })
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
