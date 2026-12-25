// V2.2 WS-G (FT-0140, D-19): the artist bucket list. The derivation (completion only by confirmed attendance after listing; a previously seen
// artist can be listed to see again; upcoming matches), the optional alert producer against the in-memory store with a fake clock (once only,
// off by default, shows already answered excluded by the database read), and source guarantees (private by design: the routes use the member's
// own session and no elevated client; the list is independent of tracking and follows). Database privacy is in tests/db/features/bucket-list-database.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { migrationRel } from '../helpers/database/migration-source.mjs'
import { memoryStore, synthetic } from '../helpers/fixtures/notification-store.mjs'

const { deriveBucketList } = await import('../../lib/bucket-list.ts')
const consumer = await import('../../lib/notifications/consumers/bucket-list.ts')
const job = await import('../../lib/notifications/job.ts')
const categories = await import('../../lib/notifications/categories.ts')

const NOW = new Date('2027-03-01T12:00:00Z')
const A = 'a0000000-0000-4000-8000-000000000001'
const row = (show, over = {}) => ({ id: `e-${show}`, show_id: show, slot: 0, billing: 'Headliner', artist_id: A, billed_name: 'Fixture Band', set_tag: null, b2b_group: null, ...over })
const show = (id, when) => ({ id, title: `Show ${id}`, date_time: when, venue: 'Hall', city: 'City' })
const run = (over) => deriveBucketList({ entries: [{ artist_id: A, created_at: '2027-01-01T00:00:00Z', alerts: false }], lineup: [], grouped: [], shows: [], myStatus: new Map(), selections: new Map(), now: NOW, ...over }).entries[0]

test('an open entry with no shows has no completion and no upcoming shows', () => {
  const s = run({})
  assert.deepEqual([s.completed_at, s.completed_show_id, s.seen_before, s.upcoming], [null, null, false, []])
})

test('confirmed attendance after the artist was listed completes the entry; the show is named', () => {
  const s = run({ lineup: [row('s1')], shows: [show('s1', '2027-02-01T20:00:00Z')], myStatus: new Map([['s1', 'going']]) })
  assert.equal(s.completed_show_id, 's1')
  assert.equal(s.completed_at, '2027-02-01T20:00:00Z')
})

test('the soonest shows are named, and one the member is going to is always among them', () => {
  const ids = ['u1', 'u2', 'u3', 'u4', 'u5']
  const base = { lineup: ids.map((id) => row(id)), shows: ids.map((id, i) => show(id, `2027-0${4 + i}-01T20:00:00Z`)) }
  assert.deepEqual([run(base).upcoming.map((s) => s.id), run(base).upcoming_total], [['u1', 'u2', 'u3'], 5])
  assert.deepEqual(run({ ...base, myStatus: new Map([['u2', 'going'], ['u5', 'going']]) }).upcoming.map((s) => s.id), ['u1', 'u2', 'u3'])
  assert.deepEqual(run({ ...base, myStatus: new Map([['u5', 'going']]) }).upcoming.map((s) => [s.id, s.going]), [['u1', false], ['u2', false], ['u5', true]])
})

test('each show carries its venue\'s zone, so its day is the day there', () => {
  const lineup = [row('s1'), row('s2')]
  const tokyo = { ...show('s2', '2027-04-01T10:00:00Z'), venue_time_zone: 'Asia/Tokyo' }
  const s = run({ lineup, shows: [{ ...show('s1', '2027-02-01T20:00:00Z'), venue_time_zone: 'Europe/London' }, tokyo], myStatus: new Map([['s1', 'going']]) })
  assert.equal(s.completed_time_zone, 'Europe/London')
  assert.equal(s.upcoming[0].venue_time_zone, 'Asia/Tokyo')
})

test('attendance BEFORE listing never completes it: an artist already seen can be listed to see again', () => {
  const s = run({ lineup: [row('old')], shows: [show('old', '2026-06-01T20:00:00Z')], myStatus: new Map([['old', 'going']]) })
  assert.equal(s.completed_at, null)
  assert.equal(s.seen_before, true)
  const again = run({ lineup: [row('old'), row('new')], shows: [show('old', '2026-06-01T20:00:00Z'), show('new', '2027-02-10T20:00:00Z')], myStatus: new Map([['old', 'going'], ['new', 'going']]) })
  assert.equal(again.completed_show_id, 'new')
  assert.equal(again.seen_before, true)
})

test('going to an upcoming show, maybe, or a past show not answered Going does not complete; the upcoming show is listed with the going flag', () => {
  const s = run({
    lineup: [row('up'), row('maybe'), row('missed')],
    shows: [show('up', '2027-04-01T20:00:00Z'), show('maybe', '2027-02-02T20:00:00Z'), show('missed', '2027-02-03T20:00:00Z')],
    myStatus: new Map([['up', 'going'], ['maybe', 'maybe']]),
  })
  assert.equal(s.completed_at, null)
  assert.deepEqual(s.upcoming.map((u) => [u.id, u.going]), [['up', true]])
})

