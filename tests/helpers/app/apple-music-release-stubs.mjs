// Stubs shared by the Apple Music release tests: administrator access, the Supabase clients and a fake of Apple's public API.
// Tests set the fixture through globalThis.m21. Importing this file registers the module hooks, so import it before the
// application modules under test.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { transpileTsx, stubResolution } from './tsx-loader.mjs'
import './load-app-typescript.mjs'

export const root = new URL('../../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
export const ADMIN = '0d210000-0000-4000-8000-000000000001'
export const R1 = '0d210000-0000-4000-8000-0000000000a1'
export const R2 = '0d210000-0000-4000-8000-0000000000a2'
export const CLAIM1 = '0d210000-0000-4000-8000-0000000000c1'
export const CLAIM2 = '0d210000-0000-4000-8000-0000000000c2'
export const SP_ACT = 'AAAAAAAAAAAAAAAAAAAA21'
export const SP_GUEST = 'BBBBBBBBBBBBBBBBBBBB21'
process.env.CRON_SECRET = 'maint21-test-secret-value'

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m21 = {
  who: 'admin', rpcCalls: [], fetches: [], apple: null, serviceClients: 0, rpc: null, releases: [], artists: [],
}
export const t = () => globalThis.m21
const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.m21
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.m21, held = t.permissions ?? [], who = t.who
    if (held.includes(permission)) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m21
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m21Client('session') }
  }`,
  '@/lib/supabase/admin': `export function createSupabaseAdminClient() { globalThis.m21.serviceClients++; return globalThis.m21Client('service') }`,
  '@/components/PressLink': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  '@/components/links/LinkServices': "export const useLinkServices = () => ({ services: { music: 'spotify', maps: 'google' } })",
  '@/components/PosterViewer': 'export const PosterViewer = () => null',
  '@/components/ui/button': `export const ActionButton = ({ children }) => children
    export const Button = ({ children }) => children`,
  '@/components/ui/badge': `import { createElement } from ${reactUrl}
    export const Badge = ({ children }) => createElement('span', null, children)`,
  '@/components/SpotifyIcon': 'export const SpotifyIcon = () => null',
  '@/components/AppleMusicIcon': 'export const AppleMusicIcon = () => null',
}
const tsxModules = [new URL('components/ReleaseCard.tsx', root).href]
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!tsxModules.some((module) => decodeURIComponent(module) === decodeURIComponent(url))) return next(url, context)
    return transpileTsx(url)
  },
})

/** The PostgREST builder parts the routes use, over t().releases and t().artists, and rpc through t().rpc. */
globalThis.m21Client = (kind) => ({
  kind,
  from(table) {
    // The shared list of scheduled runs: one line per call, nothing read back.
    if (table === 'job_runs') return { async insert(row) { t().jobRuns.push(row); return { error: t().jobRunsError ?? null } } }
    const rows = table === 'releases' ? t().releases : table === 'artists' ? t().artists : assert.fail(`unexpected table ${table}`)
    const state = { filters: [] }
    const matches = () => rows.filter((row) => state.filters.every((f) => f(row)))
    const builder = {
      select() { return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      not(column, op, value) { assert.equal(op, 'is'); assert.equal(value, null); state.filters.push((row) => row[column] !== null && row[column] !== undefined); return builder },
      async maybeSingle() { return { data: matches()[0] ?? null, error: null } },
      then(resolve, reject) { return Promise.resolve({ data: matches(), error: null }).then(resolve, reject) },
    }
    return builder
  },
  async rpc(name, args) {
    t().rpcCalls.push([kind, name, args])
    if (!t().rpc) throw new Error(`unexpected rpc ${name}`)
    return t().rpc(name, args, kind)
  },
})

export const reset = (who = 'admin') => Object.assign(t(), { who, rpcCalls: [], fetches: [], apple: null, serviceClients: 0, rpc: null, releases: [], artists: [], jobRuns: [], jobRunsError: null })

// ---- Fake of Apple's public API, shaped like the real answers ----------------------------------------------------------
const day = (date, hour = '12') => `${date}T${hour}:00:00Z`
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export const coll = ({ id, name, artist = 'Example Act', artistId = 5000001, tracks = 1, date = '2026-11-20', explicit = 'explicit', type = 'Album' }) => ({
  wrapperType: 'collection', collectionType: type, artistId, collectionId: id, artistName: artist, collectionName: name,
  collectionCensoredName: name, collectionViewUrl: `https://music.apple.com/us/album/${slug(name)}/${id}?uo=4`, collectionExplicitness: explicit,
  trackCount: tracks, country: 'USA', currency: 'USD', releaseDate: day(date, tracks === 1 ? '12' : '08'), primaryGenreName: 'Pop',
  artworkUrl100: `https://is1-ssl.mzstatic.com/image/thumb/x/${id}/100x100bb.jpg`,
})
export const song = ({ id, name, collectionId, collectionName, artist = 'Example Act', artistId = 5000001, tracks = 1, date = '2026-11-20', explicit = 'explicit' }) => ({
  wrapperType: 'track', kind: 'song', artistId, collectionId, trackId: id, artistName: artist, collectionName, trackName: name,
  collectionViewUrl: `https://music.apple.com/us/album/${slug(name)}/${collectionId}?i=${id}&uo=4`,
  trackViewUrl: `https://music.apple.com/us/album/${slug(name)}/${collectionId}?i=${id}&uo=4`,
  releaseDate: day(date), collectionExplicitness: explicit, trackExplicitness: explicit, trackCount: tracks, trackNumber: 1, country: 'USA',
})
export const artistRecord = (id, name) => ({ wrapperType: 'artist', artistType: 'Artist', artistName: name, artistId: id, artistLinkUrl: `https://music.apple.com/us/artist/${slug(name)}/${id}?uo=4` })
export const body = (...results) => `\n\n\n{\n "resultCount":${results.length},\n "results": [\n${results.map((r) => JSON.stringify(r)).join(', \n')}]\n}\n\n\n`
export const ok = (...results) => new Response(body(...results), { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8' } })
globalThis.fetch = async (input, init) => {
  const url = String(input)
  t().fetches.push(url)
  assert.ok(init?.signal, 'every request has a timeout')
  if (t().apple) return t().apple(new URL(url))
  return ok()
}
