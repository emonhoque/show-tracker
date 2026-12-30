// Saving a directory file (V2.2.5, DEC-951): what the server refuses, how values become columns, how lineup steps become a full lineup, and that
// every route answers administrators only. Database and Spotify are stand-ins; made-up data.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const id = (n) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
globalThis.transferTest = { admin: true, calls: [], shows: [], answer: { data: { operation: id(1), changed: 1, created: 0 }, error: null } }
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/server') return next('next/server.js', context)
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
    // The import routes' session helper is not used here; only its wording of database refusals is.
    if (specifier === '@/lib/supabase/server') return { url: 'data:text/javascript,' + encodeURIComponent('export const getAuthenticatedUser = async () => ({})'), shortCircuit: true }
    if (specifier === '@/lib/admin') return { url: 'data:text/javascript,' + encodeURIComponent(`export async function requireAdmin() {
      const t = globalThis.transferTest
      if (!t.admin) return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
      return { ok: true, userId: 'u', supabase: { rpc: async (name, args) => { t.calls.push([name, args]); return t.answer }, from: () => ({ select: () => ({ in: async () => ({ data: t.shows, error: null }) }) }) } }
    }
    // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
    export async function requirePermission(permission) {
      const t = globalThis.transferTest, held = t.permissions ?? [], who = t.who
      if (held.includes(permission)) t.who = 'admin'
      const gate = await requireAdmin()
      t.who = who
      return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
    }`), shortCircuit: true }
    // What an import means for members is worked out against a database in tests/db/features/import-corrections-application.mjs.
    if (specifier === '@/lib/badges') return { url: 'data:text/javascript,export const readBadgeInputEpoch = async () => "7"', shortCircuit: true }
    if (specifier === '@/lib/data-transfer/effects.server') return { url: 'data:text/javascript,export const workOutImport = async () => globalThis.transferTest.effect ?? null', shortCircuit: true }
    if (specifier === '@/lib/spotify') return { url: 'data:text/javascript,' + encodeURIComponent('export const isSpotifyConfigured = false; export const getArtist = async () => { throw new Error() }'), shortCircuit: true }
    return next(specifier, context)
  },
})
const { NextRequest } = await import('next/server.js')
const load = (name) => import(`../../app/api/data-transfer/admin/${name}/route.ts`)
const send = async (name, body) => { const { POST } = await load(name); const response = await POST(new NextRequest('http://localhost/api', { method: 'POST', body: JSON.stringify(body) })); return { status: response.status, body: await response.json() } }
const request = (kind, changes) => ({ operation: id(9), kind, format: 'csv', file_name: 'a.csv', rows: 3, changes })
const run = async (kind, changes) => { globalThis.transferTest.calls = []; const answer = await send('run', request(kind, changes)); return { ...answer, sent: globalThis.transferTest.calls[0]?.[1].p_changes } }

test('Values are read again and become columns; the picture comes only with a Spotify profile', async () => {
  const link = `https://open.spotify.com/artist/${'A'.repeat(22)}`
  const { status, sent } = await run('artists', [{ id: id(2), values: { spotify: { from: null, to: link }, soundcloud: { from: 'https://soundcloud.com/old', to: 'soundcloud.com/New' }, note: { from: 'x', to: null } }, picture: 'https://i.scdn.co/image/a' }])
  assert.equal(status, 200)
  assert.deepEqual(sent, [{ id: id(2), expected: { spotify_id: null, soundcloud_url: 'https://soundcloud.com/old', disambiguation: 'x' }, set: { spotify_id: 'A'.repeat(22), soundcloud_url: 'https://soundcloud.com/new', disambiguation: null, image_url: 'https://i.scdn.co/image/a' } }])
  const venue = await run('venues', [{ id: null, values: { name: { from: null, to: 'Hall' }, city: { from: null, to: 'Boston' }, other_names: { from: null, to: ['The Hall'] } } }])
  assert.deepEqual(venue.sent, [{ id: null, expected: {}, set: { name: 'Hall', city: 'Boston', aliases: ['The Hall'] } }])
})

