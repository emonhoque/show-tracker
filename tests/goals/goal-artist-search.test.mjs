// FT-0201: an artist goal can name an artist found on Spotify. The artist is found or added only while the goal is saved, never by
// searching, choosing or cancelling; nothing is tracked or followed; a goal that cannot be saved leaves no artist behind. Spotify and
// Supabase are stubbed; synthetic data only.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const ME = '0d000000-0000-4000-8000-000000000001'
const HELD = '0d000000-0000-4000-8000-000000000a01'
const MANUAL = '0d000000-0000-4000-8000-000000000a02'
const MADE = '0d000000-0000-4000-8000-000000000a03'
const GOAL = '0d000000-0000-4000-8000-000000000b01'
const SP = 'AAAAAAAAAAAAAAAAAAAAA1'

const reset = (over = {}) => {
  globalThis.gas = { active: true, configured: true, spotify: { name: 'Fixture Band', images: [{ url: 'https://i.scdn.co/image/abc' }] },
    artists: [], goals: [], goalCount: 0, goalError: null, artistError: null, writes: [], ...over }
  return globalThis.gas
}
const client = (which) => ({
  from(table) {
    const t = globalThis.gas
    const ops = []
    const has = (name) => ops.find(([op]) => op === name)?.[1]
    const answer = (one) => {
      const kind = ['insert', 'update', 'delete'].find((op) => has(op))
      if (kind) t.writes.push({ which, table, kind, value: has(kind)[0], filters: ops.filter(([op]) => op === 'eq').map(([, args]) => args) })
      if (table === 'artists') {
        if (kind === 'insert') {
          if (t.artistError) { const error = t.artistError; t.artists.push(...(t.raced ?? [])); return { data: null, error } }
          return { data: { id: MADE }, error: null }
        }
        if (kind) return { data: null, error: null }
        const wanted = ops.filter(([op]) => op === 'eq').map(([, args]) => args)
        const rows = t.artists.filter((artist) => wanted.every(([column, value]) => artist[column] === value) && (!has('is') || artist.spotify_id === null))
        return { data: one ? rows[0] ?? (has('single') || wanted.some(([, value]) => value === MADE) ? { id: MADE } : null) : rows, error: null, count: rows.length }
      }
      if (table === 'member_goals') {
        if (kind === 'insert') return t.goalError ? { data: null, error: t.goalError } : { data: { id: GOAL }, error: null }
        if (kind) return t.goalError ? { data: null, error: t.goalError } : { data: [{ id: GOAL }], error: null }
        return { data: t.goals, count: t.goalCount, error: null }
      }
      return { data: one ? null : [], error: null, count: 0 }
    }
    const builder = new Proxy({}, { get(_target, name) {
      if (name === 'then') return (resolve, reject) => Promise.resolve(answer(false)).then(resolve, reject)
      if (name === 'single' || name === 'maybeSingle') return () => Promise.resolve(answer(true))
      return (...args) => { ops.push([name, args]); return builder }
    } })
    return builder
  },
  rpc(name, args) { globalThis.gas.writes.push({ which, rpc: name, value: args }); return Promise.resolve({ data: { artist_id: MADE, decision_id: 'd1' }, error: null }) },
})
globalThis.gasClient = client
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': `export async function getAuthenticatedUser() { return { user: { id: '${ME}' }, supabase: globalThis.gasClient('member') } }`,
  '@/lib/active-member.server': `export async function getActiveMember() { return { user: globalThis.gas.active ? { id: '${ME}' } : null, supabase: globalThis.gasClient('member') } }`,
  '@/lib/supabase/admin': `export function createSupabaseAdminClient() { return globalThis.gasClient('catalog') }`,
  '@/lib/spotify': `export const isSpotifyConfigured = true
    export async function getArtist(id) { const t = globalThis.gas; if (t.spotifyStatus) throw Object.assign(new Error('x'), { status: t.spotifyStatus }); return { id, ...t.spotify } }`,
}
registerHooks({ resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
  return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
} })
const { POST } = await import('../../app/api/goals/route.ts')
const { PATCH } = await import('../../app/api/goals/[id]/route.ts')
const { finderResults, rankByName } = await import('../../lib/artist-finder.ts')

const body = (over = {}) => ({ kind: 'artist', target: 1, spotify_artist_id: SP, period_kind: 'lifetime', period_start: null, period_end: null, ...over })
const request = (method, value) => new NextRequest('http://localhost/api/goals', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) })
const add = (over) => POST(request('POST', body(over)))
const to = (table) => globalThis.gas.writes.filter((write) => write.table === table)

test('a new Spotify artist is added with the goal: named by Spotify, never tracked, with no follow', async () => {
  reset()
  assert.equal((await add()).status, 201)
  const [artist] = to('artists')
  assert.equal(artist.which, 'catalog')
  assert.deepEqual([artist.value.artist_name, artist.value.spotify_id, artist.value.is_active], ['Fixture Band', SP, false])
  assert.equal(to('member_goals')[0].value.artist_id, MADE)
  assert.deepEqual([...new Set(globalThis.gas.writes.map((write) => write.table))].sort(), ['artists', 'member_goals'], 'nothing else is written')
})

