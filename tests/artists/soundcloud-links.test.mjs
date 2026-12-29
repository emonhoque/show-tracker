// FT-0124: manual SoundCloud artist profile links. The parser, the administrator route and the source-level guarantees:
// nothing here reaches SoundCloud or Supabase (both are stubbed), and the link is only ever parsed, never requested.
// Database behaviour is in the canonical database suite (tests/db/features/artist-soundcloud-database.mjs).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const ADMIN = '0d000000-0000-4000-8000-0000000000a1'
const A1 = '0d000000-0000-4000-8000-000000000b01'
const A2 = '0d000000-0000-4000-8000-000000000b02'

globalThis.fx = { who: 'admin', artists: [], rpcCalls: [], fetches: [], rpcError: null }
const t = () => globalThis.fx
const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.fx
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.fx, held = t.permissions ?? [], who = t.who
    if (held.includes(permission)) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    return { user: globalThis.fx.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.fxClient() }
  }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
globalThis.fetch = async (input) => { t().fetches.push(String(input)); return new Response('', { status: 500 }) }

const URL_OK = /^https:\/\/soundcloud\.com\/[a-z0-9_-]{3,25}$/
/** A JavaScript mirror of public.set_artist_soundcloud, only to exercise the route's mapping of its answers. */
function setOne(id, url, expected) {
  const row = t().artists.find((r) => r.id === id)
  if (!row) return { status: 'not_found' }
  if ((row.soundcloud_url ?? null) !== (expected ?? null)) return { status: 'stale' }
  if (url === null) { if (row.soundcloud_url === null) return { status: 'unchanged' }; row.soundcloud_url = null; return { status: 'unlinked' } }
  if (!URL_OK.test(url)) return { status: 'invalid' }
  if (url === row.soundcloud_url) return { status: 'unchanged' }
  const holder = t().artists.find((r) => r.soundcloud_url === url && r.id !== id)
  if (holder) return { status: 'conflict', holder: { id: holder.id, artist_name: holder.artist_name } }
  row.soundcloud_url = url
  return { status: 'linked' }
}
globalThis.fxClient = () => ({
  from(table) {
    assert.equal(table, 'artists')
    const state = { filters: [], columns: null }
    const matches = () => t().artists.filter((row) => state.filters.every((f) => f(row)))
    const builder = {
      select(columns) { state.columns = columns.split(',').map((c) => c.trim()); return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      async maybeSingle() { const row = matches()[0]; return { data: row ? Object.fromEntries(state.columns.filter((c) => c in row).map((c) => [c, row[c]])) : null, error: null } },
    }
    return builder
  },
  async rpc(name, args) {
    t().rpcCalls.push([name, args])
    if (t().rpcError) return { data: null, error: t().rpcError }
    assert.equal(name, 'set_artist_soundcloud')
    return { data: setOne(args.p_artist_id, args.p_url, args.p_expected_url), error: null }
  },
})
const artistRow = (over = {}) => ({
  id: A1, artist_name: 'Local Selector', disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null,
  soundcloud_url: null, image_url: null, is_active: false, ...over,
})
const reset = (who = 'admin') => Object.assign(t(), { who, artists: [], rpcCalls: [], fetches: [], rpcError: null })

const { parseSoundCloudProfileUrl, isSoundCloudProfileUrl } = await import('../../lib/soundcloud.ts')
const route = await import('../../app/api/artists/[id]/soundcloud/route.ts')
const params = (id) => ({ params: Promise.resolve({ id }) })
const post = (id, payload) => route.POST(new NextRequest(`http://localhost/api/artists/${id}/soundcloud`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
}), params(id))

// ---- The parser --------------------------------------------------------------------------------------------------

test('parser: profile links in the usual spellings normalise to https://soundcloud.com/<permalink> in lower case', () => {
  for (const input of [
    'https://soundcloud.com/Local-Selector', 'https://www.soundcloud.com/local-selector/', 'https://m.soundcloud.com/local-selector?ref=clipboard&utm_source=x#top',
    '  soundcloud.com/LOCAL-selector  ', 'https://soundcloud.com/local-selector/?si=abc',
  ]) {
    assert.deepEqual(parseSoundCloudProfileUrl(input), { ok: true, url: 'https://soundcloud.com/local-selector' }, input)
  }
  assert.deepEqual(parseSoundCloudProfileUrl('https://soundcloud.com/dj_x-9'), { ok: true, url: 'https://soundcloud.com/dj_x-9' })
})

