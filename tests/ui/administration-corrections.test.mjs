// Corrections from the V2.2 interface audit in the administration area: a filtered list keeps its address, the paging
// controls lead back to the list, notes lead to the catalog, and messages say things in words.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act } from 'react'
import { root, json, mount, page, adminProfile } from '../helpers/ui/route-harness.mjs'

const lib = (path) => import(new URL(path, root).href)
const source = (path) => readFileSync(new URL(path, root), 'utf8')
const base = { '/api/profile': json(adminProfile), '/api/series/directory': json([]) }

const row = (n) => ({
  id: `61000000-0000-4000-8000-${String(n).padStart(12, '0')}`, slug: null, title: `Fixture show ${n}`, date_time: '2027-03-01T01:00:00Z', time_local: null,
  venue: 'Lantern Room', city: 'Boston', venue_id: null, venue_slug: null, venue_name: null, venue_time_zone: null, poster_url: null, ticket_url: null, series: null, artists: [], lineup: [],
})
const showsPage = (search) => async () => {
  window.history.replaceState(null, '', `/profile/settings/admin/shows${search}`)
  return page('components/admin/ShowManagementDirectory.tsx')()
}

test('Show Management: the year and the order are read from the address, and the list keeps its address behind the recycling bin', async (t) => {
  const asked = []
  const directory = (_init, url) => { asked.push(url.searchParams); return json({ shows: [row(1)], total: 1, total_all: 80, years: ['2027', '2026'], offset: 0, limit: 25 }) }
  await mount(t, showsPage('?year=2027&sort=title'), { ...base, '/api/shows/directory': directory, '/api/shows/recycling': json({ shows: [] }) }, async (view) => {
    assert.equal(asked[0].get('year'), '2027')
    assert.equal(asked[0].get('sort'), 'title')
    const list = view.window.location.search
    assert.equal(list, '?year=2027&sort=title')
    const choose = async (label) => { await act(async () => { [...view.container.querySelectorAll('[role="radio"], input[type="radio"]')].find((node) => (node.closest('label') ?? node).textContent.trim() === label).click() }); await view.settle() }
    await choose('Recycling bin')
    assert.equal(view.window.location.search, '?view=recycling')
    await choose('Shows')
    assert.equal(view.window.location.search, list)
    assert.equal(asked.at(-1).get('year'), '2027')
  })
})

test('A page that starts from its address draws the same thing on the server, which has no window', () => {
  for (const path of ['components/admin/ShowManagementDirectory.tsx', 'components/releases/ReleaseManagement.tsx']) {
    assert.match(source(path), /useStartAddress\(\)/, path)
    assert.doesNotMatch(source(path), /typeof window === 'undefined'/, path)
  }
  assert.match(source('lib/hooks/use-start-address.ts'), /typeof window === 'undefined' \|\| window\.location\.pathname !== path \? requested\.toString\(\) : window\.location\.search/)
})

test('Import messages say what is wrong in words, not in the validator\'s terms', async () => {
  const { parseManifest } = await lib('lib/show-import/contract.ts')
  const messages = (raw) => { const result = parseManifest(JSON.stringify(raw)); assert.equal(result.ok, false); return result.issues.map((issue) => issue.message) }
  for (const raw of [{}, { version: 1, shows: 'none' }, { version: 1, shows: [{ title: 5 }] }, { version: 1, shows: [], surprise: true }]) {
    for (const message of messages(raw)) assert.doesNotMatch(message, /Invalid (input|option)|Unrecognized key|expected|received|undefined/, message)
  }
})

test('Reminder times, diagnostics and merges are worded for people', async () => {
  const { diagnosticClassCount } = await lib('lib/data-diagnostics.ts')
  assert.equal(diagnosticClassCount('issue', 1), '1 confirmed issue')
  assert.equal(diagnosticClassCount('review', 1), '1 needs review')
  assert.equal(diagnosticClassCount('review', 3), '3 need review')
  const { mergeDroppedLabel } = await lib('lib/artist-merge.ts')
  assert.equal(mergeDroppedLabel('apple_music_url'), 'Apple Music link')
  assert.equal(mergeDroppedLabel('some_new_field'), 'some new field')
  assert.doesNotMatch(source('lib/data-diagnostics.ts').replace(/^\s*\/\/.*$/gm, ''), /B-91|Phase 9|V1 identit/)
})

// FT-0239: ticket links are a filter of their own; a row says why it is listed, and its link opens in a new tab only when it can.
test('Show Management: a ticket link filter from Data Management opens the list with the reasons on each row', async (t) => {
  const listed = [
    { ...row(1), ticket_link: { reasons: ['Leads to the front page of the site, not to this show'], site: 'hall.example', href: 'https://hall.example/' } },
    { ...row(2), ticket_link: { reasons: ['Not a web address, so no Tickets button is shown'], site: 'tickets at the door', href: null } },
  ]
  const asked = []
  const directory = (_init, url) => { asked.push(url.searchParams.get('flag')); return json({ shows: listed, total: 2, years: [], offset: 0, limit: 25 }) }
  await mount(t, showsPage('?flag=ticket_check'), { ...base, '/api/shows/directory': directory }, async (view) => {
    assert.deepEqual(asked, ['ticket_check'])
    assert.match(view.text(), /hall\.example · Leads to the front page of the site/)
    assert.match(view.text(), /tickets at the door · Not a web address/)
    assert.ok(!view.has('a[href="https://hall.example/"]'), 'the link waits in the menu of the row')
  })
})

test('Data Management: a ticket link finding names the show, the site and the reason, and leads to the filtered list', async (t) => {
  const sample = { id: row(1).id, slug: null, title: 'Fixture show 1', date_time: row(1).date_time, venue: 'Lantern Room', city: 'Boston', link: { reasons: ['Names another date than the show has'], site: 'hall.example', href: 'https://hall.example/x' } }
  const overview = { generated_at: '2026-12-09T12:00:00Z', counts: { shows: 1 }, checks: { ticket_old: { count: 1, samples: [sample] }, ticket_broken: { count: 0, samples: [] } } }
  await mount(t, page('components/admin/DataManagement.tsx'), { ...base, '/api/admin/data': json(overview) }, async (view) => {
    assert.match(view.text(), /Ticket links that may be out of date: 1/)
    const heading = [...view.container.querySelectorAll('button')].find((button) => button.textContent.includes('Ticket links that may be out of date'))
    if (heading) { await act(async () => { heading.click() }); await view.settle() }
    assert.match(view.text(), /Lantern Room · hall\.example · Names another date than the show has/)
    assert.ok(view.has('a[href="/profile/settings/admin/shows?flag=ticket_old"]'))
  })
})
