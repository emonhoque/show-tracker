// The artist identity guard in the application (B-91, G-50, MIG-053): the matching rule (tiers), the decision logic, the four
// routes that create or change an identity, and the administrator review routes. Nothing here reaches Spotify or Supabase:
// both are stubbed. The database side (member writes refused, the decision record, the link and review functions) is in the
// canonical database suite (tests/db/features/artist-identity-guard-database.mjs).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const ME = '0d000000-0000-4000-8000-000000000001'
const ADMIN = '0d000000-0000-4000-8000-0000000000ad'
const MANUAL = '0d000000-0000-4000-8000-000000000a01'
const MANUAL2 = '0d000000-0000-4000-8000-000000000a02'
const SP = 'AAAAAAAAAAAAAAAAAAAAA1'
const SPOTIFY_IMG = 'https://i.scdn.co/image/ab6761610000e5eb11111111'

globalThis.w2 = null
const state = () => globalThis.w2
const resetState = (who = 'member', artists = []) => {
  globalThis.w2 = {
    who, // 'member' | 'admin' | 'anonymous'
    artists, // the identities table
    lineup: [],
    inserted: [], // rows inserted straight into artists by the secret-key client
    updates: [], // [table, patch]
    userCalls: [], // rpc calls on the person's own session
    catalogCalls: [], // rpc calls on the secret-key client
    memberInserts: [], // rows inserted into artists on the member's own session
    spotifyName: 'Spotify Name',
    rpcResult: {},
  }
}

// A small recording stand-in for the PostgREST builder: it answers by table and operation.
const client = (which) => ({
  from(table) {
    const t = state()
    const ops = []
    const rows = () => {
      if (table === 'artists') {
        const eq = ops.filter(([n]) => n === 'eq')
        const isNull = ops.some(([n, a]) => n === 'is' && a[0] === 'spotify_id' && a[1] === null)
        const found = t.artists.filter((a) => (!isNull || a.spotify_id == null) && eq.every(([, [c, v]]) => a[c] === v))
        // `linkedSince`: someone linked this artist after the candidate list was built (it is unlinked in the scan only).
        return isNull ? found : found.map((a) => (t.linkedSince?.[a.id] ? { ...a, spotify_id: t.linkedSince[a.id] } : a))
      }
      if (table === 'show_lineup') return t.lineup
      if (table === 'app_admins') return t.who === 'admin' ? [{ user_id: ADMIN }] : []
      if (table === 'profiles') return [{ display_name: 'Test Person' }]
      if (table === 'discord_artist_follows') return []
      return []
    }
    const builder = new Proxy({}, {
      get(_target, name) {
        if (name === 'then') {
          return (resolve, reject) => {
            const insert = ops.find(([n]) => n === 'insert')
            const update = ops.find(([n]) => n === 'update')
            if (insert && table === 'artists') {
              if (which === 'member') t.memberInserts.push(insert[1][0])
              else t.inserted.push(insert[1][0])
              return Promise.resolve({ data: { id: 'new-id', ...insert[1][0] }, error: null }).then(resolve, reject)
            }
            if (update) {
              t.updates.push([table, update[1][0]])
              return Promise.resolve({ data: { id: MANUAL, ...update[1][0] }, error: null }).then(resolve, reject)
            }
            if (insert) return Promise.resolve({ data: null, error: null }).then(resolve, reject)
            const head = ops.find(([n, a]) => n === 'select' && a[1]?.head)
            const data = rows()
            return Promise.resolve(head ? { data: null, count: data.length, error: null } : { data: (([from, to]) => data.slice(from ?? 0, to === undefined ? undefined : to + 1))(ops.find(([n]) => n === 'range')?.[1] ?? []), error: null }).then(resolve, reject)
          }
        }
        if (name === 'maybeSingle' || name === 'single') {
          return () => {
            const insert = ops.find(([n]) => n === 'insert')
            const update = ops.find(([n]) => n === 'update')
            if (insert && table === 'artists') {
              if (which === 'member') t.memberInserts.push(insert[1][0])
              else t.inserted.push(insert[1][0])
              return Promise.resolve({ data: { id: 'new-id', ...insert[1][0] }, error: null })
            }
            if (update) { t.updates.push([table, update[1][0]]); return Promise.resolve({ data: { id: MANUAL, ...update[1][0] }, error: null }) }
            const data = rows()[0] ?? null
            // The read-back of a created or linked artist by id returns the stored row.
            return Promise.resolve({ data: data ?? (name === 'single' ? { id: 'created-id', artist_name: 'Created' } : null), error: null })
          }
        }
        return (...args) => { ops.push([name, args]); return builder }
      },
    })
    return builder
  },
  rpc(name, args) {
    const t = state()
    ;(which === 'member' ? t.userCalls : t.catalogCalls).push([name, args])
    if (name === 'create_artist_with_decision') return Promise.resolve({ data: { artist_id: 'created-id', decision_id: 'decision-1' }, error: null })
    if (name === 'link_artist_spotify') return Promise.resolve({ data: t.rpcResult.link ?? { status: 'linked' }, error: null })
    if (name === 'list_artist_identity_decisions') return Promise.resolve({ data: [{ id: 'd1', status: 'open' }], error: null })
    if (name === 'review_artist_identity_decision') return Promise.resolve({ data: t.rpcResult.review ?? { status: 'dismissed' }, error: null })
    return Promise.resolve({ data: null, error: null })
  },
})
globalThis.w2UserClient = () => client('member')
globalThis.w2Catalog = () => client('catalog')

