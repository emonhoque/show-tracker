// The review of a correction file (V2.3.1, V2.3.2): what an administrator reads before approving. Dates and times are written as everywhere
// in the app, an added artist reads as a sentence, a consequence stands out, and nothing with one is ever part of a bulk approval.
// The real review in the shared jsdom harness with a stubbed fetch. Made-up data.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { json, mount, adminProfile, root } from '../helpers/ui/route-harness.mjs'

const words = await import('../../components/import-export/words.ts')
const { CorrectionEffect } = await import('../../components/admin/MemberEffect.tsx')

test('stored dates and times are written for a reader, and nothing else is touched', () => {
  assert.equal(words.changeWords({ from: '2026-06-12 20:00', to: '2026-06-13 19:30', start: {} }).to, 'Sat, Jun 13, 2026, 7:30 PM')
  const set = (value) => words.changeWords({ from: null, to: value, step: { do: 'set' } }).to
  assert.equal(set('2026-06-12 21:30 to 2026-06-12 22:30, Main'), 'Fri, Jun 12, 2026, 9:30 PM to 10:30 PM, Main')
  assert.equal(set('2026-06-12 23:30 to 2026-06-13 00:15'), 'Fri, Jun 12, 2026, 11:30 PM to 12:15 AM (next day)')
  assert.equal(set('2026-12-31 23:30 to 2027-01-01 00:15'), 'Thu, Dec 31, 2026, 11:30 PM to 12:15 AM (next day)')
  assert.equal(words.readable('The show page says 19:00 today, but the stored start is 00:00'), 'The show page says 7:00 PM today, but the stored start is 12:00 AM')
  assert.equal(words.readable('Row 12:345 and 2026-06-12 stay'), 'Row 12:345 and 2026-06-12 stay')
  assert.equal(words.changeWords({ from: 'Doors 19:00', to: 'Doors at 20:00' }).to, 'Doors at 20:00', 'a title is never rewritten')
  assert.equal(words.changeWords({ from: '2026-06-12', to: null }).from, 'Fri, Jun 12, 2026')
  assert.deepEqual(words.changeWords({ from: 'support', to: 'headliner', step: { do: 'billing' } }), { from: 'Support', to: 'Headliner' })
})

test('an added artist reads as a sentence', () => {
  const add = (step) => words.addedArtist({ do: 'add', artist: 'Kestrel', artist_id: null, billing: 'support', set_label: null, set: null, ...step })
  assert.equal(add({}), 'Add Kestrel (Support)')
  assert.equal(add({ billing: 'headliner', set_label: 'Sunrise set' }), 'Add Kestrel (Headliner, Sunrise set)')
  assert.equal(add({ set: { starts: '2026-06-12T21:30', ends: '2026-06-12T22:30', stage: 'Main' } }), 'Add Kestrel (Support), Fri, Jun 12, 2026, 9:30 PM to 10:30 PM, Main')
})

const effect = { shows: 1, members: 4, badges: [], keptDates: 0, years: [], goals: { changed: 0, reached: 0, noLongerReached: 0 }, figures: { artists: 3, venues: 0, cities: 0 }, told: { shows: 0, members: 0 }, print: 'x' }
test('the effect on members explains the crediting of an added artist, and names no member', () => {
  const text = (props) => renderToStaticMarkup(createElement(CorrectionEffect, props)).replace(/<[^>]+>/g, ' ')
  assert.match(text({ effect, added: ['Kestrel'] }), /Kestrel counts as seen for members who were Going, except where a member had left the artist out\. .*rises only if they had not seen the artist at another show/)
  assert.match(text({ effect: { ...effect, figures: { ...effect.figures, artists: 0 } }, added: ['A', 'B'] }), /A and B count as seen .*Nobody’s number of artists changes/)
  assert.match(text({ effect, added: ['A', 'B', 'C', 'D', 'E', 'F'] }), /A, B, C, D and 2 more count/)
  assert.doesNotMatch(text({ effect }), /as seen/, 'said only when an artist is added')
  assert.doesNotMatch(text({ effect: { ...effect, members: 0 }, added: ['A'] }), /as seen/, 'nobody was there')
})

const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n, title, past) => ({ id: id(n), slug: `show-${n}`, name: title, detail: null, past, group_id: null, venue_id: null, start: `2026-06-${10 + n}T23:00:00Z`, written_time: '19:00',
  values: { title, date: `2026-06-${10 + n}`, time: '19:00', time_zone: 'America/New_York', venue: 'Hall', city: 'Boston', notes: null, group: null, ticket_link: null, photo_link: null },
  lineup: { revision: 1, entries: [{ entry_id: id(100 + n), artist: 'Nova Lane', artist_id: id(200), billing: 'headliner', set_label: null, b2b: null, sets: [] }] } })
const file = { shows: [
  { show_id: id(1), title: 'First Night, corrected' }, { show_id: id(2), title: 'Second Night, corrected' },
  { show_id: id(3), title: 'Third Night', time: '20:00', lineup: [{ entry_id: id(103), artist: 'Nova Lane' }, { artist: 'Kestrel', billing: 'support' }] },
] }

test('the review: ordinary changes can be approved together, what has a consequence never is, and its warning stands out', async (t) => {
  const page = () => import(new URL('components/import-export/ImportView.tsx', root).href).then(({ ImportView }) => ({ default: () => createElement(ImportView, { onOpenChange: () => {}, onView: () => {} }) }))
  const records = { kind: 'shows', records: [show(1, 'First Night', true), show(2, 'Second Night', true), show(3, 'Third Night', true)], groups: [], venues: [], artists: [{ id: id(300), name: 'Kestrel' }] }
  await mount(t, page, { '/api/profile': json(adminProfile), '/api/data-transfer/admin/records': () => json(records) }, async (view) => {
    const input = view.container.querySelector('input[type="file"]')
    const text = JSON.stringify(file)
    Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'corrections.json', size: text.length, text: async () => text }] })
    await act(async () => { input.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    await view.settle(); await view.settle()
    const said = view.text()
    assert.match(said, /Add Kestrel \(Support\)/)
    assert.match(said, /Before Sat, Jun 13, 2026, 7:00 PM After Sat, Jun 13, 2026, 8:00 PM/)
    assert.doesNotMatch(said, /2026-06-1\d \d\d:/, 'no time as it is stored')
    const warning = [...view.container.querySelectorAll('[data-slot="alert"], [role="alert"], [role="status"]')].find((node) => /count as having seen an added artist/.test(node.textContent))
    assert.ok(warning, 'the consequence for members is an alert, not a grey line')
    const button = (label) => [...view.container.querySelectorAll('button')].find((node) => node.textContent === label)
    const ticked = () => [...view.container.querySelectorAll('input[type="checkbox"]')].filter((box) => box.checked).length
    assert.equal(ticked(), 0)
    await act(async () => { button('Approve these 2').click() })
    await view.settle()
    assert.equal(ticked(), 2, 'both titles; not the start of a past show, and not its lineup')
    assert.ok(button('Save 2 changes'))
    await act(async () => { button('Take back these 2').click() })
    await view.settle()
    assert.equal(ticked(), 0)
    assert.ok(button('Nothing to save').disabled)
  })
})