test('parser: tracks, playlists, SoundCloud’s own pages, other sites, other schemes and odd names are refused with a reason', () => {
  const refused = (input, pattern) => {
    const result = parseSoundCloudProfileUrl(input)
    assert.equal(result.ok, false, input)
    assert.match(result.error, pattern, input)
  }
  refused('', /Paste a SoundCloud/)
  refused('https://soundcloud.com/', /profile page/)
  refused('https://soundcloud.com/local-selector/some-track', /track, playlist or sub-page/)
  refused('https://soundcloud.com/local-selector/sets/mix', /track, playlist or sub-page/)
  for (const page of ['discover', 'you', 'upload', 'stream', 'search', 'charts', 'pages', 'settings', 'messages', 'notifications', 'tags', 'popular', 'jobs', 'mobile']) {
    refused(`https://soundcloud.com/${page}`, /SoundCloud page, not an artist profile/)
  }
  refused('https://soundcloud.com/ab', /3 to 25/)
  refused(`https://soundcloud.com/${'a'.repeat(26)}`, /3 to 25/)
  refused('https://soundcloud.com/bad.name', /3 to 25/)
  refused('http://soundcloud.com/local-selector', /Only https/)
  refused('https://example.com/local-selector', /not a SoundCloud link/)
  refused('https://soundcloud.com.evil.example/local-selector', /not a SoundCloud link/)
  refused('https://user:pw@soundcloud.com/local-selector', /plain SoundCloud link/)
  refused('https://soundcloud.com:8443/local-selector', /plain SoundCloud link/)
  refused('ftp://soundcloud.com/local-selector', /Only https/)
  refused('x'.repeat(301), /too long/)
})

test('the stored-form check accepts exactly the parser’s output', () => {
  assert.equal(isSoundCloudProfileUrl('https://soundcloud.com/local-selector'), true)
  for (const value of [null, undefined, 5, 'https://soundcloud.com/Local', 'https://soundcloud.com/local-selector/', 'http://soundcloud.com/local-selector', 'https://m.soundcloud.com/local-selector']) {
    assert.equal(isSoundCloudProfileUrl(value), false, String(value))
  }
})

// ---- The route ---------------------------------------------------------------------------------------------------

test('route: administrators only; members and signed-out callers never reach the database', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    t().artists.push(artistRow())
    const response = await post(A1, { url: 'https://soundcloud.com/local-selector', expected_soundcloud_url: null })
    assert.equal(response.status, code)
    assert.equal(t().rpcCalls.length, 0)
  }
})

test('route: the body and the artist id are validated before anything is written', async () => {
  reset()
  t().artists.push(artistRow())
  for (const payload of [null, {}, { url: 5, expected_soundcloud_url: null }, { url: 'https://soundcloud.com/local-selector' }, { unlink: false, expected_soundcloud_url: null },
    { url: 'https://soundcloud.com/local-selector', expected_soundcloud_url: 'not a link' },
    { url: 'https://soundcloud.com/local-selector', expected_soundcloud_url: null, spotify_id: 'x' },
    { url: 'https://soundcloud.com/local-selector', expected_soundcloud_url: null, image_url: 'https://example.com/x.png' }]) {
    assert.equal((await post(A1, payload)).status, 400, JSON.stringify(payload))
  }
  assert.equal((await post('not-a-uuid', { unlink: true, expected_soundcloud_url: null })).status, 400)
  const unparsable = await post(A1, { url: 'https://soundcloud.com/local-selector/track', expected_soundcloud_url: null })
  assert.equal(unparsable.status, 400)
  assert.match((await unparsable.json()).error, /track, playlist or sub-page/)
  assert.equal(t().rpcCalls.length, 0, 'a refused request never reaches the database function')
})

test('route: link, change and unlink write only the SoundCloud column through the one function, and SoundCloud is never requested', async () => {
  reset()
  t().artists.push(artistRow({ spotify_id: 'AAAAAAAAAAAAAAAAAAAAA1', is_active: true }))
  let response = await post(A1, { url: 'https://m.soundcloud.com/Local-Selector?utm=x', expected_soundcloud_url: null })
  assert.equal(response.status, 200)
  let data = await response.json()
  assert.equal(data.outcome, 'linked')
  assert.equal(data.artist.soundcloud_url, 'https://soundcloud.com/local-selector')
  assert.equal(data.artist.spotify_id, 'AAAAAAAAAAAAAAAAAAAAA1', 'Spotify is untouched')
  assert.equal(data.artist.is_active, true, 'tracking is untouched')
  assert.deepEqual(t().rpcCalls[0], ['set_artist_soundcloud', { p_artist_id: A1, p_url: 'https://soundcloud.com/local-selector', p_expected_url: null }])

  response = await post(A1, { url: 'soundcloud.com/other-name', expected_soundcloud_url: 'https://soundcloud.com/local-selector' })
  assert.equal((await response.json()).artist.soundcloud_url, 'https://soundcloud.com/other-name')

  response = await post(A1, { unlink: true, expected_soundcloud_url: 'https://soundcloud.com/other-name' })
  data = await response.json()
  assert.equal(data.outcome, 'unlinked')
  assert.equal(data.artist.soundcloud_url, null)
  assert.equal(t().rpcCalls.every(([name]) => name === 'set_artist_soundcloud'), true)
  assert.deepEqual(t().fetches, [], 'nothing was requested from SoundCloud or anyone else')
})