const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.w2
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who !== 'admin') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.w2, held = t.permissions ?? [], who = t.who
    if (held.includes(permission)) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.w2
    return { user: t.who === 'anonymous' ? null : { id: t.who === 'admin' ? '${ADMIN}' : '${ME}' }, supabase: globalThis.w2UserClient() }
  }`,
  '@/lib/supabase/admin': `export function createSupabaseAdminClient() { return globalThis.w2Catalog() }`,
  '@/lib/spotify': `export const isSpotifyConfigured = true
    export async function getArtist(id) { if (globalThis.w2.spotifyStatus) throw Object.assign(new Error('Spotify'), { status: globalThis.w2.spotifyStatus }); return { id, name: globalThis.w2.spotifyName, external_urls: { spotify: 'https://open.spotify.com/artist/' + id }, images: [{ url: '${SPOTIFY_IMG}' }], genres: [] } }
    export function mapSpotifyArtistToArtist(a, createdBy) { return { artist_name: a.name, spotify_id: a.id, spotify_url: a.external_urls.spotify, image_url: a.images?.[0]?.url || null, genres: [], popularity: null, followers_count: null, created_by: createdBy || null, is_active: true } }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const match = await import('../../lib/artist-identity-match.ts')
const guard = await import('../../lib/artist-identity-guard.ts')
const lookalikes = await import('../../lib/unlinked-lookalikes.ts')
const artistsRoute = await import('../../app/api/artists/route.ts')
const identitiesRoute = await import('../../app/api/artists/identities/route.ts')
const artistRoute = await import('../../app/api/artists/[id]/route.ts')
const decisionsRoute = await import('../../app/api/artists/identity-decisions/route.ts')
const reviewRoute = await import('../../app/api/artists/identity-decisions/[id]/route.ts')

