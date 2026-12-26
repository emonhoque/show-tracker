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

test('the way there: only what is known is drawn, and the preferred app opens the directions with the other beside it', async (t) => {
  const guide = {
    ...HALL, latitude: 43.6401, longitude: -79.3775, coordinates_source: 'OpenStreetMap', guide_checked_on: '2026-12-26', website_url: 'https://hall.example.test',
    stations: ['Union; Line 1; 9', 'Pier Stop'], parking_places: ['Lake Garage; 14 Lake St; 3', 'Lot B; cash only'], entry_note: 'Small bags only.',
  }
  await mount(t, within({ maps_service: 'apple' }, createElement(VenueWays, { venue: guide })), {}, async (view) => {
    const links = [...view.container.querySelectorAll('a')]
    assert.deepEqual(links.slice(0, 4).map((link) => new URL(link.href).host), ['maps.apple.com', 'maps.apple.com', 'maps.apple.com', 'www.google.com'])
    assert.deepEqual([...view.container.querySelectorAll('h3')].map((heading) => heading.textContent), ['By transit', 'Parking', 'At the door'], 'nothing is said about accessibility, so nothing is drawn')
    assert.match(view.text(), /UnionLine 19 min walk/)
    assert.match(view.text(), /Checked Dec 26, 2026.*OpenStreetMap contributors/)
    // A street address can be navigated to; a remark cannot.
    assert.deepEqual([...view.container.querySelectorAll('.venue-ways-place a')].map((link) => query(link.href).daddr), ['Lake Garage, 14 Lake St, Toronto, Canada'])
    assert.ok(links.every((link) => link.rel === 'noopener noreferrer' && link.target === '_blank'))
  })
  await mount(t, within({}, createElement(VenueWays, { venue: HALL })), {}, async (view) => {
    assert.equal(view.container.querySelectorAll('h3, .venue-ways-foot').length, 0)
    assert.equal(new URL(view.container.querySelector('a').href).host, 'www.google.com')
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