test('Artists Seen is respected: a past Going show where the member ticked someone else does not count', () => {
  const lineup = [row('s1'), row('s1', { id: 'other', slot: 1, artist_id: 'zzz', billed_name: 'Other' })]
  const base = { lineup: [row('s1')], shows: [show('s1', '2027-02-01T20:00:00Z')], myStatus: new Map([['s1', 'going']]) }
  assert.equal(run({ ...base, selections: new Map([['s1', new Set(['other'])]]) }).completed_at, null)
  assert.equal(run({ ...base, selections: new Map([['s1', new Set(['e-s1'])]]) }).completed_show_id, 's1')
  void lineup
})

test('a back-to-back partner tick counts for the whole joint set', () => {
  const s = run({
    lineup: [row('s1', { b2b_group: 1 })], grouped: [row('s1', { b2b_group: 1 }), row('s1', { id: 'mate', slot: 1, artist_id: 'zzz', b2b_group: 1 })],
    shows: [show('s1', '2027-02-01T20:00:00Z')], myStatus: new Map([['s1', 'going']]), selections: new Map([['s1', new Set(['mate'])]]),
  })
  assert.equal(s.completed_show_id, 's1')
})

test('upcoming shows are soonest first and capped at three', () => {
  const ids = ['u4', 'u1', 'u3', 'u2']
  const when = { u1: '2027-03-10T20:00:00Z', u2: '2027-03-11T20:00:00Z', u3: '2027-03-12T20:00:00Z', u4: '2027-03-13T20:00:00Z' }
  const s = run({ lineup: ids.map((id) => row(id)), shows: ids.map((id) => show(id, when[id])) })
  assert.deepEqual(s.upcoming.map((u) => u.id), ['u1', 'u2', 'u3'])
})

// ---- Listing an artist again (MIG-107) ----------------------------------------------------------------------------------------------

const list = (over) => deriveBucketList({ entries: [], history: [], lineup: [], grouped: [], shows: [], myStatus: new Map(), selections: new Map(), now: NOW, ...over })
const nights = (...days) => ({
  lineup: days.map((day) => row(day)), shows: days.map((day) => show(day, `${day}T20:00:00Z`)), myStatus: new Map(days.map((day) => [day, 'going'])),
})
const open = (created_at, artist_id = A) => ({ artist_id, created_at, alerts: false })
const cycle = (id, listed_at, ended_at, artist_id = A) => ({ id, artist_id, listed_at, ended_at })

test('listed again: the earlier listing keeps its own dates and night, and the artist is still to see', () => {
  const { entries: [entry], earlier } = list({ entries: [open('2026-06-01T00:00:00Z')], history: [cycle('c1', '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z')], ...nights('2026-03-10') })
  assert.equal(entry.completed_at, null)
  assert.equal(entry.created_at, '2026-06-01T00:00:00Z')
  assert.deepEqual([entry.times_before, entry.last_before.id], [1, '2026-03-10'])
  assert.deepEqual(earlier.map((item) => [item.id, item.listed_at, item.show.id]), [['c1', '2026-01-01T00:00:00Z', '2026-03-10']])
})

test('listed and seen three times: three separate nights, newest first, each with the show that completed it', () => {
  const { entries: [entry], earlier } = list({
    entries: [open('2026-10-01T00:00:00Z')],
    history: [cycle('c1', '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z'), cycle('c2', '2026-06-01T00:00:00Z', '2026-10-01T00:00:00Z')],
    ...nights('2026-03-10', '2026-04-10', '2026-07-10', '2026-12-10'),
  })
  assert.equal(entry.completed_show_id, '2026-12-10')
  assert.deepEqual(earlier.map((item) => item.show.id), ['2026-07-10', '2026-03-10'], 'the first night of each listing, as for an open entry')
})

test('a night completes one listing only, however the listings came to overlap', () => {
  const overlap = { history: [cycle('c1', '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z'), cycle('c2', '2026-02-01T00:00:00Z', '2026-06-01T00:00:00Z')] }
  const one = list({ entries: [open('2026-01-15T00:00:00Z')], ...overlap, ...nights('2026-03-10') })
  assert.equal(one.earlier.length, 1)
  assert.equal(one.entries[0].completed_at, null, 'the open entry does not take a night an earlier listing holds')
  const two = list({ entries: [open('2026-06-01T00:00:00Z')], ...overlap, ...nights('2026-03-10', '2026-04-10') })
  assert.deepEqual(two.earlier.map((item) => item.show.id).sort(), ['2026-03-10', '2026-04-10'])
})

test('an earlier listing follows the attendance, as an open one does: a corrected answer or Artists Seen takes its night away, and nothing is made up', () => {
  const base = { entries: [open('2026-06-01T00:00:00Z')], history: [cycle('c1', '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z')], ...nights('2026-03-10') }
  assert.deepEqual(list({ ...base, myStatus: new Map([['2026-03-10', 'not_going']]) }).earlier, [])
  assert.deepEqual(list({ ...base, selections: new Map([['2026-03-10', new Set(['someone-else'])]]) }).earlier, [])
  assert.deepEqual(list({ ...base, ...nights('2026-06-10') }).earlier, [], 'a night after the listing ended is not its own')
})