test('Read-only and unknown fields, bad values, an emptied name, new shows and repeated records are refused before the database', async () => {
  for (const [kind, changes] of [
    ['shows', [{ id: id(2), values: { title: { from: 'a', to: ' ' } } }]], ['artists', [{ id: id(2), values: {}, start: { from: { start: '2027-06-13T03:00:00Z', written: '20:00' }, to: { date: '2027-06-13', time: '20:00' } } }]], ['shows', [{ id: id(2), values: { date: { from: '2027-01-01', to: '2027-01-02' } } }]],
    ['artists', [{ id: id(2), values: { followers: { from: '1', to: '2' } } }]], ['artists', [{ id: id(2), values: { is_active: { from: null, to: 'yes' } } }]],
    ['artists', [{ id: id(2), values: { soundcloud: { from: null, to: 'https://evil.example/x' } } }]], ['artists', [{ id: id(2), values: { name: { from: 'a', to: null } } }]],
    ['artists', [{ id: id(2), values: { spotify: { from: null, to: `https://open.spotify.com/artist/${'A'.repeat(22)}` } }, picture: 'https://evil.example/a.png' }]],
    ['shows', [{ id: null, values: { notes: { from: null, to: 'x' } } }]], ['shows', [{ id: id(2), values: { group: { from: null, to: 'A name' } } }]],
    ['artists', [{ id: id(2), values: { note: { from: null, to: 'a' } } }, { id: id(2), values: { note: { from: null, to: 'b' } } }]], ['artists', [{ id: id(2), values: {} }]], ['artists', []],
  ]) {
    const { status, sent } = await run(kind, changes)
    assert.deepEqual([status, sent], [400, undefined], JSON.stringify(changes))
  }
})

const show = () => ({ id: id(3), title: 'Night', date_time: '2027-06-13T01:00:00+00:00', time_local: '20:00', venue_id: id(21), venue: 'Hall', city: 'Chicago', series_id: null, name: 'Hall', names: [], time_zone: 'America/Chicago', lineup_revision: 4, show_artists: [{}, { spotify_url: 'https://open.spotify.com/artist/x', image_url: 'https://i.scdn.co/image/b' }], place: { time_zone: 'America/Chicago' },
  lineup: [{ id: id(12), slot: 1, billed_name: 'Second', billing: 'Support', artist_id: null, set_tag: null, b2b_group: 2 }, { id: id(11), slot: 0, billed_name: 'First', billing: 'Headliner', artist_id: id(21), set_tag: 'Live', b2b_group: 2 }],
  items: [{ id: id(31), kind: 'set', entry_id: id(11), starts_at: '2027-06-13T03:00:00+00:00', ends_at: null }] })
test('Lineup steps keep every other artist as stored, and set times are read on the venue’s clock, over midnight and with their stage', async () => {
  globalThis.transferTest.shows = [show()]
  const steps = [{ do: 'billing', entry_id: id(12), billing: 'local' }, { do: 'set', entry_id: id(11), item_id: id(31), was: { starts: '2027-06-12T22:00', ends: null }, set: { starts: '2027-06-13T00:15', ends: '2027-06-13T01:00', stage: 'Tent' } },
    { do: 'add', artist: 'Third', artist_id: null, billing: 'support', set_label: null, set: { starts: '2027-06-12T20:00', ends: null, stage: null } }]
  const { status, sent } = await run('shows', [{ id: id(3), values: {}, lineup: { revision: 4, steps } }])
  assert.equal(status, 200)
  const [change] = sent
  assert.deepEqual(change.lineup.map((entry) => [entry.entry_id, entry.name, entry.position, entry.set_tag, entry.b2b_group]), [[id(11), 'First', 'Headliner', 'Live', 2], [id(12), 'Second', 'Local', null, 2], [undefined, 'Third', 'Support', null, null]])
  assert.equal(change.lineup[1].image_url, 'https://i.scdn.co/image/b')
  assert.deepEqual(change.set_times, [
    { slot: 0, entry_id: id(11), item_id: id(31), was: { starts_at: '2027-06-13T03:00:00+00:00', ends_at: null }, starts_at: '2027-06-13T05:15:00.000Z', ends_at: '2027-06-13T06:00:00.000Z', stage: 'Tent' },
    { slot: 2, entry_id: null, item_id: null, was: null, starts_at: '2027-06-13T01:00:00.000Z', ends_at: null, stage: null }])
  const only = await run('shows', [{ id: id(3), values: {}, lineup: { revision: 4, steps: [steps[1]] } }])
  assert.equal(only.sent[0].lineup, undefined, 'a set time alone does not rewrite the lineup')
  for (const lineup of [{ revision: 3, steps }, { revision: 4, steps: [{ ...steps[1], was: { starts: '2027-06-12T21:00', ends: null } }] }, { revision: 4, steps: [{ do: 'billing', entry_id: id(99), billing: 'local' }] }]) {
    assert.equal((await run('shows', [{ id: id(3), values: {}, lineup }])).status, 409)
  }
})

