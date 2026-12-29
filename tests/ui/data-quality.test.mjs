// Data Management (FT-0239): what needs attention stands apart from what is only for information, and a page with nothing wrong says so.
import assert from 'node:assert/strict'
import test from 'node:test'
import { json, mount, adminPage, adminProfile } from '../helpers/ui/route-harness.mjs'

const none = { count: 0, samples: [] }
const SHOW = { id: '10000000-0000-4000-8000-000000000001', slug: 'day-one', title: 'Day One', date_time: '2027-06-13T00:00:00Z', time_local: '19:00', time_zone: 'America/New_York', venue: 'Hall', city: 'Boston' }
const { DIAGNOSTIC_IDS } = await import('../../lib/data-diagnostics.ts')
const overview = (found) => json({ generated_at: '2026-12-28T12:00:00Z', counts: { shows: 4, artists: 2, venues: 1 }, checks: { ...Object.fromEntries(DIAGNOSTIC_IDS.map((id) => [id, none])), ...found } })
const open = (t, found, run) => mount(t, adminPage('components/admin/DataManagement.tsx'), { '/api/profile': json(adminProfile), '/api/admin/data': () => overview(found) }, run, {}, 1440)
/** The findings under a heading, by title. */
const under = (view, heading) => {
  const title = [...view.container.querySelectorAll('h2')].find((node) => node.textContent === heading)
  if (!title) return null
  let list = title.nextElementSibling
  while (list && list.tagName !== 'UL') list = list.nextElementSibling
  return list ? [...list.children].map((item) => /^(.*?: \d+)/.exec(item.textContent)[1]) : []
}

test('faults and things to review need attention; optional details and valid shows are for information and are not counted as errors', async (t) => {
  await open(t, {
    show_clock_mismatch: { count: 1, samples: [SHOW] }, shows_without_venue: { count: 3, samples: [SHOW], related: 2 },
    shows_without_headliner: { count: 7, samples: [SHOW] }, artists_marked_unavailable: { count: 2, samples: [{ id: 'a', slug: 'a', artist_name: 'Nowhere Act', name: 'Nowhere Act' }] },
  }, async (view) => {
    assert.deepEqual(under(view, 'Needs attention').length, 2)
    assert.match(under(view, 'Needs attention')[0], /Shows with two start times: 1/, 'the fault comes first')
    assert.deepEqual(under(view, 'For information').length, 2)
    // The section says what its findings are; the ones that need attention each say their class.
    const list = (heading) => { let node = [...view.container.querySelectorAll('h2')].find((entry) => entry.textContent === heading); while (node && node.tagName !== 'UL') node = node.nextElementSibling; return node }
    assert.equal(list('Needs attention').querySelectorAll('.disclosure-status').length, 2)
    assert.equal(list('For information').querySelectorAll('.disclosure-status').length, 0)
    const clear = view.container.querySelector('.admin-clear')
    assert.ok(clear.children.length > 0 && [...clear.children].every((item) => item.querySelector('svg')))
    assert.match(view.text(), /No issues found/)
    assert.match(view.text(), /None of these is an error/)
    assert.match(view.text(), /written 7:00 PM, stored 8:00 PM/, 'both times, because one has to be chosen')
    assert.match(view.text(), /2 of them name a venue that already has a record and only need linking/)
  })
})

test('a catalog with only optional gaps says that nothing needs attention', async (t) => {
  await open(t, { shows_without_headliner: { count: 7, samples: [] } }, async (view) => {
    assert.match(view.text(), /Nothing in the catalog needs attention/)
    assert.equal(under(view, 'For information').length, 1)
  })
})