const post = (url, body) => new NextRequest(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const manual = (id, name, extra = {}) => ({ id, slug: null, artist_name: name, disambiguation: null, spotify_id: null, image_url: null, ...extra })

// ---- The matching rule -----------------------------------------------------------------------------------------------------

test('G-50 fixtures: "Chozen" matches only the same name, not "Cho$en" or "The Chosen"', () => {
  const existing = [manual('a', 'Cho$en'), manual('b', 'The Chosen'), manual('c', 'Chozen'), manual('d', 'CHÖZEN'), manual('e', 'The Chozen')]
  const found = match.classifyCandidates(existing, 'Chozen')
  assert.deepEqual(found.map((c) => [c.id, c.tier]), [['c', 'same_name'], ['d', 'same_name'], ['e', 'same_name']])
})

test('the strict key: case, accents, whitespace, "&" and "and", a leading "the", punctuation and symbols', () => {
  assert.equal(match.identityKey('  The   Strokes '), 'strokes')
  assert.equal(match.identityKey('AC/DC'), 'acdc')
  assert.equal(match.identityKey('Guns & Roses'), match.identityKey('guns and roses'))
  assert.equal(match.identityKey('Beyoncé'), match.identityKey('BEYONCE'))
  assert.equal(match.identityKey('ＡＢＣ'), 'abc', 'compatibility forms fold (NFKC)')
  assert.equal(match.identityKey('!!!'), '!!!', 'a name of only symbols compares exactly instead of matching every such name')
  assert.notEqual(match.identityKey('!!!'), match.identityKey('???'))
  assert.equal(match.identityKey(null), '')
})

test('tiers: close names need 8+ characters, one edit, and no containment; containment is never a candidate', () => {
  assert.equal(match.identityTier('Fleetwood Mac', 'Fleetwood Mack'), null, 'containment is not a candidate')
  assert.equal(match.identityTier('Radiohead', 'Radioheed'), 'close_name')
  assert.equal(match.identityTier('Chozen', 'Chosen'), null, 'short names need to be equal')
  assert.equal(match.identityTier('Metallica', 'Metallicas'), null)
  assert.equal(match.identityTier('Portishead', 'Portishead'), 'same_name')
  assert.equal(match.identityTier('Radiohead', 'Radiohaad'), 'close_name')
  assert.equal(match.identityTier('Radiohead', 'Radiohaaa'), null, 'two edits')
  assert.equal(match.identityTier('', 'Anything'), null)
})

test('candidates list same-name first and only same-name candidates block', () => {
  const found = match.classifyCandidates([manual('x', 'Radioheed'), manual('y', 'Radiohead')], 'Radiohead')
  assert.deepEqual(found.map((c) => c.tier), ['same_name', 'close_name'])
  assert.deepEqual(match.blockingCandidates(found).map((c) => c.id), ['y'])
})

test('the hint (G-50) uses the same rule: a same-name artist is hinted, a lookalike is not', () => {
  const hints = lookalikes.lookalikesFor([manual('a', 'Cho$en'), manual('b', 'The Chosen'), manual('c', 'The Chozen')], 'Chozen')
  assert.deepEqual(hints.map((h) => [h.id, h.tier]), [['c', 'same_name']])
  assert.deepEqual(lookalikes.lookalikesFor([manual('a', 'Chozen')], '  '), [])
})

// ---- The decision logic ------------------------------------------------------------------------------------------------------

const cand = (id, tier = 'same_name') => ({ id, artist_name: 'X', disambiguation: null, slug: null, tier, lineup_count: 1 })

test('evaluateDecision: no blocking candidate proceeds; a close name alone never blocks', () => {
  assert.equal(guard.evaluateDecision([], undefined, 'member').kind, 'proceed')
  assert.equal(guard.evaluateDecision([cand('a', 'close_name')], undefined, 'member').kind, 'proceed')
})

test('evaluateDecision: a same-name candidate needs a choice, and an acknowledged separate is accepted', () => {
  assert.equal(guard.evaluateDecision([cand('a')], undefined, 'member').kind, 'choice_required')
  assert.equal(guard.evaluateDecision([cand('a')], { decision: 'separate', acknowledged: ['a'] }, 'member').kind, 'separate')
  assert.equal(guard.evaluateDecision([cand('a'), cand('b', 'close_name')], { decision: 'separate', acknowledged: ['a'] }, 'member').kind, 'separate', 'a close name need not be acknowledged')
})

test('evaluateDecision: a candidate that appeared since the person looked asks again', () => {
  assert.equal(guard.evaluateDecision([cand('a'), cand('late')], { decision: 'separate', acknowledged: ['a'] }, 'member').kind, 'choice_required')
  assert.equal(guard.evaluateDecision([cand('a')], { decision: 'separate', acknowledged: [] }, 'administrator').kind, 'choice_required')
})

test('evaluateDecision: only an administrator may link, to a candidate the server found', () => {
  assert.equal(guard.evaluateDecision([cand('a')], { decision: 'link', acknowledged: ['a'], link_artist_id: 'a' }, 'member').kind, 'forbidden')
  assert.equal(guard.evaluateDecision([], { decision: 'link', acknowledged: [], link_artist_id: 'a' }, 'member').kind, 'forbidden', 'even with nothing to link to')
  const linked = guard.evaluateDecision([cand('a')], { decision: 'link', acknowledged: ['a'], link_artist_id: 'a' }, 'administrator')
  assert.equal(linked.kind, 'link')
  assert.equal(linked.target.id, 'a')
  assert.equal(guard.evaluateDecision([cand('a')], { decision: 'link', acknowledged: ['a'], link_artist_id: 'not-found' }, 'administrator').kind, 'choice_required')
})

test('the decision body is strict: unknown keys, malformed ids and an unknown kind are refused', () => {
  const ok = guard.identityDecisionSchema
  assert.equal(ok.safeParse({ decision: 'separate', acknowledged: [MANUAL] }).success, true)
  assert.equal(ok.safeParse({ decision: 'merge', acknowledged: [] }).success, false)
  assert.equal(ok.safeParse({ decision: 'separate', acknowledged: ['x'] }).success, false)
  assert.equal(ok.safeParse({ decision: 'separate', acknowledged: [], extra: 1 }).success, false)
})

// ---- POST /api/artists (tracking a Spotify artist) -----------------------------------------------------------------------------

test('no same-name artist: a tracked identity is created by the secret-key client and nothing is asked', async () => {
  resetState('member')
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))
  assert.equal(response.status, 200)
  assert.equal(state().inserted.length, 1)
  assert.equal(state().inserted[0].spotify_id, SP)
  assert.equal(state().memberInserts.length, 0, 'the member session never writes the Spotify id')
  assert.equal(state().userCalls.length + state().catalogCalls.length, 0)
})

