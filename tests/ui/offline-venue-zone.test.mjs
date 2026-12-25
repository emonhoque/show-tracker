// The offline copy keeps a venue's own time zone, and the saved list reads dates and times in it (DR-487).
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

const allowlist = await import(new URL('lib/offline/allowlist.ts', root).href)
const { OfflineHome } = await import(new URL('components/offline/OfflineHome.tsx', root).href)

test('a show abroad is listed on its own day at its own time', async (t) => {
  // 20:00 on June 12 in Tokyo is 07:00 the same day in New York; 20:00 in New York would read June 12 too, so the hour tells.
  const show = allowlist.pickShow({
    id: 'tokyo', slug: 'tokyo-night', title: 'Tokyo Night', date_time: '2027-06-12T11:00:00.000Z', time_local: '20:00', city: 'Tokyo',
    venue: 'Hall', venue_time_zone: 'Asia/Tokyo', created_at: '2027-01-01T00:00:00.000Z', myStatus: 'going', rsvps: { going: [], maybe: [], not_going: [] },
  })
  assert.equal(show.venue_time_zone, 'Asia/Tokyo')
  const entry = { viewerId: 'me', show, lineup: [], schedule: [], planners: {}, myPicks: [], details: null, autoTab: true, venue: null, checklist: [], festival: null, scheduleEdit: null, window: { opensAt: '2027-06-12T00:00:00.000Z', closesAt: '2027-06-12T20:00:00.000Z' } }
  const snapshot = { windowDays: 30, shows: [entry], festivals: [] }
  await mount(t, async () => ({ default: () => createElement(OfflineHome, { snapshot, now: new Date('2027-06-01T00:00:00Z') }) }), {}, async (view) => {
    assert.match(view.text(), /8:00 PM (GMT\+9|JST)/)
    assert.doesNotMatch(view.text(), /7:00 AM/)
  })
})
