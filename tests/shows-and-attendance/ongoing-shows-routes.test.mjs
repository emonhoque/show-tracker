// A show that has started stays in Upcoming until it is over, and is in Past from that moment: one list or the other at every instant.
// The real route handlers (Upcoming, Past, a group, My Shows) on the real schema, in the Demo's in-process database; only the session and
// the clock are stand-ins. The rule itself has its cases in show-lifecycle.test.mjs.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server.js'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const lab = globalThis.ongoingShows = {}
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': '',
      '@/lib/supabase/server': `
        const session = () => ({ supabase: Object.create(globalThis.ongoingShows.member), user: { id: globalThis.ongoingShows.memberId } })
        export const getAuthenticatedUser = async () => session()
        export const readAsMember = async (read) => { const own = session(); return { ...own, value: await read(own) } }`,
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const { buildSnapshot } = await import('../../demo/build-snapshot.mjs')
const { DEMO_ROLES } = await import('../../lib/demo/accounts.ts')
const { emptyJournal } = await import('../../lib/demo/journal.ts')
const routes = {
  upcoming: (await import('../../app/api/shows/upcoming/route.ts')).GET,
  past: (await import('../../app/api/shows/past/route.ts')).GET,
  series: (await import('../../app/api/series/[id]/route.ts')).GET,
  mine: (await import('../../app/api/my-shows/route.ts')).GET,
}

let workDir, previousDir, engine, journal = emptyJournal()
const clientOf = (sub) => createClient('https://demo.show-tracker.invalid', 'synthetic', { auth: { persistSession: false }, global: { fetch: async (input, init = {}) => {
  const result = await engine.executeRest({
    method: init.method ?? 'GET', url: new URL(input), headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body) : null, role: 'authenticated',
    claims: { sub, role: 'authenticated', aud: 'authenticated', aal: 'aal1', amr: [{ method: 'password', timestamp: 0 }] }, journal,
  })
  journal = result.journal
  return result.response
} } })

