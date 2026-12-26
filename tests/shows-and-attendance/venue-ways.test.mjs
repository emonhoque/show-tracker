// The way to a venue (FT-0144, FT-0143, FT-0146) and the services a member prefers (FT-0286): which address each maps app is given, what a
// venue says about transit, parking and the door, and that the other service is always within reach. Shared jsdom harness; no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, failure, mount } from '../helpers/ui/route-harness.mjs'

const { directionsUrl, mapsUrl } = await import('../../lib/maps.ts')
const { linkServices, preferredFirst } = await import('../../lib/link-services.ts')
const { LinkServicesProvider } = await import(new URL('components/links/LinkServices.tsx', root).href)
const { VenueWays } = await import(new URL('components/venue/VenueWays.tsx', root).href)
const { LinkSettings } = await import(new URL('components/settings/LinkSettings.tsx', root).href)
const { PlatformLinks } = await import(new URL('components/artists/PlatformLinks.tsx', root).href)

const HALL = { name: 'Lake Hall', address: '1 Pier Road', city: 'Toronto', region: 'ON', country: 'CA' }
const within = (services, node) => async () => ({ default: () => createElement(LinkServicesProvider, { initial: linkServices(services) }, node) })
const query = (href) => Object.fromEntries(new URL(href).searchParams)

test('directions go to the stored point, else to the venue\'s own words, in the form each maps app documents', () => {
  const placed = { ...HALL, latitude: '43.640100', longitude: -79.3775 }
  assert.equal(directionsUrl('google', placed, 'transit'), 'https://www.google.com/maps/dir/?api=1&destination=43.6401%2C-79.3775&travelmode=transit')
  assert.equal(directionsUrl('apple', placed, 'walking'), 'https://maps.apple.com/?daddr=43.6401%2C-79.3775&dirflg=w')
  assert.match(query(directionsUrl('google', HALL, 'driving')).destination, /^Lake Hall, 1 Pier Road, Toronto/)
  assert.deepEqual(['transit', 'driving', 'walking'].map((mode) => query(directionsUrl('apple', HALL, mode)).dirflg), ['r', 'd', 'w'])
  assert.deepEqual([new URL(mapsUrl('google', HALL)).host, new URL(mapsUrl('apple', HALL)).host], ['www.google.com', 'maps.apple.com'])
})

test('without a choice, or with one this version does not know, the order is the one the app always had', () => {
  for (const row of [null, {}, { music_service: 'tidal', maps_service: 3 }]) assert.deepEqual(linkServices(row), { music: 'spotify', maps: 'google' })
  assert.deepEqual(linkServices({ music_service: 'apple_music', maps_service: 'apple' }), { music: 'apple_music', maps: 'apple' })
  assert.deepEqual(preferredFirst(['a', 'b', 'c'], (item) => item === 'c'), ['c', 'a', 'b'])
})

