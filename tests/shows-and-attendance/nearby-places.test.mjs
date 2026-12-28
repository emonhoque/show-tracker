// "Find nearby" (FT-0143, DEC-969): what openrouteservice is asked and never told, how its answers become places with minutes, every way it can
// fail, and the form that offers them. The service is always a stub here, shaped as its documentation describes; no network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const fresh = () => import(`../../lib/nearby/openrouteservice.server.ts?run=${Math.random()}`)
const { addPlaces, cleanPlaceName, isListed } = await import('../../lib/venue-guide.ts')
const HALL = { latitude: 42.35, longitude: -71.06 }
const NOW = Date.UTC(2027, 0, 5)
const poi = (name, category, east, north = 0) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [HALL.longitude + east, HALL.latitude + north] }, properties: { osm_id: 1, category_ids: { [category]: { category_name: 'x' } }, ...(name ? { osm_tags: { name } } : {}) } })
const collection = (...features) => ({ type: 'FeatureCollection', features })
/** Answers by path, in the order asked; a number is a status. */
function service(answers) {
  const asked = [], left = structuredClone(answers)
  const fetch = async (url, init) => {
    const path = new URL(url).pathname
    asked.push({ url, init, body: JSON.parse(init.body) })
    const answer = left[path].shift()
    return typeof answer === 'number' ? new Response('{"error":"x"}', { status: answer }) : Response.json(answer)
  }
  return { fetch, asked }
}
const POIS = '/openpoiservice/v0/pois', MATRIX = '/openrouteservice/v2/matrix/foot-walking'
const withKey = async (key, run) => {
  const before = process.env.OPENROUTESERVICE_API_KEY, error = console.error, logged = []
  if (key) process.env.OPENROUTESERVICE_API_KEY = key; else delete process.env.OPENROUTESERVICE_API_KEY
  console.error = (...line) => logged.push(line)
  try { return { result: await run(), logged } } finally { console.error = error; if (before === undefined) delete process.env.OPENROUTESERVICE_API_KEY; else process.env.OPENROUTESERVICE_API_KEY = before }
}

test('it is asked three times, with the venue’s point and the key in a header; names come once, nearest first, with a started minute counted', async () => {
  const { fetch, asked } = service({
    [POIS]: [collection(poi('Boylston', 604, 0.004), poi('Boylston', 610, 0.0041), poi('Pier; East|Side', 605, 0.002), poi(null, 604, 0.001), poi('Far Away', 604, 0.015)), collection(poi('Common Garage', 601, 0.003), poi(null, 601, 0.001))],
    [MATRIX]: [{ durations: [[130], [299], [2400], [61]] }],
  })
  const { result, logged } = await withKey('secret-key', async () => (await fresh()).findNearby(HALL, { fetch, now: NOW }))
  assert.deepEqual(result, { ok: true, found: { stations: [{ name: 'Pier East Side', detail: 'Tram', minutes: 3 }, { name: 'Boylston', detail: null, minutes: 5 }], parking: [{ name: 'Common Garage', detail: null, minutes: 2 }], timed: true } }, 'forty minutes is no station nearby')
  assert.deepEqual(asked.map(({ url }) => url), [`https://api.heigit.org${POIS}`, `https://api.heigit.org${POIS}`, `https://api.heigit.org${MATRIX}`])
  for (const { init, url, body } of asked) {
    assert.equal(init.headers.Authorization, 'secret-key')
    assert.doesNotMatch(url + JSON.stringify(body), /secret-key/)
  }
  assert.deepEqual(asked[0].body.geometry, { geojson: { type: 'Point', coordinates: [-71.06, 42.35] }, buffer: 1500 })
  assert.deepEqual([asked[2].body.locations.length, asked[2].body.sources, asked[2].body.destinations], [5, [1, 2, 3, 4], [0]], 'from each place to the entrance')
  assert.deepEqual(logged, [])
})