test('A start is read on the clock of the venue; what the review did not see, or saw otherwise, is refused with the row and the name', async () => {
  globalThis.transferTest.shows = [show()]
  const from = { start: '2027-06-13T01:00:00.000Z', written: '20:00' }
  const start = await run('shows', [{ id: id(3), row: 4, name: 'Night', values: {}, start: { from, to: { date: '2027-06-13', time: '9:05' } } }])
  assert.deepEqual([start.status, start.sent[0].set, start.sent[0].expected], [200, { date_time: '2027-06-13T14:05:00.000Z', time_local: '09:05' }, { date_time: '2027-06-13T01:00:00+00:00', time_local: '20:00' }])
  const stale = await run('shows', [{ id: id(3), row: 4, name: 'Night', values: {}, start: { from: { ...from, written: '21:00' }, to: { date: '2027-06-13', time: '20:00' } } }])
  assert.deepEqual([stale.status, stale.body.error], [409, 'Row 4, Night: It changed since the review. Check the file again. Nothing was saved.'])
  const venue = await run('venues', [{ id: id(21), row: 7, name: 'Hall', values: { coordinates: { from: null, to: '142, 10' } } }])
  assert.deepEqual([venue.status, venue.body.error.startsWith('Row 7, Hall: Coordinates: ')], [400, true])
})

test('What changes for members is shown first, and only a request with its print saves it', async () => {
  const print = 'a'.repeat(64)
  globalThis.transferTest.effect = { effect: { shows: 1, print }, holds: [{ badge_key: 'x' }] }
  const change = [{ id: id(2), values: { type: { from: 'tour', to: 'festival' } } }]
  const first = await run('groups', change)
  assert.deepEqual([first.status, first.body.effect.print, globalThis.transferTest.calls.length], [200, print, 0])
  const other = await send('run', { ...request('groups', change), print: 'b'.repeat(64) })
  assert.deepEqual([other.status, other.body.effect.print, globalThis.transferTest.calls.length], [409, print, 0])
  const saved = await send('run', { ...request('groups', change), print })
  const [, args] = globalThis.transferTest.calls[0]
  assert.deepEqual([saved.status, args.p_badge_epoch, args.p_holds], [200, '7', [{ badge_key: 'x' }]])
  delete globalThis.transferTest.effect
})

test('The time zone of a venue goes to the database, which refuses it when shows would move; a new venue brings its own', async () => {
  const filled = await run('venues', [{ id: id(21), values: { time_zone: { from: null, to: 'America/New_York' } } }])
  assert.deepEqual([filled.status, filled.sent[0].set, filled.sent[0].expected], [200, { time_zone: 'America/New_York' }, { time_zone: null }])
  const created = await run('venues', [{ id: null, values: { name: { from: null, to: 'Hall' }, city: { from: null, to: 'Chicago' }, time_zone: { from: null, to: 'America/Chicago' } } }])
  assert.deepEqual([created.status, created.sent[0].set.time_zone], [200, 'America/Chicago'])
})

test('A refusal of the database is shown in its own words, and nobody but an administrator gets an answer', async () => {
  const saved = globalThis.transferTest.answer
  globalThis.transferTest.answer = { data: null, error: { code: 'PT409', message: 'Low Tide changed since the review.' } }
  assert.deepEqual(await run('artists', [{ id: id(2), values: { note: { from: null, to: 'a' } } }]).then(({ status, body }) => [status, body.error]), [409, 'Low Tide changed since the review.'])
  globalThis.transferTest.answer = saved
  globalThis.transferTest.admin = false
  for (const [name, body] of [['run', request('artists', [])], ['slugs', {}], ['links', {}], ['exports', {}]]) assert.equal((await send(name, body)).status, 403, name)
  for (const name of ['records?kind=artists', 'history']) {
    const { GET } = await load(name.split('?')[0])
    assert.equal((await GET(new NextRequest(`http://localhost/api/${name}`))).status, 403, name)
  }
  globalThis.transferTest.admin = true
})