test('a same-name artist without a Spotify profile: the server creates nothing and answers 409 choice_required', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name', { disambiguation: 'Boston' })])
  // Two sets at one show, and one at another: two shows.
  state().lineup = [{ artist_id: MANUAL, show_id: 's1' }, { artist_id: MANUAL, show_id: 's1' }, { artist_id: MANUAL, show_id: 's2' }]
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))
  assert.equal(response.status, 409)
  const body = await response.json()
  assert.equal(body.code, 'choice_required')
  assert.equal(body.can_link, false, 'a member is not offered Use this artist')
  assert.deepEqual(body.candidates, [{ id: MANUAL, artist_name: 'Spotify Name', disambiguation: 'Boston', slug: null, tier: 'same_name', lineup_count: 2 }])
  assert.equal(state().inserted.length, 0)
  assert.equal(state().catalogCalls.length, 0)
})

test('an administrator is told they can link', async () => {
  resetState('admin', [manual(MANUAL, 'Spotify Name')])
  const body = await (await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))).json()
  assert.equal(body.can_link, true)
})

test('a member\'s "different artist" choice is recorded with who, their role and the candidates they saw, in one function call', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name')])
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'separate', acknowledged: [MANUAL] } }))
  assert.equal(response.status, 200)
  const [name, args] = state().catalogCalls[0]
  assert.equal(name, 'create_artist_with_decision')
  assert.equal(args.p_actor, ME)
  assert.equal(args.p_role, 'member')
  assert.equal(args.p_artist.spotify_id, SP)
  assert.deepEqual(args.p_candidates.map((c) => [c.id, c.tier]), [[MANUAL, 'same_name']])
  assert.equal(state().inserted.length, 0, 'the identity comes from the one transactional function, not a bare insert')
})

