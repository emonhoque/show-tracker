// What the review of a show package says beside its shows (FT-0246): a picture no show uses, a show that was called off, and the new date of a
// postponed one. The rules are in tests/import-export/festival-import.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { mount, root } from '../helpers/ui/route-harness.mjs'

const flow = await import('../../lib/show-import/review-state.ts')

const NOW = new Date('2027-01-05T12:00:00Z')
const queue = { subscribe: () => () => {}, getStatus: (() => { const status = { used: 0, cap: 5, unavailable: false, pausedUntil: null }; return () => status })(), read: () => ({ status: 'idle' }), suggest() {}, secondsUntilResume: () => 0, allowMore() {} }
const poster = (key) => [key, { key, name: key, problem: null, width: 600, height: 800, bytes: 100 }]
const saved = (date, lifecycle_status) => ({ id: 'c0000000-0000-4000-8000-000000000001', slug: 'lakeside', title: 'Lakeside Sound', date, time_local: '20:00', venue: 'Lantern Hall', city: 'Boston', venue_id: null, artists: [], poster_url: null, group_name: null,
  enrichment: { date_time: `${date}T00:00:00Z`, lifecycle_status, series_id: null, lineup_revision: 1, ticket_url: null, ticket_provider: null, google_photos_url: null, zone: 'America/New_York', schedule: [], presales: [] } })
const review = (shows = []) => {
  const state = flow.startReview({ schema_version: 2, venues: [{ ref: 'hall', name: 'Lantern Hall', city: 'Boston', time_zone: 'America/New_York' }], artists: [], groups: [],
    shows: [{ import_id: 'one', title: 'Lakeside Sound', date: '2027-06-12', time: '20:00', venue: 'hall', lineup: [], poster: 'posters/day.jpg' }] }, { venues: { hall: [] }, artists: {}, groups: {}, shows })
  const ctx = flow.reviewContext(state, new Map([poster('posters/day.jpg'), poster('posters/map.png')]), NOW)
  return { state, ctx, plans: flow.planShows(ctx, state.matches) }
}
const nothing = () => {}
/** Loaded inside the mount: Radix reads the document when it loads, so the jsdom globals must exist first. */
const load = (name, props) => async () => {
  const Part = (await import(new URL(`components/show-import/${name}.tsx`, root).href))[name]
  const Host = () => createElement(Part, props)
  return { default: Host }
}
const page = () => globalThis.document.body.textContent

test('the summary names a picture of the package that no show uses', async (t) => {
  const { ctx, plans } = review()
  await mount(t, load('PackageSummary', { ctx, plans, details: new Map(), onDetail: nothing, onPresale: nothing }), {}, async (view) => {
    assert.match(view.text(), /Left out or worth a look \(1\)/)
    assert.match(view.container.textContent, /posters\/map\.png: no show of the package uses this picture, so it is not imported\./)
    assert.doesNotMatch(view.container.textContent, /day\.jpg/)
  })
})

test('a postponed show is offered as what the entry may be, with the way to give it its new date and not as an update', async (t) => {
  const { state, ctx } = review([saved('2027-05-01', 'postponed')])
  await mount(t, load('PackageShowEditor', { state, ctx, show: ctx.shows[0], queue, posterFor: () => null, onAddPoster: async () => ({ error: '' }), onSave: nothing, onUpdateInstead: nothing, onClose: nothing }), {}, async () => {
    assert.match(page(), /This may be the new date of a postponed show/)
    assert.match(page(), /give the show its new date with “Change status” in its menu/)
    assert.match(page(), /A separate show/)
    assert.doesNotMatch(page(), /Add to that show/)
  })
})

test('adding to a cancelled show says that it is cancelled', async (t) => {
  const { ctx, plans } = review([saved('2027-06-12', 'cancelled')])
  await mount(t, load('UpdateShowDialog', { show: ctx.shows[0], ctx, plan: plans[0], start: saved('2027-06-12').id, poster: null, onSave: nothing, onEditPackage: nothing, onClose: nothing }), {}, async () => {
    assert.match(page(), /Lantern Hall, BostonCancelled/)
  })
})