test('an earlier listing stays when the artist is no longer on the list', () => {
  const { entries, earlier } = list({ history: [cycle('c1', '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z')], ...nights('2026-03-10') })
  assert.deepEqual([entries.length, earlier.length], [0, 1])
})

// ---- Alerts --------------------------------------------------------------------------------------------------------------------------

const [ADA] = [1].map(synthetic)
const cand = (over = {}) => ({ user_id: ADA, artist_id: A, artist_name: 'Fixture Band', show_id: 's9', title: 'Fixture Night', venue: 'Hall', city: 'City', starts_at: '2027-04-01T20:00:00Z', ...over })

test('the category is active; an alert is created once per member, artist and show, however often the job runs', async () => {
  assert.equal(categories.categoryDefinition('bucket_list').status, 'active')
  const store = memoryStore({ members: { [ADA]: { settings: { quiet_enabled: false } } }, bucketListCandidates: [cand()] })
  assert.deepEqual(await consumer.generateBucketListAlerts(store, NOW), { candidates: 1, created: 1 })
  assert.deepEqual(await consumer.generateBucketListAlerts(store, new Date(NOW.getTime() + 300_000)), { candidates: 1, created: 0 })
  const made = [...store.state.notifications.values()]
  assert.equal(made.length, 1)
  assert.equal(made[0].category, 'bucket_list')
  assert.match(made[0].title, /Fixture Band is playing Fixture Night/)
  assert.equal(made[0].url, '/shows/s9')
  assert.match(made[0].reason, /bucket list/)
})

test('a different show of the same artist is a new alert; no candidates means no work', async () => {
  const store = memoryStore({ members: { [ADA]: { settings: { quiet_enabled: false } } }, bucketListCandidates: [cand(), cand({ show_id: 's10' })] })
  assert.equal((await consumer.generateBucketListAlerts(store, NOW)).created, 2)
  assert.deepEqual(await consumer.generateBucketListAlerts(memoryStore({}), NOW), { candidates: 0, created: 0 })
})

test('the job runs the bucket step', async () => {
  const store = memoryStore({ members: { [ADA]: { settings: { quiet_enabled: false } } }, bucketListCandidates: [cand()] })
  const result = await job.runNotificationJob(store, null, NOW)
  assert.equal(result.counts.bucket_created, 1)
})

// ---- Source guarantees ---------------------------------------------------------------------------------------------------------------

const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('private by design: the routes use the member\'s own session, never an elevated client; the list is independent of tracking and follows', () => {
  for (const file of ['app/api/bucket-list/route.ts', 'app/api/bucket-list/[artistId]/route.ts', 'lib/bucket-list.server.ts']) {
    const text = source(file)
    assert.doesNotMatch(text, /createSupabaseAdminClient|service_role|SUPABASE_SECRET/, `${file} has no elevated client`)
    assert.doesNotMatch(text, /user_artists|is_active|discord_artist_follows|\/tracking/, `${file} does not touch tracking or follows`)
  }
  const migration = source(migrationRel('20261230100000_artist_bucket_list.sql'))
  assert.match(migration, /alerts\s+boolean not null default false/, 'alerts are off by default')
  assert.doesNotMatch(migration.slice(0, migration.indexOf('-- 2. Alert candidates')), /is_admin/, 'no administrator exception on the table or its policies')
})

test('the list sits beside Goals: still to see first, everyday words, and every action in one place', () => {
  const page = source('components/bucket-list/BucketList.tsx')
  assert.ok(page.indexOf("heading('Still to see'") > 0 && page.indexOf("heading('Still to see'") < page.indexOf("heading('Seen'"))
  assert.match(page, /className="bucket-artist" href=\{`\/artists\/\$\{artist\.artist_id\}`\}/, 'an artist is one tap from their page')
  assert.match(page, /title="Remove this night from Seen\?"/, 'a night is asked about first; an artist still to see is removed at once')
  const sheet = source('components/bucket-list/BucketSheet.tsx')
  for (const words of ['Tell me about new shows', 'Open artist page', 'Remove from bucket list', 'I want to see them again']) assert.ok(sheet.includes(words), words)
  assert.match(source('app/music/bucket-list/page.tsx'), /redirect\('\/profile\/goals\/bucket-list'\)/, 'the earlier address still works')
  assert.doesNotMatch(source('components/MusicToolbar.tsx'), /bucket/i)
  assert.match(source('components/ArtistDetail.tsx'), /'Remove from bucket list' : 'Add to bucket list'/)
})

test('Streaming profiles are one entry under Edit Artist; the three separate menu entries are gone', () => {
  const page = source('components/ArtistDetail.tsx')
  assert.doesNotMatch(page, /Find on Spotify|Find on Apple Music|SoundCloud profile…|Add SoundCloud profile/)
  assert.match(source('components/EntityDialogs.tsx'), /<StreamingProfiles/)
  const sp = source('components/artists/StreamingProfiles.tsx')
  for (const dialog of ['ArtistSpotifyDialog', 'ArtistAppleMusicDialog', 'ArtistSoundCloudDialog']) assert.match(sp, new RegExp(dialog), `${dialog} is still used`)
})
