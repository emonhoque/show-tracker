// Stubs shared by the Spotify linking, Bulk Import, Artist Management and Group Management tests: administrator access, the
// Supabase clients, Spotify and Blob storage. Tests set the fixture through globalThis.m18. Importing this file registers the
// module hooks, so import it before the application modules under test.
import { registerHooks } from 'node:module'
import { NextRequest } from 'next/server.js'
import './load-app-typescript.mjs'

const ADMIN = '0c000000-0000-4000-8000-000000000001'
export const A1 = '0c000000-0000-4000-8000-000000000a01'
export const A2 = '0c000000-0000-4000-8000-000000000a02'
export const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'
export const SP2 = 'BBBBBBBBBBBBBBBBBBBBB2'
export const SPOTIFY_IMG = 'https://i.scdn.co/image/ab6761610000e5eb11111111'
export const SPOTIFY_IMG_2 = 'https://i.scdn.co/image/ab6761610000e5eb22222222'
export const BLOB_IMG = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/artists/uploaded.png'

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m18 = {
  who: 'admin', // 'admin' | 'member' | 'anonymous'
  tables: { artists: [] },
  calls: [],
  beforeUpdate: null,
  updateError: null,
  spotify: { configured: true, artist: null, error: null, search: null, searchError: null },
}
export const rows = () => globalThis.m18.tables
const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.m18
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.m18, held = t.permissions ?? [], who = t.who
    if (held.includes(permission)) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m18
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m18Client() }
  }`,
  '@/lib/spotify': `export const isSpotifyConfigured = true
    export async function getArtist(id) { const t = globalThis.m18.spotify; t.calls = (t.calls ?? 0) + 1; if (t.error) throw t.error; return t.artist ?? { id, name: 'Spotify Name', images: [], genres: [] } }
    export async function searchArtists(query, limit) { const t = globalThis.m18.spotify; t.searchArgs = [query, limit]; if (t.searchError) throw t.searchError; return t.search ?? [] }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

/** A small in-memory stand-in for the parts of the PostgREST builder the routes use. */
globalThis.m18Client = () => ({
  from(table) {
    const t = globalThis.m18
    const state = { op: 'select', filters: [], patch: null, limit: null, order: null }
    const matches = () => (t.tables[table] ?? []).filter((row) => state.filters.every((f) => f(row)))
    const project = (row) => state.columns?.length ? Object.fromEntries(state.columns.filter((c) => c in row).map((c) => [c, row[c]])) : { ...row }
    const builder = {
      select(columns) { if (typeof columns === 'string' && columns !== '*' && !columns.includes('(')) state.columns = columns.split(',').map((c) => c.trim()); return builder },
      update(patch) { state.op = 'update'; state.patch = patch; return builder },
      delete() { state.op = 'delete'; return builder },
      insert(patch) { state.op = 'insert'; state.patch = patch; return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      neq(column, value) { state.filters.push((row) => row[column] !== value); return builder },
      is(column, value) { state.filters.push((row) => (row[column] ?? null) === value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      ilike() { return builder },
      order() { return builder },
      limit() { return builder },
      range(from, to) { state.range = [from, to]; return builder },
      async maybeSingle() { const row = matches()[0]; return { data: row ? project(row) : null, error: null } },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject) },
    }
    const run = () => {
      t.calls.push([table, state.op, state.patch, state.filters.length])
      if (state.op === 'update') {
        if (t.beforeUpdate) t.beforeUpdate()
        if (t.updateError) return { data: null, error: t.updateError }
        const targets = matches()
        const patch = state.patch
        if (patch.spotify_id && (t.tables[table] ?? []).some((row) => row.spotify_id === patch.spotify_id && !targets.includes(row))) return { data: null, error: { code: '23505' } }
        for (const row of targets) Object.assign(row, patch)
        return { data: targets.map(project), error: null }
      }
      if (state.op === 'delete') {
        const targets = matches()
        t.tables[table] = (t.tables[table] ?? []).filter((row) => !targets.includes(row))
        return { data: targets, error: null }
      }
      return { data: matches().map(project), error: null }
    }
    return builder
  },
})

export const artistRow = (over = {}) => ({
  id: A1, artist_name: 'Sully', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null, is_active: false, slug: 'sully', ...over,
})
export const reset = (who = 'admin') => {
  Object.assign(globalThis.m18, { who, tables: { artists: [] }, calls: [], beforeUpdate: null, updateError: null,
    spotify: { configured: true, artist: null, error: null, search: null, searchError: null, calls: 0 } })
}
export const post = (path, body) => new NextRequest(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
export const params = (id) => ({ params: Promise.resolve({ id }) })
export const spotifyArtist = (id, over = {}) => ({ id, name: 'Sully', genres: ['dubstep', 'riddim', 'bass'], images: [{ url: SPOTIFY_IMG, height: 640, width: 640 }], external_urls: { spotify: `https://open.spotify.com/artist/${id}` }, ...over })
export const status = (code, extra = {}) => Object.assign(new Error('upstream'), { status: code, ...extra })
