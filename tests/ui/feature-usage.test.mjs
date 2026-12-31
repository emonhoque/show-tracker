// Data Management, Feature usage (FT-0412): asked for once when the view is opened, filtered and sorted without another request; zero and "Not available" stand apart.
import assert from 'node:assert/strict'
import test from 'node:test'
import { adminPage, adminProfile, json, mount, selectTab } from '../helpers/ui/route-harness.mjs'

const { RECORDED } = await import('../../lib/feature-usage/figures.ts')
const { AVAILABLE_FEATURES } = await import('../../lib/feature-access.ts')
const zero = (dated) => ({ periods: { all: [0, 0, 0], ...(dated !== 'none' && { 365: [0, 0, 0], 90: [0, 0, 0], 30: [0, 0, 0] }) }, months: dated === 'created' ? {} : null, old: 0 })
const usage = {
  counted_at: '2026-12-31T18:00:00Z', members: 10, hidden: { journal: 2 },
  features: { ...Object.fromEntries(AVAILABLE_FEATURES.map((id) => [id, { audience: 'everyone', have: 10 }])), goals: { audience: 'nobody', have: 0 } },
  figures: { ...Object.fromEntries(RECORDED.map(({ id, dated }) => [id, zero(dated)])), follows: null, journal_cards: { periods: { all: [5, 20, 5], 365: [5, 20, 5], 90: [4, 12, 4], 30: [1, 1, 1] }, months: { '2026-12': 20 }, old: 0 }, merch: { ...zero('created'), periods: { all: [6, 9, 6], 365: [6, 9, 6], 90: [0, 0, 0], 30: [0, 0, 0] }, old: 4 } },
}
const open = (t, answer, run) => { const asked = []; return mount(t, adminPage('components/admin/DataManagement.tsx'), { '/api/profile': json(adminProfile), '/api/admin/feature-usage': () => { asked.push(1); return answer(asked.length) } }, async (view) => {
  assert.equal(asked.length, 0, 'the catalog alone asks for no usage')
  await selectTab(view, 'Feature usage')
  assert.equal(view.window.location.search, '?tab=usage')
  await run(view, asked)
}, {}, 1440) }
const choose = async (view, period) => { const { act } = await import('react'); await act(async () => { view.container.querySelector(`input[type="radio"][value="${period}"]`).click() }); await view.settle() }
const titles = (view) => [...view.container.querySelectorAll('.disclosure-title')].map((node) => node.textContent)
const line = (view, title) => [...view.container.querySelectorAll('.disclosure')].find((node) => node.querySelector('.disclosure-title').textContent === title)
const missing = (view) => Object.fromEntries([...view.container.querySelectorAll('h2')].find((node) => node.textContent === 'Not available').parentElement.querySelectorAll(':scope > .admin-facts dt').values().map((dt) => [dt.textContent, dt.nextElementSibling.textContent]))

test('numbers, zeros and what is not available; period, category and order change without another request', async (t) => {
  await open(t, () => json(usage), async (view, asked) => {
    assert.deepEqual(titles(view).slice(0, 2), ['Merch', 'Concert Journal'])
    assert.match(line(view, 'Concert Journal').textContent, /5 of 10 members \(50%\) · 20 cards.*Hidden by2 members.*Dec 202620/)
    assert.match(line(view, 'Bucket list').textContent, /0 of 10 members \(0%\) · 0 artists/)
    assert.match(line(view, 'Merch').textContent, /4 records carry a name of the first Show Tracker/)
    assert.equal(line(view, 'Goals'), undefined)
    assert.match(missing(view).Goals, /^Not available\. Turned off/)
    assert.match(missing(view)['Followed artists'], /^Not available\. Could not be read/)
    assert.match(missing(view)['Search'], /^Not available\. Never recorded/)

    await choose(view, '30')
    assert.deepEqual(titles(view)[0], 'Concert Journal')
    assert.match(line(view, 'Merch').textContent, /0 of 10 members \(0%\) · 0 items in the last 30 days/)
    assert.match(missing(view)['Top Picks'], /No dates are kept/)
    assert.equal(asked.length, 1)
  })
})

test('when it cannot be counted no number is shown, and trying again asks again', async (t) => {
  await open(t, (n) => (n === 1 ? json({ error: 'x' }, 500) : json(usage)), async (view, asked) => {
    assert.match(view.text(), /Could not count how features are used/)
    assert.doesNotMatch(view.text(), /0 of/)
    await view.click('Try again')
    assert.match(view.text(), /5 of 10 members/)
    assert.equal(asked.length, 2)
  })
})