test('the actor and role come from the session, never from the body', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name')])
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'separate', acknowledged: [MANUAL], role: 'administrator', actor: ADMIN } }))
  assert.equal(response.status, 400, 'unknown decision keys are refused')
  assert.equal(state().catalogCalls.length, 0)
})

test('a choice that misses a candidate (one appeared since) asks again and creates nothing', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name'), manual(MANUAL2, 'spotify name')])
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'separate', acknowledged: [MANUAL] } }))
  assert.equal(response.status, 409)
  assert.equal(state().catalogCalls.length, 0)
})

test('a member cannot link: 403 and nothing is written', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name')])
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } }))
  assert.equal(response.status, 403)
  assert.equal(state().catalogCalls.length + state().userCalls.length, 0)
  assert.equal(state().inserted.length, 0)
})

test('an administrator links the profile to the existing artist on their own session, then it is tracked; no new identity is created', async () => {
  resetState('admin', [manual(MANUAL, 'Spotify Name')])
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } }))
  assert.equal(response.status, 200)
  const [name, args] = state().userCalls[0]
  assert.equal(name, 'link_artist_spotify')
  assert.equal(args.p_artist_id, MANUAL)
  assert.equal(args.p_spotify_id, SP)
  assert.equal(args.p_expected_spotify_id, null)
  assert.equal(args.p_image_url, SPOTIFY_IMG, 'an empty image takes Spotify\'s')
  assert.deepEqual(args.p_candidates.map((c) => c.id), [MANUAL])
  assert.equal(state().inserted.length, 0)
  assert.ok(state().updates.some(([table, patch]) => table === 'artists' && patch.is_active === true), 'the linked artist is tracked')
})

test('exact Spotify id reuse is unchanged: the existing identity is tracked and nothing is asked', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name'), { ...manual(MANUAL2, 'Held', { spotify_id: SP }), is_active: true }])
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).id, MANUAL2)
  assert.equal(state().inserted.length + state().catalogCalls.length, 0)
})

test('an artist that already has a different Spotify profile is not a candidate (two acts that Spotify tells apart)', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name', { spotify_id: 'BBBBBBBBBBBBBBBBBBBBB2' })])
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))
  assert.equal(response.status, 200)
  assert.equal(state().inserted.length, 1)
})

test('a malformed decision is a bad request, not ignored; an unauthenticated request is 401', async () => {
  resetState('member')
  assert.equal((await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'bogus' } }))).status, 400)
  resetState('anonymous')
  assert.equal((await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))).status, 401)
})

// ---- POST /api/artists/identities (the show editor) ----------------------------------------------------------------------------

test('without a Spotify id the member session creates the identity as before and the guard is not involved', async () => {
  resetState('member', [manual(MANUAL, 'Local Act')])
  const response = await identitiesRoute.POST(post('/api/artists/identities', { artist_name: 'Local Act', disambiguation: 'Boston' }))
  assert.equal(response.status, 201)
  assert.equal(state().memberInserts.length, 1)
  assert.equal(state().memberInserts[0].spotify_id, null)
  assert.equal(state().inserted.length + state().catalogCalls.length, 0)
})

test('with a Spotify id and a same-name artist the editor is asked first; a member\'s choice is recorded and the identity stays untracked', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name')])
  const body = { artist_name: 'Spotify Name', spotify_id: SP }
  const asked = await identitiesRoute.POST(post('/api/artists/identities', body))
  assert.equal(asked.status, 409)
  assert.equal((await asked.json()).code, 'choice_required')
  assert.equal(state().memberInserts.length + state().inserted.length, 0)
  const chosen = await identitiesRoute.POST(post('/api/artists/identities', { ...body, decision: { decision: 'separate', acknowledged: [MANUAL] } }))
  assert.equal(chosen.status, 201)
  const [name, args] = state().catalogCalls[0]
  assert.equal(name, 'create_artist_with_decision')
  assert.equal(args.p_artist.is_active, false)
  assert.equal(state().memberInserts.length, 0, 'the member session never inserts a Spotify id')
})

