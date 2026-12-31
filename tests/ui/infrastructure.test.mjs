// Administration, Infrastructure (FT-0411): figures beside what the plan holds, what is not available with its reason, and the estimates apart. Made-up answers only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { adminPage, adminProfile, json, mount } from '../helpers/ui/route-harness.mjs'

const { INFRASTRUCTURE } = await import('../../lib/infrastructure/figures.ts')
const usage = { read_at: '2026-12-31T18:00:00Z', days: 30, figures: {
  ...Object.fromEntries(INFRASTRUCTURE.map(({ id }) => [id, { state: 'unavailable', why: 'no_interface' }])), egress: { state: 'unavailable', why: 'too_broad' },
  database_size: { state: 'read', kind: 'now', unit: 'MB', quantity: 41, course: [] }, storage_size: { state: 'read', kind: 'highest', unit: 'GB', quantity: 0, course: [{ from: '2026-12-30T00:00:00Z', quantity: 0 }] },
} }
const open = (t, answer, run) => { const asked = []; return mount(t, adminPage('components/admin/Infrastructure.tsx'), { '/api/profile': json(adminProfile), '/api/admin/infrastructure': () => { asked.push(1); return answer(asked.length) } }, (view) => run(view, asked), {}, 1440) }

test('what was read, what the plan holds, and why something is missing; the estimates are called so and ask nothing', async (t) => {
  await open(t, () => json(usage), async (view, asked) => {
    assert.match(view.text(), /Database41 MB/)
    assert.match(view.text(), /The plan includes500 MB/)
    assert.match(view.text(), /0 GB, the highest of the last 30 days.*From Dec 300 GB/)
    assert.match(view.text(), /Data sentNot available\. The key that is set can do more than read usage, so it is not used\. The plan includes 5 GB a month\./)
    assert.match(view.text(), /Active CPUNot available\. Vercel offers no read-only access/)
    assert.match(view.text(), /Estimates: what monitoring adds.*not measured.*About 17,280 function calls a month, the approved setting/)
    const select = view.container.querySelector('select[aria-label^="How often"]')
    const { act } = await import('react')
    await act(async () => { Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(select, '5'); select.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    assert.match(view.text(), /About 34,560 function calls a month, 17,280 more than the approved setting/)
    assert.equal(asked.length, 1)
  })
})

test('a failure shows no figure, and a later one keeps the last good answer and says so', async (t) => {
  await open(t, (n) => (n === 2 ? json(usage) : json({ error: 'x' }, 500)), async (view, asked) => {
    assert.match(view.text(), /Could not read the usage/)
    await view.click('Try again')
    assert.match(view.text(), /41 MB/)
    await view.click('Read again')
    assert.match(view.text(), /could not be read again/); assert.match(view.text(), /41 MB/)
    assert.equal(asked.length, 3)
  })
})
