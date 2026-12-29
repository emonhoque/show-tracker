// V2.2 WS-F (FT-0174, D-06, MIG-091): festival information and branding, as far as it can be proved without a database: the request
// shapes (https links only, bounded text, a hex accent), the display order, the staleness wording of a saved copy, and that the
// offline copy carries the information and the accent. The row-level policies, the grants and the producer's read are database
// checks owed at the final integration (DR-448). Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const info = await import(new URL('../../lib/companion/festival-info.ts', import.meta.url).href)
const allowlist = await import(new URL('../../lib/offline/allowlist.ts', import.meta.url).href)

test('an entry needs a kind and a title; text is trimmed and bounded; empty details and link become null', () => {
  const ok = info.infoInput.safeParse({ kind: 'policy', title: '  Bags  ', body: '  Clear bags only.  ', url: '' })
  assert.equal(ok.success, true)
  assert.deepEqual(ok.data, { kind: 'policy', title: 'Bags', body: 'Clear bags only.', url: null })
  for (const bad of [{ kind: 'chat', title: 'x' }, { kind: 'map', title: '' }, { kind: 'map', title: 'x'.repeat(121) }, { kind: 'map', title: 'x', body: 'y'.repeat(2001) }, { kind: 'map', title: 'x', extra: 1 }]) {
    assert.equal(info.infoInput.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 60))
  }
})

test('only https links are accepted: no http, javascript, data, spaces or very long addresses', () => {
  for (const good of ['https://example.com/map', 'https://example.com/a?b=c#d']) assert.equal(info.isInfoUrl(good), true, good)
  for (const bad of ['http://example.com', 'javascript:alert(1)', 'data:text/html,hi', 'https://exa mple.com', 'example.com', '', `https://example.com/${'a'.repeat(500)}`]) assert.equal(info.isInfoUrl(bad), false, bad)
  assert.equal(info.infoInput.safeParse({ kind: 'map', title: 'Map', url: 'http://example.com' }).success, false)
})

test('the accent is one six-digit hex colour or nothing', () => {
  assert.equal(info.brandingInput.safeParse({ accent: '#2F9E6F' }).success, true)
  assert.equal(info.brandingInput.safeParse({ accent: null }).success, true)
  for (const bad of ['red', '#fff', '#12345g', 'rgb(1,2,3)', '#2f9e6f; background:url(x)']) assert.equal(info.brandingInput.safeParse({ accent: bad }).success, false, bad)
})

test('logo, banner and stage colours (MIG-145): pictures only from the trusted store, stage colours hex, every part optional but not all absent', () => {
  const trusted = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/logo.png'
  assert.equal(info.brandingInput.safeParse({ logo_url: trusted, banner_url: null, stage_colors: { Main: '#E03E52' } }).success, true)
  assert.equal(info.brandingInput.safeParse({ stage_colors: {} }).success, true, 'clearing every stage colour')
  assert.equal(info.brandingInput.safeParse({}).success, false, 'nothing to change')
  for (const bad of ['https://example.com/logo.png', 'http://dorosdstv5ifoevu.public.blob.vercel-storage.com/a.png', 'javascript:alert(1)']) {
    assert.equal(info.brandingInput.safeParse({ logo_url: bad }).success, false, bad)
    assert.equal(info.brandingInput.safeParse({ banner_url: bad }).success, false, bad)
  }
  for (const bad of [{ Main: 'red' }, { '': '#123456' }, { ['x'.repeat(81)]: '#123456' }, Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`S${i}`, '#123456']))]) {
    assert.equal(info.brandingInput.safeParse({ stage_colors: bad }).success, false, JSON.stringify(bad).slice(0, 40))
  }
  assert.equal(info.brandingInput.safeParse({ accent: '#123456', extra: 1 }).success, false)
})

test('announcements list newest first, the rest in the administrator\'s order; kinds stay apart', () => {
  const items = [
    { id: 'a', kind: 'announcement', title: 'Old', body: null, url: null, sort_order: 0, created_at: '2027-06-01T10:00:00Z' },
    { id: 'b', kind: 'announcement', title: 'New', body: null, url: null, sort_order: 1, created_at: '2027-06-02T10:00:00Z' },
    { id: 'c', kind: 'map', title: 'Second', body: null, url: null, sort_order: 2, created_at: '2027-06-01T10:00:00Z' },
    { id: 'd', kind: 'map', title: 'First', body: null, url: null, sort_order: 1, created_at: '2027-06-03T10:00:00Z' },
  ]
  assert.deepEqual(info.itemsOfKind(items, 'announcement').map((item) => item.id), ['b', 'a'])
  assert.deepEqual(info.itemsOfKind(items, 'map').map((item) => item.id), ['d', 'c'])
  assert.deepEqual(info.itemsOfKind(items, 'policy'), [])
})

test('a saved copy is out of date only once it is old and the festival is on; online says nothing', () => {
  const now = new Date('2027-06-12T18:00:00Z')
  assert.equal(info.festivalStaleness(null, true, now), null)
  assert.equal(info.festivalStaleness('2027-06-12T17:00:00Z', true, now), 'saved')
  assert.equal(info.festivalStaleness('2027-06-12T10:00:00Z', true, now), 'stale')
  assert.equal(info.festivalStaleness('2027-06-10T10:00:00Z', false, now), 'saved', 'before the festival a week-old copy is simply saved')
  assert.equal(info.festivalStaleness('not a date', false, now), 'stale')
})

test('the offline copy of a festival carries the reference information and the accent, and nothing else of them', () => {
  const entry = {
    viewerId: 'v', festival: { id: 'f', slug: null, name: 'Fest', type: 'festival', description: null, artwork_url: null }, days: [], planners: {}, myPicks: [], checklist: [], window: null,
    info: [{ id: 'i', kind: 'map', title: 'Map', body: null, url: 'https://example.com/m', sort_order: 0, created_at: '2027-06-01T00:00:00Z', private: 'x' }],
    branding: { accent: '#2f9e6f', private: 'x' },
  }
  const saved = allowlist.pickFestivalCompanion(entry)
  assert.deepEqual(saved.info, [{ id: 'i', kind: 'map', title: 'Map', body: null, url: 'https://example.com/m', sort_order: 0, created_at: '2027-06-01T00:00:00Z' }])
  assert.deepEqual(saved.branding, { accent: '#2f9e6f', logo_url: null, banner_url: null, stage_colors: {} }, 'parts it does not have read as none (MIG-145)')
  assert.deepEqual(allowlist.pickFestivalCompanion({ ...entry, info: undefined, branding: undefined }).info, [], 'a festival without them saves an empty list')
})