test('pick your way: one way at a time, from the station or the car park to the door, with the preferred app and the other beside it', async (t) => {
  const guide = {
    ...HALL, latitude: 43.6401, longitude: -79.3775, coordinates_source: 'OpenStreetMap', guide_checked_on: '2026-12-26', website_url: 'https://hall.example.test', places_source: 'openrouteservice',
    stations: ['Union; Line 1; 9', 'Pier Stop'], transit_note: 'Last train at 1 AM.', parking_places: ['Lake Garage; 14 Lake St; 3', 'Lot B; cash only'], entry_note: 'Small bags only.',
  }
  await mount(t, within({ maps_service: 'apple' }, createElement(VenueWays, { venue: guide })), {}, async (view) => {
    const { container } = view
    const pick = async (value) => { await act(async () => container.querySelector(`input[value="${value}"]`).click()); await view.settle() }
    const go = () => container.querySelector('.venue-ways-go a')
    const route = () => container.querySelector('.venue-ways-route')?.textContent ?? null
    assert.match(route(), /UnionLine 19 minutes on footLake Hall1 Pier Road/)
    assert.match(view.text(), /Last train at 1 AM/)
    assert.doesNotMatch(view.text(), /Lake Garage/)
    assert.deepEqual([go().textContent, query(go().href).dirflg, new URL(container.querySelectorAll('.venue-ways-go a')[1].href).host], ['Transit directions (opens Apple Maps in a new tab)', 'r', 'www.google.com'])
    await act(async () => container.querySelector('.venue-ways-others button').click())
    assert.match(route(), /Pier StopThen on foot/)
    assert.equal(view.window.document.activeElement.textContent, 'Pier Stop', 'the keyboard stays with what was chosen')
    assert.deepEqual([...container.querySelectorAll('.venue-ways-others b')].map((node) => node.textContent), ['Union'])
    // A street address can be driven to; a remark cannot, so that drive ends at the venue.
    await pick('driving')
    assert.match(go().textContent, /^Drive to Lake Garage/)
    assert.deepEqual(query(go().href), { daddr: 'Lake Garage, 14 Lake St, Toronto, Canada', dirflg: 'd' })
    await act(async () => container.querySelector('.venue-ways-others button').click())
    assert.deepEqual([go().textContent.slice(0, 18), query(go().href).daddr], ['Driving directions', '43.6401,-79.3775'])
    await pick('walking')
    assert.deepEqual([route(), query(go().href).dirflg], [null, 'w'])
    assert.deepEqual([...container.querySelectorAll('dt')].map((term) => term.textContent), ['At the door'], 'nothing is said about accessibility, so nothing is drawn')
    assert.match(view.text(), /Checked Dec 26, 2026.*© openrouteservice by HeiGIT \| Data from OpenStreetMap, CC BY-SA 4\.0/)
    assert.ok([...container.querySelectorAll('a')].every((link) => link.rel === 'noopener noreferrer' && link.target === '_blank'))
  })
})

test('a venue with parking alone starts with the car; one with only an address has the three directions and nothing to pick', async (t) => {
  await mount(t, within({}, createElement(VenueWays, { venue: { ...HALL, parking_note: 'Use the harbor lots.' } })), {}, async (view) => {
    assert.equal(view.container.querySelector('input:checked').value, 'driving')
    assert.match(view.text(), /Use the harbor lots/)
    assert.doesNotMatch(view.text(), /No parking is written down/)
  })
  await mount(t, within({}, createElement(VenueWays, { venue: HALL })), {}, async (view) => {
    assert.equal(view.container.querySelectorAll('h3, input, .venue-ways-foot').length, 0)
    assert.deepEqual([...view.container.querySelectorAll('a')].map((link) => new URL(link.href).host), ['www.google.com', 'www.google.com', 'www.google.com', 'maps.apple.com'])
  })
})

test('Settings: a choice is saved to the account and orders the links at once; one that is not saved goes back', async (t) => {
  const saves = []
  let refuse = false
  const artist = { artist_name: 'Sample Act', spotify_url: `https://open.spotify.com/artist/${'a'.repeat(22)}`, apple_music_url: 'https://music.apple.com/us/artist/sample/123456' }
  await mount(t, within({}, createElement('div', null, createElement(LinkSettings), createElement(PlatformLinks, { artist }))), {
    '/api/profile/links': (init) => { const body = JSON.parse(init.body); saves.push([init.method, body]); return refuse ? failure() : json({ service: body.service }) },
  }, async (view) => {
    const pick = async (value) => { await act(async () => view.container.querySelector(`input[value="${value}"]`).click()); await view.settle() }
    const order = () => [...view.container.querySelectorAll('.platform-link')].map((link) => link.dataset.platform)
    assert.deepEqual(order(), ['spotify', 'apple'])
    await pick('apple_music')
    assert.deepEqual(saves, [['PATCH', { kind: 'music', service: 'apple_music' }]])
    assert.deepEqual(order(), ['apple', 'spotify'])
    refuse = true
    await pick('spotify')
    assert.deepEqual(order(), ['apple', 'spotify'])
    assert.match(view.text(), /could not be saved/)
  })
})