test('with a Spotify id and no same-name artist the identity is created by the secret-key client (the database refuses a member)', async () => {
  resetState('member')
  const response = await identitiesRoute.POST(post('/api/artists/identities', { artist_name: 'Brand New', spotify_id: SP }))
  assert.equal(response.status, 201)
  assert.equal(state().inserted.length, 1)
  assert.equal(state().inserted[0].is_active, false)
  assert.equal(state().memberInserts.length, 0)
})

test('"no such artist" is said only when Spotify says so; busy or down says that (DR-504)', async () => {
  for (const [spotifyStatus, status, words] of [[404, 400, /no artist with that ID/], [429, 429, /busy/], [503, 502, /could not be reached/], [401, 502, /could not be reached/]]) {
    resetState('member')
    state().spotifyStatus = spotifyStatus
    const response = await identitiesRoute.POST(post('/api/artists/identities', { artist_name: 'Brand New', spotify_id: SP }))
    assert.equal(response.status, status)
    assert.match((await response.json()).error, words)
    assert.equal(state().inserted.length, 0)
  }
})

test('tracking an artist tells an unknown ID from a Spotify that is busy or down', async () => {
  for (const [spotifyStatus, status, words] of [[404, 400, /no artist with that ID/], [429, 429, /busy/], [503, 502, /could not be reached/], [401, 502, /could not be reached/]]) {
    resetState('member')
    state().spotifyStatus = spotifyStatus
    const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))
    assert.equal(response.status, status)
    assert.match((await response.json()).error, words)
    assert.equal(state().inserted.length, 0)
  }
})

test('an administrator linking from the editor returns the existing artist and creates nothing', async () => {
  resetState('admin', [manual(MANUAL, 'Spotify Name')])
  const response = await identitiesRoute.POST(post('/api/artists/identities', { artist_name: 'Spotify Name', spotify_id: SP, decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } }))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.linked, true)
  assert.equal(state().inserted.length, 0)
})

test('a member cannot link from the editor either (403)', async () => {
  resetState('member', [manual(MANUAL, 'Spotify Name')])
  const response = await identitiesRoute.POST(post('/api/artists/identities', { artist_name: 'Spotify Name', spotify_id: SP, decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } }))
  assert.equal(response.status, 403)
})

// ---- PATCH /api/artists/[id] ------------------------------------------------------------------------------------------------------

const patch = (body) => artistRoute.PATCH(new NextRequest('http://localhost/api/artists/x', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: MANUAL }) })

test('PATCH refuses a request that names the Spotify fields, for everyone, and writes nothing', async () => {
  for (const who of ['member', 'admin']) {
    for (const body of [{ spotify_id: SP }, { spotify_id: null }, { spotify_url: 'https://open.spotify.com/artist/' + SP }, { artist_name: 'New Name', spotify_id: SP }]) {
      resetState(who)
      const response = await patch(body)
      assert.equal(response.status, 400, `${who} ${JSON.stringify(body)}`)
      assert.equal(state().updates.length, 0)
    }
  }
})

test('PATCH still edits the name and the note', async () => {
  resetState('member')
  const response = await patch({ artist_name: 'Renamed', disambiguation: 'Cambridge' })
  assert.equal(response.status, 200)
  assert.deepEqual(state().updates, [['artists', { artist_name: 'Renamed', disambiguation: 'Cambridge' }]])
})

// ---- The administrator review routes ----------------------------------------------------------------------------------------------

test('the review list is administrator-only and runs the database function on the administrator\'s session', async () => {
  resetState('member')
  assert.equal((await decisionsRoute.GET(new NextRequest('http://localhost/api/artists/identity-decisions'))).status, 403)
  resetState('anonymous')
  assert.equal((await decisionsRoute.GET(new NextRequest('http://localhost/api/artists/identity-decisions'))).status, 401)
  resetState('admin')
  const response = await decisionsRoute.GET(new NextRequest('http://localhost/api/artists/identity-decisions?status=open'))
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).decisions, [{ id: 'd1', status: 'open' }])
  assert.deepEqual(state().userCalls[0], ['list_artist_identity_decisions', { p_status: 'open', p_limit: 100 }])
  assert.equal((await decisionsRoute.GET(new NextRequest('http://localhost/api/artists/identity-decisions?status=bogus'))).status, 400)
})