test('without walking times the places are still offered; a place no way leads to is left out; nothing nearby asks for no times', async () => {
  const places = [collection(poi('Boylston', 604, 0.004)), collection(poi('Lot', 601, 0.001))]
  const half = await withKey('k', async () => (await fresh()).findNearby(HALL, { fetch: service({ [POIS]: places, [MATRIX]: [500] }).fetch, now: NOW }))
  assert.deepEqual(half.result.found, { stations: [{ name: 'Boylston', detail: null, minutes: null }], parking: [{ name: 'Lot', detail: null, minutes: null }], timed: false })
  const island = await withKey('k', async () => (await fresh()).findNearby(HALL, { fetch: service({ [POIS]: places, [MATRIX]: [{ durations: [[null], [20]] }] }).fetch, now: NOW }))
  assert.deepEqual([island.result.found.stations, island.result.found.parking[0].minutes], [[], 1])
  const { fetch, asked } = service({ [POIS]: [collection(), collection()] })
  await withKey('k', async () => (await fresh()).findNearby(HALL, { fetch, now: NOW }))
  assert.equal(asked.length, 2)
})

test('every failure has a reason; after a limit nothing is asked for a while; the log holds no key and no place', async () => {
  const none = service({})
  assert.deepEqual((await withKey('', async () => (await fresh()).findNearby(HALL, { fetch: none.fetch, now: NOW }))).result, { ok: false, reason: 'not_set_up' })
  for (const [status, reason, wait] of [[429, 'busy', 61_000], [403, 'refused', 301_000], [500, 'unavailable', 0]]) {
    const { fetch, asked } = service({ [POIS]: [status, collection(), status, collection()] })
    const { result, logged } = await withKey('secret-key', async () => {
      const { findNearby } = await fresh()
      const first = await findNearby(HALL, { fetch, now: NOW }), second = await findNearby(HALL, { fetch, now: NOW + 1000 })
      return [first.reason, second.reason, asked.length, wait ? (await findNearby(HALL, { fetch, now: NOW + wait })).reason : null]
    })
    assert.deepEqual(result, [reason, reason, wait ? 2 : 4, wait ? reason : null])
    assert.doesNotMatch(JSON.stringify(logged), /secret-key|42\.35|71\.06/)
  }
  // What a broken index answered in autumn 2026: not JSON.
  const broken = async () => new Response('{"type":"FeatureCollection","bbox":[NaN],"features":[]}', { headers: { 'content-type': 'application/json' } })
  assert.equal((await withKey('k', async () => (await fresh()).findNearby(HALL, { fetch: broken, now: NOW }))).result.reason, 'unavailable')
})

test('chosen places join the lines: a listed one keeps its words and takes the minutes, a new one goes below', () => {
  assert.equal(addPlaces('Boylston; Green Line; 9\nMy tip', [{ name: 'boylston', detail: null, minutes: 5 }, { name: 'Chinatown', detail: null, minutes: 7 }]), 'Boylston; Green Line; 5\nMy tip\nChinatown; 7')
  assert.equal(addPlaces('Boylston; 9', [{ name: 'Boylston', detail: null, minutes: null }]), 'Boylston; 9')
  assert.deepEqual([isListed('A; 3\nBoylston; 9', 'BOYLSTON'), isListed('Boylston Street; 9', 'Boylston')], [true, false])
  assert.equal(cleanPlaceName('  A;B|C\n D '), 'A B C D')
})

test('the key stays on the server, out of the demo, and the privacy page says what is sent', () => {
  const read = (path) => readFileSync(new URL(path, root), 'utf8')
  assert.doesNotMatch(read('env.example'), /NEXT_PUBLIC_OPENROUTE|OPENROUTESERVICE_API_KEY=\S/)
  assert.match(read('lib/nearby/openrouteservice.server.ts'), /^import 'server-only'/)
  assert.match(read('lib/supabase/project-guard.ts'), /'OPENROUTESERVICE_API_KEY'/)
  assert.match(read('app/(legal)/privacy/page.tsx').replace(/\s+/g, ' '), /<strong>openrouteservice<\/strong>[^<]*the location of the venue only, nothing about you/)
})

