// The start times of a venue's shows on the clock of its new time zone, and the badges held because of it (FT-0404, DR-519).
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { answerMeaning, planCorrection, isAnswered, isChanged, movesClock, needsAnswer, outcomeOf, sameClock } = await import('../../lib/venue-dates/plan.ts')
const { awardsToWrite, datesToCheck } = await import('../../lib/achievements/holds.ts')

const LA = 'America/Los_Angeles'
const show = (id, date_time, time_local) => ({ id, title: id, date_time, time_local })

test('a show read on New York time keeps its written day and time on the venue’s clock', () => {
  const [plan] = planCorrection([show('a', '2026-06-13T00:00:00+00:00', '20:00:00')], null, LA)
  assert.deepEqual([plan.now.date, plan.now.time, plan.storedClock, plan.answer], ['2026-06-12', '20:00', null, 'written'])
  assert.deepEqual(outcomeOf(plan), { start: '2026-06-13T03:00:00.000Z', date: '2026-06-12', time: '20:00' })
  assert.equal(isChanged(plan), true)
  const [kept] = planCorrection([show('a', '2026-06-13T00:00:00+00:00', '20:00:00')], null, LA, { a: 'start' })
  assert.deepEqual(outcomeOf(kept), { start: '2026-06-13T00:00:00.000Z', date: '2026-06-12', time: '17:00' })
})

test('a written time that is not the stored start has to be answered, and until then the show stays as it is', () => {
  const rows = [show('late', '2026-06-13T03:00:00Z', '19:00'), show('early', '2026-01-01T01:00:00Z', '20:00')]
  const plan = planCorrection(rows, null, LA)
  assert.deepEqual(plan.map(({ id, storedClock, answer }) => [id, storedClock, answer]), [['early', null, 'written'], ['late', '23:00', null]])
  assert.equal(isAnswered(plan), false)
  assert.equal(isChanged(plan[1]), false)
  const right = planCorrection(rows, null, LA, { late: 'start' })
  assert.equal(isAnswered(right), true)
  assert.deepEqual([outcomeOf(right[1]).time, outcomeOf(right[1]).start], ['20:00', '2026-06-13T03:00:00.000Z'], 'the start was right, so the written time follows it')
})

test('a show for which both answers save the same is not asked about, unless its set times depend on the answer', () => {
  // Entered as 7 PM, the hour on the poster, with the right moment stored: on Chicago's clock the two agree.
  const CHICAGO = 'America/Chicago', row = show('a', '2026-06-13T00:00:00Z', '19:00')
  const [plan] = planCorrection([row], null, CHICAGO)
  assert.deepEqual([plan.storedClock, plan.alike, plan.answer, needsAnswer(plan), isChanged(plan)], ['20:00', true, 'written', false, false])
  const [timed] = planCorrection([{ ...row, sets: 3 }], null, CHICAGO)
  assert.deepEqual([timed.alike, timed.answer, needsAnswer(timed)], [true, null, true])
  assert.notEqual(answerMeaning(timed, 'written'), answerMeaning(timed, 'start'), 'the two choices say how they differ')
  const [binned] = planCorrection([{ ...row, sets: null }], null, CHICAGO)
  assert.deepEqual([needsAnswer(binned), /Set times, if it has any/.test(answerMeaning(binned, 'written'))], [true, true], 'a timetable that cannot be read is asked about')
  const [late] = planCorrection([show('b', '2026-06-13T03:00:00Z', '20:00')], null, CHICAGO)
  assert.equal(answerMeaning(late, 'written'), 'The stored start moves 2 hours earlier, the written time stays.')
  assert.equal(answerMeaning(late, 'start'), 'The stored start stays, the written time changes from 8:00 PM to 10:00 PM.')
})

test('another name for the same clock is seen by what it does, not by its name', () => {
  const rows = [show('summer', '2026-06-13T00:00:00Z', '20:00'), show('winter', '2026-01-10T01:00:00Z', '20:00')]
  assert.ok(planCorrection(rows, null, 'America/Toronto').every(sameClock))
  assert.ok(!planCorrection(rows, null, 'America/Chicago').some(sameClock))
})

test('only another clock at a venue with shows needs the check', () => {
  assert.equal(movesClock(null, LA, true), true)
  assert.equal(movesClock(LA, null, true), true)
  assert.equal(movesClock(null, LA, false), false)
  assert.equal(movesClock(null, 'America/New_York', true), false)
})

test('a held badge is written only when it is earned without the moved shows; a held date is not compared', () => {
  const award = (key, scopeYear = null) => ({ key, scopeYear })
  const hold = (badge_key, kind, shows, scope_year = null) => ({ badge_key, scope_year, kind, shows })
  const asked = []
  const written = awardsToWrite([award('first_show'), award('road_trip'), award('regular', 2025)], [hold('road_trip', 'award', ['s2', 's1']), hold('regular', 'award', ['s1', 's2'], 2025)],
    (shows) => { asked.push([...shows]); return [award('regular', 2025)] })
  assert.deepEqual(written.map(({ key }) => key), ['first_show', 'regular'])
  assert.equal(asked.length, 1, 'the same shows are left out once')
  assert.deepEqual(datesToCheck([{ badge_key: 'a', scope_year: null }, { badge_key: 'b', scope_year: 2024 }], [hold('b', 'date', [], 2024), hold('a', 'award', [])]).map((row) => row.badge_key), ['a'])
})

test('the dry run’s requests can only read', async () => {
  const { readOnlyFetch } = await import('../../scripts/lib/read-only-fetch.mjs')
  const sent = []
  const only = readOnlyFetch(async (input, init) => { sent.push([init?.method ?? 'GET', new URL(String(input)).pathname]); return Response.json([]) }, ['goal_terms_of'])
  await only('https://project.example/rest/v1/shows?select=id')
  await only('https://project.example/rest/v1/shows', { method: 'HEAD' })
  await only('https://project.example/rest/v1/rpc/goal_terms_of', { method: 'POST' })
  for (const [path, method] of [['shows', 'POST'], ['shows', 'PATCH'], ['shows', 'DELETE'], ['rpc/record_badge_holds', 'POST'], ['rpc/award_badges', 'POST']]) {
    await assert.rejects(only(`https://project.example/rest/v1/${path}`, { method }), /only reads/)
  }
  await assert.rejects(only(new Request('https://project.example/rest/v1/shows', { method: 'POST' })), /only reads/)
  assert.equal(sent.length, 3)
})