const review = (body, id = '0d000000-0000-4000-8000-0000000000d1') => reviewRoute.POST(post(`/api/artists/identity-decisions/${id}`, body), { params: Promise.resolve({ id }) })

test('reviewing is administrator-only, accepts keep_separate and dismiss, and reports a stale or missing decision', async () => {
  resetState('member')
  assert.equal((await review({ action: 'dismiss' })).status, 403)
  assert.equal(state().userCalls.length, 0)
  resetState('admin')
  assert.equal((await review({ action: 'merge' })).status, 400)
  assert.equal((await review({ action: 'dismiss', extra: 1 })).status, 400)
  assert.equal((await review({ action: 'dismiss' }, 'not-a-uuid')).status, 400)
  assert.equal((await review({ action: 'keep_separate', note: 'x'.repeat(501) })).status, 400)
  assert.equal((await review({ action: 'keep_separate', note: 'fine' })).status, 200)
  assert.deepEqual(state().userCalls.at(-1), ['review_artist_identity_decision', { p_id: '0d000000-0000-4000-8000-0000000000d1', p_action: 'keep_separate', p_note: 'fine' }])
  state().rpcResult.review = { status: 'stale' }
  assert.equal((await review({ action: 'dismiss' })).status, 409)
  state().rpcResult.review = { status: 'not_found' }
  assert.equal((await review({ action: 'dismiss' })).status, 404)
})

// ---- Owner source review (Bundle 1 acceptance, 2026-12-10) -------------------------------------------------------------------
// Item 1 and 2: every application path that can write an artist, and only those. A new writer fails this test and must be
// reviewed against the guard before it is added here.

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = `${dir}/${entry.name}`
  if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === '.next' ? [] : walk(path)
  return /\.(ts|tsx)$/.test(entry.name) ? [path] : []
})
const root = fileURLToPath(new URL('../../', import.meta.url))
const sources = ['app', 'lib', 'components'].flatMap((dir) => walk(`${root}${dir}`)).map((path) => [path.slice(root.length).split(sep).join('/'), readFileSync(path, 'utf8')])