const VENUE = { id: 'v1', name: 'Lake Hall', city: 'Boston', address: null, latitude: 42.3501, longitude: -71.0601, coordinates_source: 'OpenStreetMap', stations: ['Boylston; Green Line; 9'] }
async function openGuide(t, venue, nearby, run) {
  const sent = []
  await mount(t, async () => {
    const { VenueGuideDialog } = await import(new URL('components/admin/VenueGuideDialog.tsx', root).href)
    return { default: () => createElement(VenueGuideDialog, { venue, onClose() {}, onSaved() {} }) }
  }, {
    '/api/admin/nearby-places': (init) => { sent.push(JSON.parse(init.body)); return nearby() },
    '/api/venues/v1/guide': (init) => { if (init?.body) sent.push(JSON.parse(init.body)); return json({ venue }) },
  }, async (view) => {
    await view.settle()
    const doc = view.window.document
    const button = (label) => [...doc.querySelectorAll('[role="dialog"] button')].find((node) => node.textContent.trim().startsWith(label))
    await run({ ...view, doc, button, sent, press: async (label) => { await act(async () => button(label).click()); await view.settle() }, value: (name) => doc.querySelector(`[name="${name}"]`).value })
  })
}

test('the guide form: what is found is offered, only what is chosen is written down with its source, and nothing is saved by itself', async (t) => {
  const found = { stations: [{ name: 'Boylston', detail: null, minutes: 4 }, { name: 'Chinatown', detail: null, minutes: 6 }], parking: [{ name: 'Common Garage', detail: null, minutes: 5 }], timed: true }
  await openGuide(t, VENUE, () => json(found), async (view) => {
    await view.press('Find nearby')
    assert.deepEqual(view.sent, [{ coordinates: '42.3501, -71.0601' }])
    const boxes = [...view.doc.querySelectorAll('[role="dialog"] input[type="checkbox"]')]
    assert.deepEqual(boxes.map((box) => box.checked), [false, true, false], 'a listed station is not chosen again, and parking is always a choice')
    assert.match(view.doc.body.textContent, /Boylston4 min walk · listed already.*openrouteservice by HeiGIT \| Data from OpenStreetMap/)
    await act(async () => boxes[0].click())
    await view.press('Add 2')
    assert.deepEqual([view.value('stations'), view.value('parking_places'), view.value('places_source')], ['Boylston; Green Line; 4\nChinatown; 6', '', 'openrouteservice'])
    assert.equal(view.sent.length, 1)
    await view.press('Save guide')
    assert.deepEqual(view.sent[1].set, { stations: 'Boylston; Green Line; 4\nChinatown; 6', places_source: 'openrouteservice' })
  })
})

test('the guide form without an answer, or without coordinates: it says so and the fields stay', async (t) => {
  await openGuide(t, VENUE, () => json({ error: 'The map service did not answer. Try again, or write them yourself.' }, 503), async (view) => {
    await view.press('Find nearby')
    assert.match(view.doc.body.textContent, /did not answer/)
    assert.equal(view.value('stations'), 'Boylston; Green Line; 9')
  })
  await openGuide(t, { ...VENUE, latitude: null, longitude: null }, () => json({}), async (view) => {
    assert.equal(view.button('Find nearby').disabled, true)
    assert.match(view.doc.body.textContent, /Needs the coordinates of the venue/)
  })
  await openGuide(t, { ...VENUE, latitude: 42.35, longitude: -71.06 }, () => json({}), async (view) => {
    // Few decimals are no error (V2.3.1): a trailing zero is lost in every JSON file. The form only says what it may mean.
    assert.equal(view.button('Find nearby').disabled, false)
    assert.match(view.doc.body.textContent, /a kilometer/)
  })
})