test('an artist that already has the Spotify profile is used; no second one is made', async () => {
  reset({ artists: [{ id: HELD, spotify_id: SP, artist_name: 'Fixture Band' }] })
  assert.equal((await add()).status, 201)
  assert.equal(to('artists').length, 0)
  assert.equal(to('member_goals')[0].value.artist_id, HELD)
})

test('a same-name artist without a Spotify profile: the member is asked, and nothing is saved until they answer', async () => {
  reset({ artists: [{ id: MANUAL, spotify_id: null, slug: null, artist_name: 'Fixture Band', disambiguation: null }] })
  const asked = await add()
  assert.equal(asked.status, 409)
  assert.equal((await asked.json()).code, 'choice_required')
  assert.equal(globalThis.gas.writes.length, 0)
  assert.equal((await add({ decision: { decision: 'separate', acknowledged: [MANUAL] } })).status, 201)
  assert.equal(to('member_goals')[0].value.artist_id, MADE)
  globalThis.gas.writes.length = 0
  assert.equal((await add({ decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } })).status, 403, 'linking stays an administrator action')
  assert.equal(globalThis.gas.writes.length, 0)
})

test('a goal that is not valid, or one too many, never reaches Spotify or adds an artist', async () => {
  for (const [over, status, state] of [
    [{ target: 0 }, 400], [{ kind: 'shows' }, 400], [{ artist_id: HELD }, 400], [{ spotify_artist_id: 'short' }, 400], [{ spotify_artist_id: null }, 400],
    [{}, 409, { goalCount: 12 }], [{}, 401, { active: false }], [{}, 400, { spotifyStatus: 404 }], [{}, 503, { spotifyStatus: 500 }],
  ]) {
    reset(state)
    assert.equal((await add(over)).status, status, JSON.stringify([over, state]))
    assert.equal(globalThis.gas.writes.length, 0)
  }
})

test('a goal that cannot be saved takes the artist it added with it, and leaves an artist that was there', async () => {
  reset({ goalError: { code: '23505' } })
  assert.equal((await add()).status, 409)
  const removed = to('artists').find((write) => write.kind === 'delete')
  assert.deepEqual(removed.filters, [['id', MADE], ['is_active', false]], 'only the one just made, and only while nobody tracks it')
  reset({ goalError: { code: '23505' }, artists: [{ id: HELD, spotify_id: SP, artist_name: 'Fixture Band' }] })
  assert.equal((await add()).status, 409)
  assert.equal(to('artists').length, 0)
})

test('two people adding the same Spotify artist at once end up with one artist', async () => {
  reset({ artistError: { code: '23505' }, raced: [{ id: HELD, spotify_id: SP, artist_name: 'Fixture Band' }] })
  assert.equal((await add()).status, 201)
  assert.equal(to('member_goals')[0].value.artist_id, HELD)
})

test('editing a goal can name a Spotify artist the same way', async () => {
  const goal = { id: GOAL, kind: 'artist', target: 1, artist_id: HELD, period_kind: 'lifetime', period_start: null, period_end: null, created_at: '2026-01-01T00:00:00Z', celebrated_at: null }
  reset({ goals: [goal] })
  const params = { params: Promise.resolve({ id: GOAL }) }
  assert.equal((await PATCH(request('PATCH', body()), params)).status, 200)
  assert.equal(to('member_goals')[0].value.artist_id, MADE)
  reset({ goals: [goal], goalError: { code: '23505' } })
  assert.equal((await PATCH(request('PATCH', body()), params)).status, 409)
  assert.ok(to('artists').some((write) => write.kind === 'delete'))
})

test('the finder lists our artists first, the same name on top, and a profile we hold is never offered as new', () => {
  const known = (id, artist_name, spotify_id = null) => ({ id, artist_name, disambiguation: null, image_url: null, spotify_id })
  const candidate = (id, name, show_tracker = null) => ({ id, name, genres: [], image_url: null, profile_url: '', show_tracker })
  assert.deepEqual(rankByName([known('1', 'The Áurora'), known('2', 'Aurora Vale'), known('3', 'AURORA')], 'aurora').map((artist) => artist.id), ['3', '2', '1'])
  const { local, fresh } = finderResults([known('1', 'Aurora', 'S1')], [
    candidate('S1', 'AURORA', { id: '1', artist_name: 'Aurora', is_active: true }), candidate('S2', 'Aurora Vale'), candidate('S3', 'Ye', { id: '9', artist_name: 'Kanye West', is_active: false }),
  ], 'aurora')
  assert.deepEqual(local.map((artist) => artist.id), ['1', '9'], 'once each, also when we know the artist by another name')
  assert.deepEqual(fresh.map((artist) => artist.id), ['S2'])
})