test('the application files that write the artists table are exactly the reviewed set', () => {
  const writers = sources.filter(([, text]) => [...text.matchAll(/from\((['"])artists\1\)/g)].some((m) => /\.(insert|update|upsert|delete)\(/.test(text.slice(m.index, m.index + 400).split(/;\s*\n/)[0] + text.slice(m.index, m.index + 400).split('\n\n')[0])))
    .map(([name]) => name).sort()
  assert.deepEqual(writers, [
    'app/api/artists/[id]/route.ts', // PATCH on the member's session: name and note only; the Spotify fields are refused
    'app/api/artists/[id]/tracking/route.ts', // is_active only
    'app/api/artists/identities/route.ts', // member session, spotify_id null
    'lib/artist-identity-guard.ts', // the guard
    'lib/artist-link-removal.ts', // FT-0324: an administrator removes a link (Spotify id and url, is_active; Apple Music columns) and nothing else
    'lib/artist-spotify.ts', // administrator link and refresh
    'lib/release-refresh.ts', // the refresh claim (FT-0151): last_checked only
    'lib/spotify-identity.server.ts', // FT-0201: creates through the guard; its one direct write removes the untracked artist it just made
  ])
  const refresh = sources.find(([name]) => name === 'lib/release-refresh.ts')[1]
  assert.deepEqual([...refresh.matchAll(/from\('artists'\)\.update\(\{ (\w+)[^}]*\}\)/g)].map((m) => m[1]), ['last_checked', 'last_checked', 'last_checked'])
  const goalArtist = sources.find(([name]) => name === 'lib/spotify-identity.server.ts')[1]
  assert.deepEqual([...goalArtist.matchAll(/\.(?:insert|update|upsert|delete)\(.*/g)].map((m) => m[0]), [".delete().eq('id', result.artist.id).eq('is_active', false)"])
})

test('a Spotify identity is created or linked only through the guard, and the administrator link function is called only there', () => {
  const using = (needle) => sources.filter(([, text]) => text.includes(needle)).map(([name]) => name).sort()
  assert.deepEqual(using("'create_artist_with_decision'"), ['lib/artist-identity-guard.ts'])
  assert.deepEqual(using("'link_artist_spotify'"), ['lib/artist-identity-guard.ts'])
  assert.deepEqual(using('await createSpotifyIdentity'), ['app/api/artists/identities/route.ts', 'app/api/artists/route.ts', 'lib/spotify-identity.server.ts'])
  // The routes that write on the member's own session never put a Spotify value into the write.
  for (const name of ['app/api/artists/identities/route.ts', 'app/api/artists/[id]/route.ts', 'app/api/artists/[id]/tracking/route.ts']) {
    const text = sources.find(([n]) => n === name)[1]
    for (const m of text.matchAll(/\.(insert|update)\(([^)]*)\)/g)) assert.ok(!/spotify_(id|url):\s*(?!null)\S/.test(m[2]), `${name}: ${m[0]}`)
  }
  // Writes by the secret-key client are in the guard alone (creation) or touch no identity column (tracking, last_checked).
  const catalogWrites = sources.flatMap(([name, text]) => [...text.matchAll(/catalog\.from\('artists'\)\.(insert|update)\(([^)]*)\)/g)].map((m) => [name, m[1], m[2]]))
  assert.deepEqual(catalogWrites, [['lib/artist-identity-guard.ts', 'insert', 'row'], ['lib/artist-identity-guard.ts', 'update', '{ is_active: true }']])
})

// Item 4 and 5: stale candidate lists, and no silent pass when the scan could not look at every identity.

test('a candidate linked by someone else after the list was built is never overwritten: the person is asked again', async () => {
  resetState('admin', [manual(MANUAL, 'Spotify Name')])
  state().linkedSince = { [MANUAL]: 'CCCCCCCCCCCCCCCCCCCCC3' }
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } }))
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'choice_required')
  assert.equal(state().userCalls.length, 0, 'the link function is not even called')
  assert.equal(state().inserted.length, 0)
})

test('the link always asks the database to confirm "still unlinked", and a stale answer asks again instead of failing', async () => {
  resetState('admin', [manual(MANUAL, 'Spotify Name')])
  state().rpcResult.link = { status: 'stale' }
  const response = await artistsRoute.POST(post('/api/artists', { spotifyId: SP, decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } }))
  assert.equal(state().userCalls[0][1].p_expected_spotify_id, null)
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'choice_required')
  assert.equal(state().updates.length, 0, 'nothing is tracked after a stale link')
})

test('the same stale handling applies from the show editor', async () => {
  resetState('admin', [manual(MANUAL, 'Spotify Name')])
  state().rpcResult.link = { status: 'stale' }
  const response = await identitiesRoute.POST(post('/api/artists/identities', { artist_name: 'Spotify Name', spotify_id: SP, decision: { decision: 'link', acknowledged: [MANUAL], link_artist_id: MANUAL } }))
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'choice_required')
})

test('a scan that stopped at its page limit cannot certify "no same-name artist": it fails closed and creates nothing', async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => manual(`0d000000-0000-4000-9000-${String(i).padStart(12, '0')}`, `Unrelated Act ${i}`))
  resetState('member', many(5000))
  assert.equal((await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))).status, 500)
  assert.equal(state().inserted.length + state().catalogCalls.length, 0)
  resetState('member', many(4999))
  assert.equal((await artistsRoute.POST(post('/api/artists', { spotifyId: SP }))).status, 200, 'a complete scan still proceeds')
  assert.equal(state().inserted.length, 1)
})
