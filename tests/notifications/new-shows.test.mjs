// FT-0403: the "New shows" notification as a producer of the engine, against the in-memory store. What is due and for whom is the database's
// answer (MIG-131, tests/db/features/new-shows-database.mjs). Verified here: on in the Notification Center and off for push by default; one show opens
// its page, several are one notification that opens Shows; repeated runs create nothing; a member who turned the category off gets nothing; the
// words name the day and the place, never a person. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { fakeSender, memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const { announceNewShows } = await import('../../lib/notifications/consumers/new-shows.ts')
const job = await import('../../lib/notifications/job.ts')
const categories = await import('../../lib/notifications/categories.ts')
const { newShowsContent, pushText } = await import('../../lib/notifications/templates.ts')
const { contextLine } = await import('../../lib/notifications/row-text.ts')

const [ADA, BEN, CAL] = [1, 2, 3].map(synthetic)
const NOW = new Date('2027-07-01T16:15:00Z')
const BATCH = '2027-07-01T16:15:00+00:00'
const show = (n, users, over = {}) => ({ batch: BATCH, show_id: `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Fixture ${n}`, venue: 'The Venue', city: 'Boston', starts_at: '2027-07-11T00:00:00Z', user_ids: users, ...over })
const members = { [ADA]: {}, [BEN]: {}, [CAL]: { choices: [{ category: 'new_shows', in_app: false, push: false }] } }

test('members see the category; it is on in the Notification Center and off for push until they choose otherwise', () => {
  const own = categories.MEMBER_CATEGORIES.find((category) => category.id === 'new_shows')
  assert.deepEqual([own.label, own.defaults.inApp, own.defaults.push], ['New shows', true, false])
})

test('one show: its title, day and place, opening its page, once however often the job repeats it', async () => {
  const store = memoryStore({ members, newShows: [show(1, [ADA, BEN, CAL])] })
  assert.deepEqual(await announceNewShows(store, NOW), { shows: 1, created: 2 }, 'the member who turned it off gets nothing')
  assert.deepEqual(await announceNewShows(store, new Date(NOW.getTime() + 300_000)), { shows: 1, created: 0 })
  const [n] = store.state.notifications
  assert.deepEqual([n.category, n.title, n.body, n.url, n.in_app, n.urgent], ['new_shows', 'New show: Fixture 1', 'Sat, Jul 10 at The Venue, Boston.', `/shows/${show(1).show_id}`, true, false])
  assert.equal(contextLine(n), null, 'the reason says nothing the row does not')
})

test('an import is one notification that opens Shows, counted for each member without the shows that are not theirs to hear about', async () => {
  const shows = Array.from({ length: 20 }, (_, i) => show(i + 1, i === 0 ? [ADA] : [ADA, BEN]))
  const store = memoryStore({ members, newShows: shows })
  assert.equal((await announceNewShows(store, NOW)).created, 2)
  const of = (user) => store.state.notifications.filter((n) => n.user_id === user)
  assert.deepEqual(of(ADA).map((n) => [n.title, n.body, n.url, n.topic]), [['20 new shows', 'Fixture 1, Fixture 2, Fixture 3 and 17 more.', '/shows', null]])
  assert.equal(of(BEN)[0].title, '19 new shows')
  // Ben answers one of them before the job repeats the announcement: still the one notification he has.
  store.state.newShows = shows.map((s, i) => (i === 1 ? { ...s, user_ids: [ADA] } : s))
  assert.equal((await announceNewShows(store, NOW)).created, 0)
  // The next announcement is another one.
  store.state.newShows = [show(30, [ADA], { batch: '2027-07-01T18:00:00+00:00' })]
  assert.equal((await announceNewShows(store, NOW)).created, 1)
})

test('the words: a short list, the venue\'s day, a place abroad with its country, and nothing on a lock screen that hides details', () => {
  assert.equal(newShowsContent([show(1, []), show(2, [])]).body, 'Fixture 1 and Fixture 2.')
  assert.equal(newShowsContent([show(1, []), show(2, []), show(3, [])]).body, 'Fixture 1, Fixture 2 and Fixture 3.')
  const abroad = show(1, [], { city: 'Toronto', starts_at: '2027-07-11T04:30:00Z', venue_time_zone: 'America/Vancouver', venue_place: { region: 'ON', country: 'CA' } })
  assert.equal(newShowsContent([abroad]).body, 'Sat, Jul 10 at The Venue, Toronto, Canada.')
  assert.ok(newShowsContent(Array.from({ length: 5 }, (_, i) => show(i, [], { title: 'x'.repeat(200) }))).body.length <= 300)
  assert.deepEqual(pushText({ category: 'new_shows', title: 'New show: Secret', body: 'x' }, false), { title: 'Show Tracker', body: 'A show was added.' })
})

test('the job announces after the bucket list, pushes only to who asked for it, and one failing step does not stop the others', async () => {
  const wants = { settings: { quiet_enabled: false }, choices: [{ category: 'new_shows', in_app: true, push: true }] }
  const store = memoryStore({ members: { [ADA]: { settings: { quiet_enabled: false } }, [BEN]: wants }, devices: { [ADA]: ['a1'], [BEN]: ['b1'] }, newShows: [show(1, [ADA, BEN])] })
  const now = new Date(), sender = fakeSender()
  const result = await job.runNotificationJob(store, sender, now)
  assert.deepEqual([result.status, result.counts.new_shows_shows, result.counts.new_shows_created, sender.sent.length], ['succeeded', 1, 2, 1])
  const order = store.state.calls.map(([name]) => name)
  assert.ok(order.indexOf('bucketListCandidates') < order.indexOf('newShows'))
  const broken = memoryStore({ members })
  broken.newShows = async () => { throw new Error('no such function') }
  const partial = await job.runNotificationJob(broken, null, new Date())
  assert.deepEqual([partial.status, partial.failedSteps], ['failed', ['new_shows']])
})