before(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'st-ongoing-'))
  await buildSnapshot({ outDir: join(workDir, 'demo', '.build') })
  previousDir = process.cwd()
  process.chdir(workDir) // the engine finds the snapshot under the working directory
  engine = await import('../../lib/demo/engine.ts')
  lab.memberId = DEMO_ROLES.member.id
  lab.member = clientOf(lab.memberId)
  lab.admin = clientOf(DEMO_ROLES.admin.id)
})
after(async () => {
  await engine?.closeDemoDatabase()
  if (previousDir) process.chdir(previousDir)
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

const done = ({ data, error }) => { assert.equal(error, null, JSON.stringify(error)); return data }
const MINUTE = 60_000
/** Sixty days from now, so the database takes the plans like a member's own; the routes are then asked at the hours of that night. */
const START = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 60 * 86_400_000 + 60 * MINUTE
const iso = (minutes) => new Date(START + minutes * MINUTE).toISOString()

async function addShow(title, { start = 0, timetable = [], series = null, status = null } = {}) {
  const [show] = done(await lab.admin.from('shows').insert({ title, date_time: iso(start), time_local: '20:00', venue: 'Synthetic Hall', city: 'Boston', series_id: series }).select('id'))
  if (timetable.length) done(await lab.admin.from('show_schedule_items').insert(timetable.map(([kind, from, until = null], index) => ({ show_id: show.id, kind, label: `Entry ${index + 1}`, starts_at: iso(from), ends_at: until === null ? null : iso(until) }))))
  done(await lab.member.rpc('set_my_rsvp', { p_show_id: show.id, p_status: 'going' }))
  if (status) done(await lab.admin.rpc('set_show_lifecycle', { p_show_id: show.id, p_action: status, p_expected: { lifecycle_status: null, date_time: iso(start) } }))
  return show.id
}

const read = async (route, query = '', context) => {
  const response = await route(new NextRequest(`http://localhost/api/x${query}`), context)
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return body
}

/** Every page of the Past list. */
async function pastList(query) {
  const shows = []
  let first
  for (let page = 1; ; page++) {
    const body = await read(routes.past, `?page=${page}&limit=35&${query}`)
    first ??= body
    assert.equal(body.pagination.total, first.pagination.total)
    shows.push(...body.shows)
    if (!body.pagination.hasNext) return { shows, total: first.pagination.total }
  }
}

test('at every instant a started show is in exactly one list, and the group and My Shows agree', async (t) => {
  const [group] = done(await lab.admin.from('show_series').insert({ name: 'Synthetic Weekend', type: 'festival' }).select('id'))
  // [what it is, its show, the minute after START at which it moves to Past]
  const cases = [
    ['an opener with an end and a headliner without one', { timetable: [['doors', -60], ['set', 0, 45], ['set', 75]] }, 240],
    ['a headliner with an end', { timetable: [['set', 0, 45], ['set', 75, 165]] }, 165],
    ['a meet and greet only', { timetable: [['other', -30, 15]] }, 240],
    ['no timetable', {}, 240],
    ['past midnight, longer than four hours', { timetable: [['set', 0, 120], ['set', 150, 390]] }, 390],
    ['a festival day whose last set has no end', { series: group.id, timetable: [['set', 0, 60], ['set', 420, 510], ['set', 540]] }, 600],
    ['the next day of that festival', { series: group.id, start: 1440, timetable: [['set', 1440, 1500], ['set', 1530]] }, 1680],
  ]
  const shows = []
  for (const [name, show, ends] of cases) shows.push({ name, ends, start: show.start ?? 0, id: await addShow(name, show) })
  const cancelled = await addShow('cancelled', { status: 'cancel' })
  const postponed = await addShow('postponed', { status: 'postpone' })

  t.mock.timers.enable({ apis: ['Date'], now: START })
  for (const minute of [46, 165, 240, 389, 511, 600, 1440 + 61, 1680]) {
    t.mock.timers.setTime(START + minute * MINUTE)
    const label = `at ${minute} minutes`
    const upcoming = await read(routes.upcoming)
    const past = await pastList('sort=latest')
    const pastSoonest = await pastList('sort=soonest&search=e&rsvp=going')
    const mine = await read(routes.mine, '?year=all')
    const seriesShows = (await read(routes.series, '', { params: Promise.resolve({ id: group.id }) })).shows

    const ids = past.shows.map((show) => show.id)
    assert.equal(new Set(ids).size, ids.length, `${label}: no show twice in Past`)
    assert.equal(ids.length, past.total, `${label}: every page together holds the total`)
    const narrowed = pastSoonest.shows.map((show) => show.id)
    assert.equal(new Set(narrowed).size, narrowed.length)
    assert.equal(narrowed.length, pastSoonest.total)

    for (const { name, id, start, ends } of shows) {
      const ongoing = minute >= start && minute < ends
      const listed = upcoming.find((show) => show.id === id)
      assert.equal(Boolean(listed), minute < ends, `${label}, ${name}: in Upcoming`)
      assert.equal(ids.includes(id), minute >= ends, `${label}, ${name}: in Past`)
      assert.equal(narrowed.includes(id), minute >= ends, `${label}, ${name}: in Past, searched and filtered`)
      const until = ongoing ? iso(ends) : undefined
      assert.equal(listed?.ongoingUntil, until, `${label}, ${name}: marked with its end`)
      assert.equal(mine.upcoming.find((show) => show.id === id)?.ongoingUntil, until, `${label}, ${name}: My Shows`)
      assert.equal(mine.past.some((show) => show.id === id), minute >= ends, `${label}, ${name}: My Shows, past`)
      const inGroup = seriesShows.find((show) => show.id === id)
      if (inGroup) assert.equal(inGroup.ongoingUntil, until, `${label}, ${name}: the group`)
    }
    assert.ok(ids.includes(cancelled) && !upcoming.some((show) => show.id === cancelled), `${label}: a cancelled show is never ongoing`)
    assert.ok(!ids.includes(postponed) && !upcoming.find((show) => show.id === postponed)?.ongoingUntil, `${label}: nor is a postponed one`)
  }
})
