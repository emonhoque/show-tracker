// Stubs shared by the Apple Music artist tests: administrator access, the Supabase clients and a fake of Apple's public API.
// Tests set the fixture through globalThis.m20. Importing this file registers the module hooks, so import it before the
// application modules under test.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import './load-app-typescript.mjs'

const ADMIN = '0d000000-0000-4000-8000-000000000001'
export const A1 = '0d000000-0000-4000-8000-000000000a01'
export const A2 = '0d000000-0000-4000-8000-000000000a02'
export const A3 = '0d000000-0000-4000-8000-000000000a03'
export const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m20 = {
  who: 'admin', // 'admin' | 'member' | 'anonymous'
  artists: [],
  rpcCalls: [],
  claims: [],
  claimWait: 0,      // seconds the budget asks the caller to wait
  claimError: false, // the budget cannot be read
  rpcError: null,
  rpcResult: null,   // overrides the stubbed function result
  fetches: [],
  apple: null,       // (url) => Response
}
export const t = () => globalThis.m20
const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.m20
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.m20, held = t.permissions ?? [], who = t.who
    if (held.includes(permission)) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m20
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m20Client() }
  }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const URL_OK = /^https:\/\/music\.apple\.com\/[a-z]{2}\/artist\/([A-Za-z0-9%._~-]{1,200}\/)?[0-9]{1,15}$/

/** The parts of the PostgREST builder and the three database functions the routes use. */
globalThis.m20Client = () => ({
  from(table) {
    assert.equal(table, 'artists')
    const state = { filters: [], columns: null }
    const matches = () => t().artists.filter((row) => state.filters.every((f) => f(row)))
    const project = (row) => (state.columns ? Object.fromEntries(state.columns.filter((c) => c in row).map((c) => [c, row[c]])) : { ...row })
    const builder = {
      select(columns) { state.columns = columns.split(',').map((c) => c.trim()); return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      neq(column, value) { state.filters.push((row) => row[column] !== value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      async maybeSingle() { const row = matches()[0]; return { data: row ? project(row) : null, error: null } },
      then(resolve, reject) { return Promise.resolve({ data: matches().map(project), error: null }).then(resolve, reject) },
    }
    return builder
  },
  async rpc(name, args) {
    t().rpcCalls.push([name, args])
    if (name === 'claim_apple_music_request') {
      t().claims.push(args.p_kind)
      if (t().claimError) return { data: null, error: { code: 'XX000' } }
      return { data: args.p_kind === 'penalty' ? 60 : t().claimWait, error: null }
    }
    if (t().rpcError) return { data: null, error: t().rpcError }
    if (t().rpcResult) return { data: t().rpcResult, error: null }
    if (name === 'set_artist_apple_music') return { data: setOne(args.p_artist_id, args.p_apple_music_id, args.p_apple_music_url, args.p_expected_id), error: null }
    if (name === 'link_artists_apple_music') {
      return { data: { results: args.p_items.map((item) => ({ artist_id: item.artist_id, ...setOne(item.artist_id, item.apple_music_id, item.apple_music_url, null) })) }, error: null }
    }
    throw new Error(`unexpected rpc ${name}`)
  },
})

/** A JavaScript mirror of private.apply_artist_apple_music, only to exercise the routes' mapping of its answers. */
function setOne(artistId, id, url, expected) {
  const row = t().artists.find((r) => r.id === artistId)
  if (!row) return { status: 'not_found' }
  if ((row.apple_music_artist_id ?? null) !== (expected ?? null)) return { status: 'stale' }
  if (id === null) { if (row.apple_music_artist_id === null) return { status: 'unchanged' }; row.apple_music_artist_id = null; row.apple_music_url = null; return { status: 'unlinked' } }
  if (!/^[1-9][0-9]{0,14}$/.test(id) || !URL_OK.test(url ?? '') || !url.endsWith(`/${id}`)) return { status: 'invalid' }
  const holder = t().artists.find((r) => r.apple_music_artist_id === id && r.id !== artistId)
  if (holder) return { status: 'conflict', holder: { id: holder.id, artist_name: holder.artist_name } }
  row.apple_music_artist_id = id
  row.apple_music_url = url
  return { status: 'linked' }
}

export const artistRow = (over = {}) => ({
  id: A1, artist_name: 'Phoebe Bridgers', disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null,
  image_url: null, is_active: false, slug: 'phoebe-bridgers', ...over,
})
export const reset = (who = 'admin') => {
  Object.assign(t(), { who, artists: [], rpcCalls: [], claims: [], claimWait: 0, claimError: false, rpcError: null, rpcResult: null, fetches: [], apple: null })
}

// ---- Fake of Apple's public API, shaped like the real answers (inspected 2026-12-09) -----------------------------------------
const artistRecord = (id, name, over = {}) => ({
  wrapperType: 'artist', artistType: 'Artist', artistName: name, artistLinkUrl: `https://music.apple.com/us/artist/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/${id}?uo=4`,
  artistId: id, ...over,
})
export const body = (...results) => `\n\n\n{\n "resultCount":${results.length},\n "results": [\n${results.map((r) => JSON.stringify(r)).join(', \n')}]\n}\n\n\n`
export const ok = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'max-age=86400' } })
export const PHOEBE = artistRecord(697833299, 'Phoebe Bridgers', { amgArtistId: 2910279, primaryGenreName: 'Alternative', primaryGenreId: 20 })
export const BURNER = artistRecord(6800072306, 'Phoebe Bridgers Burner')
globalThis.fetch = async (input, init) => {
  const url = String(input)
  t().fetches.push(url)
  assert.ok(init?.signal, 'every request has a timeout')
  if (t().apple) return t().apple(url)
  return ok(body())
}
