// Each kind of picture has a folder of its own, named by the server, and may be uploaded by whoever may save it (DR-557). The real form helper, the
// real routes and the real @vercel/blob SDK over the local stand-in store; the real tables, rights and rules in PGlite.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import { STANDIN_HOST, STANDIN_TOKEN, startStandin } from '../../scripts/blob-standin.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { memberRest } from '../helpers/database/member-rest.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'

const id = (n) => `55700000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), BEN = id(1), GIA = id(2), SAM = id(3)
const session = globalThis.uploadFolders = { supabase: null, user: null }
const stubs = {
  '@/lib/feature-gate.server': 'export const whileOn = (_feature, handler) => handler',
  '@/lib/supabase/server': `export const getAuthenticatedUser = async () => globalThis.uploadFolders
    export const readAsMember = async (read) => { const { supabase, user } = globalThis.uploadFolders; return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }`,
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { throw Error("Unexpected admin client") }',
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' || specifier === 'next/headers' ? `${specifier}.js` : specifier, context)
  },
})
const { NextRequest } = await import('next/server')
const { uploadImage } = await import('../../lib/image-upload-client.ts')
const { UPLOAD_PREFIX, parseUploadPath } = await import('../../lib/blob-paths.ts')
const { UPLOAD_SERVER_MESSAGES } = await import('../../lib/image-limits.ts')
const { isTrustedBlobUrl } = await import('../../lib/blob-store.ts')
const route = (path) => import(`../../app/api/${path}/route.ts`)
const uploads = { '/api/upload-poster': (await route('upload-poster')).POST, '/api/upload-merch-image': (await route('upload-merch-image')).POST }
const [artists, venues, groups, branding, shows, merch] = await Promise.all(['artists/[id]', 'venues/[id]', 'series/[id]', 'series/[id]/festival/branding', 'shows', 'merch'].map(route))

const KINDS = Object.keys(UPLOAD_PREFIX)
const dir = mkdtempSync(join(tmpdir(), 'upload-folders-'))
let standin, db, artist, venue, group
const people = {}
const as = (who) => { session.user = who && { id: who }; session.supabase = people[who] ?? { rpc: () => { throw Error('Nobody is signed in') } } }

before(async () => {
  standin = await startStandin({ dir, port: 0 })
  Object.assign(process.env, { BLOB_READ_WRITE_TOKEN: STANDIN_TOKEN, VERCEL_BLOB_API_URL: `${standin.origin}/api`, VERCEL_BLOB_RETRIES: '0' })
  db = await buildV2Target()
  await seedMembers(db, [{ id: ADA, email: 'uf-a@example.test', name: 'Ada' }, { id: BEN, email: 'uf-b@example.test', name: 'Ben' },
    { id: GIA, email: 'uf-g@example.test', name: 'Gia' }, { id: SAM, email: 'uf-s@example.test', name: 'Sam' }], [ADA])
  await managesGroups(GIA)
  await managesGroups(SAM)
  for (const who of [ADA, BEN, GIA, SAM]) people[who] = await memberRest(db, who)
  const { error } = await people[ADA].rpc('admin_suspend_account', { p_user: SAM, p_reason: 'Synthetic' })
  assert.equal(error, null)
  const make = async (sql) => (await db.query(sql)).rows[0].id
  artist = await make("insert into artists (artist_name, is_active) values ('Act', false) returning id")
  venue = await make("insert into venues (name, city) values ('Hall', 'Boston') returning id")
  group = await make("insert into show_series (name, type) values ('Field Day', 'festival') returning id")
})
after(async () => {
  await standin.close()
  await db.close()
  rmSync(dir, { recursive: true, force: true })
})

const managesGroups = (who) => db.query("insert into private.admin_permissions (user_id, permission, given_by) values ($1, 'groups.manage', $2)", [who, ADA])
const stored = () => { try { return readdirSync(join(dir, 'objects'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length } catch { return 0 } }
/** A complete small PNG: the signature, a chunk and the end. */
const picture = (name = 'Ben Member at home.png') => {
  const bytes = Buffer.alloc(200, 1)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes)
  bytes.writeUInt32BE(200 - 8 - 24, 8)
  bytes.write('IDAT', 12, 'latin1')
  bytes.writeUInt32BE(0, 188)
  bytes.write('IEND', 192, 'latin1')
  return new File([bytes], name, { type: 'image/png' })
}
const send = (url, init) => uploads[url.split('?')[0]](new NextRequest(`http://localhost${url}`, init))
const upload = (kind, file = picture()) => uploadImage(kind, file, send)
const post = async (url) => {
  const body = new FormData()
  body.set('file', picture())
  const response = await send(url, { method: 'POST', body })
  return [response.status, await response.json()]
}
const json = (method, body) => new NextRequest('http://localhost/', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const of = (value) => ({ params: Promise.resolve({ id: value }) })

/** Saves an address with the record it belongs to, as the page does, and reads it back from the database. */
const saves = {
  poster: [(url) => shows.POST(json('POST', { title: 'A Show', date_local: '2027-06-01', time_local: '20:00', city: 'Boston', venue: 'Hall', ticket_provider: '', poster_url: url, show_artists: [{ name: 'Act', position: 'Headliner' }] })), 'select poster_url from shows order by created_at desc limit 1'],
  artist: [(url) => artists.PATCH(json('PATCH', { image_url: url }), of(artist)), 'select image_url from artists where id = $1', () => artist],
  venue: [(url) => venues.PATCH(json('PATCH', { image_url: url }), of(venue)), 'select image_url from venues where id = $1', () => venue],
  group: [(url) => groups.PATCH(json('PATCH', { artwork_url: url }), of(group)), 'select artwork_url from show_series where id = $1', () => group],
  festival: [(url) => branding.PUT(json('PUT', { logo_url: url, banner_url: url }), of(group)), 'select banner_url from festival_branding where series_id = $1', () => group],
  merch: [(url) => merch.POST(json('POST', { name: 'Shirt', artist_name: 'Act', category: 'shirt', quantity: '1', image_urls: [url] })), 'select image_url from merch_item_images order by created_at desc limit 1'],
}

test('every kind lands in its own folder, by month, and the database takes the address with its record', async () => {
  const month = new Date().toISOString().slice(0, 7).replace('-', '/')
  as(GIA)
  for (const kind of KINDS) {
    const url = await upload(kind)
    const { host, pathname } = new URL(url)
    assert.equal(host, STANDIN_HOST)
    assert.match(pathname, new RegExp(`^/${UPLOAD_PREFIX[kind]}/${month}/\\d+-[0-9a-f]{40}\\.png$`), kind)
    assert.deepEqual(parseUploadPath(pathname), { kind, layout: 'nested' })
    assert.ok(isTrustedBlobUrl(url))
    const [save, sql, of] = saves[kind]
    const response = await save(url)
    assert.equal(response.status, 200, `${kind}: ${JSON.stringify(await response.clone().json())}`)
    assert.equal(Object.values((await db.query(sql, of ? [of()] : [])).rows[0])[0], url, kind)
  }
  assert.deepEqual(Object.values(UPLOAD_PREFIX), ['posters', 'artists', 'venues', 'groups', 'festivals', 'merch'])
})

test('an address tells nothing about the member or the file, and the same picture twice is two that nobody can guess from each other', async () => {
  as(BEN)
  for (const kind of KINDS.filter((one) => one !== 'festival')) {
    const file = () => picture('ben.member@example.test.png')
    const [one, two] = [await upload(kind, file()), await upload(kind, file())]
    assert.notEqual(one.split('-').at(-1), two.split('-').at(-1), kind)
    for (const url of [one, two]) for (const hint of [BEN, BEN.replaceAll('-', ''), 'ben', 'example', 'Act', 'Hall']) assert.ok(!new URL(url).pathname.includes(hint), `${kind}: ${hint}`)
  }
})

test('whoever may save a picture may upload it, and nobody else: the right is asked at every request', async () => {
  const tried = async (who, kind) => {
    as(who)
    const before = stored()
    const code = await upload(kind).then(() => 'stored', (error) => error.code)
    assert.equal(stored() - before, code === 'stored' ? 1 : 0, `${who} ${kind}`)
    return code
  }
  for (const kind of KINDS) {
    const answers = []
    for (const who of [ADA, GIA, BEN, SAM, null]) answers.push(await tried(who, kind))
    assert.deepEqual(answers, ['stored', 'stored', kind === 'festival' ? 'forbidden' : 'stored', 'unauthorized', 'unauthorized'], kind)
  }
  // The same answers as from saving it.
  const url = `https://${STANDIN_HOST}/festivals/2027/01/1-a.png`
  as(BEN)
  assert.equal((await saves.festival[0](url)).status, 403)
  as(GIA)
  assert.equal((await saves.festival[0](url)).status, 200)
  await db.query('delete from private.admin_permissions where user_id = $1', [GIA])
  assert.deepEqual([await tried(GIA, 'festival'), (await saves.festival[0](url)).status, await tried(GIA, 'group')], ['forbidden', 403, 'stored'])
  await managesGroups(GIA)
})

test('a right that cannot be checked stores nothing', async (t) => {
  as(GIA)
  const rpc = session.supabase.rpc
  t.after(() => { people[GIA].rpc = rpc })
  people[GIA].rpc = async () => ({ data: null, error: { code: '57014' } })
  const before = stored()
  assert.deepEqual([(await post('/api/upload-poster?kind=festival'))[0], stored() - before], [503, 0])
})

test('only a kind of the table is taken, never a path, and a page from before sends posters as it did', async () => {
  as(ADA)
  const before = stored()
  for (const wrong of ['kind=', 'kind=merch', 'kind=avatars', 'kind=artists', 'kind=Artist', 'kind=..%2Favatars', 'kind=artist%2F..%2Fposters', 'kind=__proto__', 'kind=constructor', 'kind=artist&kind=venue', 'kind=import']) {
    assert.deepEqual(await post(`/api/upload-poster?${wrong}`), [400, { error: UPLOAD_SERVER_MESSAGES.unknownKind }], wrong)
  }
  assert.equal(stored(), before)
  // A folder or path beside the kind is not looked at.
  const [status, { url }] = await post('/api/upload-poster?kind=venue&path=avatars/x&folder=posters')
  assert.deepEqual([status, parseUploadPath(new URL(url).pathname)?.kind], [200, 'venue'])
  assert.equal(parseUploadPath(new URL((await post('/api/upload-poster'))[1].url).pathname)?.kind, 'poster')
  assert.equal(parseUploadPath(new URL((await post('/api/upload-merch-image?kind=poster'))[1].url).pathname)?.kind, 'merch')
})

test('the clean-up of merchandise knows only merchandise, in its old and new names, and still finds a removed one', async () => {
  as(BEN)
  const url = await upload('merch')
  const item = (await (await saves.merch[0](url)).json()).id
  await db.query('delete from merch_item_images where merch_item_id = $1', [item])
  assert.deepEqual((await db.query('select url, kind from private.unused_pictures')).rows, [{ url, kind: 'merch' }])
})

test('a picture in any folder is shown as before: small pictures, the picture proxy and the saved offline copy', async (t) => {
  as(GIA)
  // next/image takes any address of the trusted store: no folder is named there.
  assert.match(readFileSync(new URL('../../next.config.ts', import.meta.url), 'utf8'), /blobHosts\.map\(\(hostname\) => \(\{\s*protocol: 'https' as const,\s*hostname,\s*port: '',\s*pathname: '\/\*\*',/)
  const { GET: proxy } = await import('../../app/api/image-proxy/route.ts')
  const { offlineArtwork } = await import('../../lib/offline/snapshot.ts')
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  for (const kind of KINDS) {
    const url = await upload(kind)
    globalThis.fetch = async (asked) => { assert.equal(String(asked), url); return new Response(Buffer.from(await picture().arrayBuffer()), { headers: { 'Content-Type': 'image/png' } }) }
    const shown = await proxy(new NextRequest(`http://localhost/api/image-proxy?url=${encodeURIComponent(url)}`))
    globalThis.fetch = real
    assert.deepEqual([shown.status, shown.headers.get('content-type')], [200, 'image/png'], kind)
    assert.deepEqual(offlineArtwork({ shows: [{ show: { poster_url: url } }], festivals: [{ festival: { artwork_url: url }, days: [] }] }), [url])
  }
})

test('the Demo stores nothing, whatever kind is named', async (t) => {
  const saved = { ...process.env }
  t.after(() => { for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]; Object.assign(process.env, saved) })
  const guard = await import('../../lib/supabase/project-guard.ts')
  for (const name of guard.DEMO_FORBIDDEN_VARIABLES) delete process.env[name]
  Object.assign(process.env, { SHOW_TRACKER_DEMO: '1', NEXT_PUBLIC_SHOW_TRACKER_DEMO: '1', NEXT_PUBLIC_SUPABASE_URL: guard.DEMO_SUPABASE_URL, SUPABASE_URL: guard.DEMO_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: guard.DEMO_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: guard.DEMO_SECRET_KEY, DEMO_SESSION_SECRET: 'test-demo-session-secret-0123456789abcdef' })
  const before = stored()
  as(BEN)
  for (const address of ['/api/upload-poster', '/api/upload-merch-image', ...KINDS.map((kind) => `/api/upload-poster?kind=${kind}`)]) {
    const [status, body] = await post(address)
    assert.deepEqual([status, body.demo], [403, true], address)
  }
  assert.equal(stored(), before)
})

test('the device keeps the pictures of every shared folder, and no merchandise', () => {
  const kept = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8').match(/const SHARED_PICTURES = \/\^\\\/\(\?:([a-z|]+)\)\\\/\/;/)?.[1].split('|')
  assert.deepEqual(kept, Object.values(UPLOAD_PREFIX).filter((folder) => folder !== 'merch'))
})

test('each picker names what its picture is of', () => {
  const source = (name) => readFileSync(new URL(`../../components/${name}`, import.meta.url), 'utf8')
  const named = (name) => [...source(name).matchAll(/(?:uploadImage|useArtwork)\('(\w+)'/g)].map(([, kind]) => kind)
  assert.deepEqual([named('show-editor/use-show-form.ts'), named('EntityDialogs.tsx'), named('SeriesDialog.tsx'), named('companion/FestivalLookDialog.tsx'), named('MerchFormFields.tsx')],
    [['poster'], ['artist', 'venue'], ['group'], ['festival', 'festival'], ['merch']])
})
