// The time zone question of the AI Importer (Bundle 05, I2 and I3): a venue whose clock is unknown or does not fit its city stays open in the review
// until a person answers. The rules are in tests/administration/show-import.test.mjs and tests/import-export/package-review.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement, useState } from 'react'
import { mount } from '../helpers/ui/route-harness.mjs'

const { PackageEntities, openEntities } = await import('../../components/show-import/PackageEntities.tsx')
const flow = await import('../../lib/show-import/review-state.ts')

const queue = { subscribe: () => () => {}, getStatus: (() => { const status = { used: 0, cap: 5, unavailable: false, pausedUntil: null }; return () => status })(), read: () => ({ status: 'idle' }), suggest() {}, secondsUntilResume: () => 0, allowMore() {} }
const review = (venue) => flow.startReview(
  { schema_version: 2, venues: [{ ref: 'hall', name: 'Lantern Hall', ...venue }], artists: [], groups: [], shows: [{ import_id: 'one', title: 'One Night', date: '2027-06-12', time: '20:00', venue: 'hall', lineup: [] }] },
  { venues: { hall: [] }, artists: {}, groups: {}, shows: [] })

async function show(t, start, run) {
  let latest = start
  const Page = () => {
    const [state, setState] = useState(start)
    latest = state
    return createElement(PackageEntities, { state, ctx: flow.reviewContext(state, new Map()), queue, onChange: (change) => setState((now) => change(now)) })
  }
  await mount(t, () => Page, {}, (view) => run(view, () => latest))
}

test('a zone that does not fit the city: the place\'s own zone is one press away, or the package\'s is kept on purpose', async (t) => {
  const start = review({ city: 'Chicago', time_zone: 'America/New_York' })
  await show(t, start, async (view, state) => {
    assert.match(view.text(), /1 venue to decide/)
    assert.match(view.text(), /The times are read as Eastern Time, but Chicago is on Central Time\./)
    await view.click('Use Central Time')
    assert.equal(state().manifest.venues[0].time_zone, 'America/Chicago')
    assert.deepEqual(openEntities(state()), [])
    assert.match(view.text(), /Everything is decided/)
    assert.match(view.text(), /Lantern Hall/, 'the venue stays listed')
  })
})

test('an unknown zone is read as Eastern only when somebody says so, and another one can be chosen', async (t) => {
  const start = review({ city: 'Smallville' })
  await show(t, start, async (view, state) => {
    assert.match(view.text(), /No time zone is known for Smallville\. Its times are read as Eastern Time unless you choose another\./)
    assert.equal(openEntities(state()).length, 1)
    await view.click('Read as Eastern Time')
    assert.deepEqual([...state().zones], [['hall', 'America/New_York']])
    assert.deepEqual(openEntities(state()), [])
  })
  await show(t, start, async (view) => {
    await view.click('Another time zone')
    assert.ok([...view.container.querySelectorAll('select')].some((select) => [...select.options].some(({ value }) => value === 'America/Denver')), 'the venue form opens with its time zones')
  })
})

test('a known city asks nothing', async (t) => {
  await show(t, review({ city: 'Chicago', time_zone: 'America/Chicago' }), async (view) => {
    assert.match(view.text(), /Everything is decided/)
    assert.doesNotMatch(view.text(), /read as/)
  })
})