test('route: a changed artist is 409, another holder of the profile is 409 with its name, an unknown artist 404, a database refusal 403', async () => {
  reset()
  t().artists.push(artistRow({ soundcloud_url: 'https://soundcloud.com/local-selector' }), artistRow({ id: A2, artist_name: 'Other Act', soundcloud_url: 'https://soundcloud.com/other-act' }))
  const stale = await post(A1, { url: 'https://soundcloud.com/new-name', expected_soundcloud_url: null })
  assert.equal(stale.status, 409)
  assert.match((await stale.json()).error, /changed since you opened it/)
  const conflict = await post(A1, { url: 'https://soundcloud.com/other-act', expected_soundcloud_url: 'https://soundcloud.com/local-selector' })
  assert.equal(conflict.status, 409)
  const body = await conflict.json()
  assert.deepEqual(body.holder, { id: A2, artist_name: 'Other Act' })
  assert.match(body.error, /Other Act/)
  assert.equal(t().artists[0].soundcloud_url, 'https://soundcloud.com/local-selector', 'nothing was changed')
  assert.equal((await post('0d000000-0000-4000-8000-000000000bff', { unlink: true, expected_soundcloud_url: null })).status, 404)
  t().rpcError = { code: '42501' }
  assert.equal((await post(A1, { unlink: true, expected_soundcloud_url: 'https://soundcloud.com/local-selector' })).status, 403)
})

// ---- Source-level guarantees -------------------------------------------------------------------------------------

test('source: the SoundCloud code never requests SoundCloud and holds no key or API client', () => {
  for (const file of ['lib/soundcloud.ts', 'lib/artist-soundcloud.ts', 'app/api/artists/[id]/soundcloud/route.ts', 'components/ArtistSoundCloudDialog.tsx']) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')
    assert.doesNotMatch(source, /\bfetch\(\s*[`'"]https?:/, `${file} requests no fixed external address`)
    assert.doesNotMatch(source, /api\.soundcloud|api-v2\.soundcloud|client_id|SOUNDCLOUD_(KEY|SECRET|CLIENT|TOKEN)/i, `${file} has no API client or key`)
  }
  const dialog = readFileSync(new URL('../../components/ArtistSoundCloudDialog.tsx', import.meta.url), 'utf8')
  assert.match(dialog, /fetch\(`\/api\/artists\/\$\{artist\.id\}\/soundcloud`/, 'the dialog calls only Show Tracker’s own route')
})

test('source: the artist page offers the link to everyone and the editing only to whoever manages artists; the link opens safely in a new tab', () => {
  const page = readFileSync(new URL('../../components/ArtistDetail.tsx', import.meta.url), 'utf8')
  assert.match(page, /isSoundCloudProfileUrl\(artist\.soundcloud_url\) && \(\s*<ActionButton asChild className="platform-action" data-platform="soundcloud">\s*<a href=\{artist\.soundcloud_url\} target="_blank" rel="noopener noreferrer"/)
  // V2.2 WS-G (FT-0349): the three profile entries became one Streaming profiles section in Edit Artist; SoundCloud is for whoever manages artists.
  const streaming = readFileSync(new URL('../../components/artists/StreamingProfiles.tsx', import.meta.url), 'utf8')
  assert.match(streaming, /platform\.id === 'spotify' \|\| mayManage/)
  assert.match(streaming, /platform === 'soundcloud' && mayManage && <ArtistSoundCloudPanel/)
  assert.doesNotMatch(page, /SoundCloud profile…|Add SoundCloud profile/)
  const order = ['Open on Spotify', 'Open on Apple Music', 'Open on SoundCloud'].map((label) => page.indexOf(label))
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'Spotify, then Apple Music, then SoundCloud')
})

test('source: the member write path cannot reach the column (the artist edit route patches a fixed set of columns)', () => {
  const edit = readFileSync(new URL('../../app/api/artists/[id]/route.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(edit, /soundcloud/i)
})
