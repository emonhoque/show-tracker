// Administrative bulk show import (MAINT-17): the package contract, the bounded ZIP reader, image checks, the review
// model (resolution, duplicates, summary, batch), server batch preparation, poster processing and storage naming, and
// the routes' boundaries. The database functions (MIG-045) are in the canonical database suite
// (tests/db/features/show-import-database.mjs). Nothing here reaches Spotify, Supabase or Blob storage: all are stubbed.
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'
import { throughBoundary } from '../helpers/app/app-boundary.mjs'
import { PACKAGE_V1 } from '../helpers/app/package-v1.mjs'

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const STORE = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'
const ADMIN = '0c000000-0000-4000-8000-000000000001'
const OP = '0c000000-0000-4000-8000-0000000000aa'
const VENUE = '0c000000-0000-4000-8000-000000000101'
const ARTIST = '0c000000-0000-4000-8000-000000000201'

// ---- Stubs: session, admin check, Supabase client, Blob, Spotify ----------------------------------------------------
globalThis.importTest = {
  admin: 'admin', // 'admin' | 'member' | 'anonymous'
  rpc: [], blob: [], answers: {}, filters: [], venueRows: [], aliasRows: [], showRows: [], venues: [{ id: VENUE, name: 'Harbor Hall', city: 'Boston' }],
  spotify: { configured: false, artists: {} },
}
const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.importTest
    if (t.admin === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.admin === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.importTest, held = t.permissions ?? [], who = t.who
    if (held.includes(permission)) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.importTest
    const query = (table) => {
      const q = { select: () => q, order: () => q, or: (filter) => { t.filters.push([table, filter]); return q },
        in: async (_c, ids) => ({ data: table === 'venues' ? t.venues.filter((v) => ids.includes(v.id)) : [], error: null }),
        range: async (from, to) => {
          const rows = (table === 'venues' ? t.venueRows : table === 'venue_aliases' ? t.aliasRows : table === 'shows' ? t.showRows : []) ?? []
          if (t.readError) return { data: null, error: { code: 'XX000' }, count: null }
          return { data: rows.slice(from, to + 1), error: null, count: rows.length }
        } }
      return q
    }
    return {
      user: t.admin === 'anonymous' ? null : { id: '${ADMIN}' },
      supabase: {
        from: query,
        rpc: async (name, args) => { t.rpc.push([name, args]); const a = t.answers[name] ?? (name === 'admin_recycled_shows' ? { data: { total: 0, shows: [] }, error: null } : undefined); return typeof a === 'function' ? a(args) : a ?? { data: null, error: null } },
      },
    }
  }`,
  '@vercel/blob': `export class BlobNotFoundError extends Error {}
    const t = () => globalThis.importTest
    export async function head(path) { t().blob.push(['head', path]); if (t().stored?.[path]) return { url: t().stored[path] }; throw new BlobNotFoundError() }
    export async function put(path, data, options) { t().blob.push(['put', path, options.allowOverwrite, options.contentType]); return { url: '${STORE}/' + path } }
    export async function del(urls) { t().blob.push(['del', ...urls]) }`,
  '@/lib/spotify': `export const isSpotifyConfigured = false
    export async function getArtist(id) { const a = globalThis.importTest.spotify.artists[id]; if (!a) { const e = new Error('nf'); e.status = 404; throw e } return a }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const contract = await import('../../lib/show-import/contract.ts')
const zip = await import('../../lib/show-import/zip.ts')
const images = await import('../../lib/show-import/images.ts')
const { readImageInfo } = await import('../../lib/image-file.ts')
const review = await import('../../lib/show-import/review.ts')
const client = await import('../../lib/show-import/client.ts')
const instructions = await import('../../lib/show-import/instructions.ts')
const batchServer = await import('../../lib/show-import/batch.server.ts')
const posters = await import('../../lib/show-import/posters.server.ts')
const routeServer = await import('../../lib/show-import/route.server.ts')
const resolveRoute = await import('../../app/api/show-import/admin/resolve/route.ts')
const operationsRoute = await import('../../app/api/show-import/admin/operations/route.ts')
const statusRoute = await import('../../app/api/show-import/admin/operations/[id]/route.ts')
const postersRoute = await import('../../app/api/show-import/admin/operations/[id]/posters/route.ts')
const runRoute = await import('../../app/api/show-import/admin/operations/[id]/run/route.ts')
const venuesRoute = await import('../../app/api/show-import/admin/venues/route.ts')
const enrichment = await import('../../lib/show-import/enrichment.ts')
const { planShows } = await import('../../lib/show-import/review-state.ts')

const clone = (value) => structuredClone(value)
const encoder = new TextEncoder()
const reset = (admin = 'admin') => Object.assign(globalThis.importTest, { admin, rpc: [], blob: [], answers: {}, stored: {}, filters: [], venueRows: [], aliasRows: [], showRows: [], readError: false })

// ---- A test ZIP writer with deflate and deliberate defects ----------------------------------------------------------
function makeZip(files, { comment = '' } = {}) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.path)
    const raw = typeof file.data === 'string' ? encoder.encode(file.data) : file.data
    const method = file.method ?? (file.deflate ? 8 : 0)
    const body = method === 8 ? deflateRawSync(raw) : raw
    const crc = file.crc ?? zip.crc32(raw)
    const size = file.size ?? raw.length
    const local = Buffer.alloc(30 + name.length)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(file.flags ?? 0x0800, 6); local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26)
    Buffer.from(name).copy(local, 30)
    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(file.madeBy ?? 20, 4); central.writeUInt16LE(20, 6)
    central.writeUInt16LE(file.flags ?? 0x0800, 8); central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(file.external ?? 0, 38); central.writeUInt32LE(offset, 42); Buffer.from(name).copy(central, 46)
    locals.push(local, Buffer.from(body))
    centrals.push(central)
    offset += local.length + body.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22 + comment.length)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(comment.length, 20); end.write(comment, 22)
  return new Uint8Array(Buffer.concat([...locals, cd, end]))
}

const png = (width = 60, height = 84, color = '#336699') => sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer()
const jpeg = (width = 60, height = 84) => sharp({ create: { width, height, channels: 3, background: '#aa3300' } }).jpeg().toBuffer()
const webp = (width = 60, height = 84) => sharp({ create: { width, height, channels: 3, background: '#00aa33' } }).webp().toBuffer()
const manifestText = (manifest = contract.EXAMPLE_MANIFEST) => JSON.stringify(manifest)
const refused = (fn, pattern) => assert.throws(fn, (error) => error instanceof zip.PackageError && pattern.test(error.message), String(pattern))
const refusedAsync = (promise, pattern) => assert.rejects(promise, (error) => error instanceof zip.PackageError && pattern.test(error.message), String(pattern))

// ---- Contract ---------------------------------------------------------------------------------------------------------

test('contract: the example manifest is valid; the JSON Schema and the instructions come from the same contract', () => {
  const parsed = contract.parseManifest(manifestText())
  assert.equal(parsed.ok, true)
  const schema = contract.importJsonSchema()
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
  assert.deepEqual(schema.required, ['schema_version', 'venues', 'artists', 'shows'])
  assert.equal(schema.additionalProperties, false)
  assert.equal(schema.properties.schema_version.const, 2)
  const text = instructions.aiImportInstructions()
  for (const needle of ['schema_version', 'shows.json', 'posters/', String(contract.IMPORT_LIMITS.shows), 'headliner', 'import_id', '"schema_version": 2']) {
    assert.ok(text.includes(needle), `instructions mention ${needle}`)
  }
  assert.deepEqual(JSON.parse(text.split('```json\n')[1].split('\n```')[0]), contract.EXAMPLE_MANIFEST)
  assert.ok(!/api[_ -]?key|token|password|supabase|vercel/i.test(text), 'the instructions contain no secrets or infrastructure names')
  for (const shape of [contract.showSchema, contract.lineupEntrySchema, contract.venueSchema, contract.artistSchema, contract.presaleSchema]) {
    for (const key of Object.keys(shape.shape)) assert.ok(text.includes(`"${key}"`) || key === 'billed_name' || key === 'group', `the instructions name ${key}`)
  }
})

test('preparation kit: one ZIP with the prompt, the schema, the venues as they are and an example package; it is never taken for a package itself', async () => {
  const venues = [{ name: 'Harbor Hall', city: 'Boston', time_zone: 'America/New_York', other_names: ['The Hall'] }]
  const png = new Uint8Array([137, 80, 78, 71])
  const kit = client.kitZip(venues, { 'show-001.png': png, 'lakeside-fest.png': png })
  assert.throws(() => zip.readZipDirectory(kit), /This is the preparation kit, not a package/)
  const names = [...Buffer.from(kit).toString('latin1').matchAll(/PK\x01\x02[\s\S]{42}([\w./-]+?)(?=PK)/g)].map((found) => found[1])
  assert.deepEqual(names, ['PROMPT.md', 'show-import.schema.json', 'venues.json', 'example-package/shows.json', 'example-package/posters/show-001.png', 'example-package/posters/lakeside-fest.png'])
  const text = Buffer.from(kit).toString('utf8')
  for (const part of [instructions.aiImportInstructions(), JSON.stringify(contract.importJsonSchema(), null, 2), JSON.stringify(venues, null, 2), JSON.stringify(contract.EXAMPLE_MANIFEST, null, 2)]) assert.ok(text.includes(part))
  for (const name of names.filter((path) => !path.includes('/'))) assert.ok(instructions.aiImportInstructions().includes(name), `the prompt explains ${name}`)
  for (const { poster } of contract.EXAMPLE_MANIFEST.shows) assert.ok(!poster || names.includes(`example-package/${poster}`), poster)
  // Zipped again as a folder it is still the kit; the example alone is a package.
  const again = (prefix, paths) => zip.createStoredZip(paths.map((path) => ({ path: prefix + path, bytes: png })))
  assert.throws(() => zip.readZipDirectory(again('kit/', names)), /preparation kit/)
  assert.equal(zip.readZipDirectory(again('', names.filter((path) => path.startsWith('example-package/')))).posters.length, 2)
  // Without the venues there is no kit, rather than one that looks complete.
  const real = globalThis.fetch
  globalThis.fetch = async () => Response.json({ error: 'x' }, { status: 503 })
  try { await assert.rejects(client.preparationKit(), /venues could not be read/) } finally { globalThis.fetch = real }
})

test('contract: versions, unknown fields, types, references and limits are refused with JSON paths', () => {
  const base = clone(contract.EXAMPLE_MANIFEST)
  const issues = (manifest) => { const r = contract.parseManifest(typeof manifest === 'string' ? manifest : JSON.stringify(manifest)); assert.equal(r.ok, false); return r.issues }
  assert.match(issues({ ...base, schema_version: 3 })[0].message, /not supported/)
  assert.match(issues({ ...base, schema_version: undefined })[0].message, /no schema_version/)
  assert.match(issues('{ "schema_version": 1, ')[0].message, /not valid JSON/)
  assert.match(issues('[]')[0].message, /JSON object/)
  assert.equal(issues({ ...base, extra: true })[0].path, '')
  assert.equal(issues({ ...base, shows: [{ ...base.shows[0], rsvp: 'going' }] })[0].path, 'shows[0]')
  assert.equal(issues({ ...base, shows: [{ ...base.shows[0], date: '06/12/2027' }] })[0].path, 'shows[0].date')
  assert.equal(issues({ ...base, shows: [{ ...base.shows[0], time: '8pm' }] })[0].path, 'shows[0].time')
  for (const poster of ['posters/../x.png', 'x.png', 'posters/a/b.png', '/posters/x.png', 'posters/x.gif', 'posters/x.png?x=1', 'https://example.com/x.png']) {
    assert.equal(issues({ ...base, shows: [{ ...base.shows[0], poster }] })[0].path, 'shows[0].poster', poster)
  }
  assert.equal(issues({ ...base, shows: [{ ...base.shows[0], lineup: [{ artist: 'a', billing: 'opener' }] }] })[0].path, 'shows[0].lineup[0].billing')
  assert.match(issues({ ...base, shows: [{ ...base.shows[0], venue: 'missing' }] }).map((i) => i.message).join(), /No venue has the ref "missing"/)
  assert.match(issues({ ...base, shows: [base.shows[0], { ...base.shows[1], import_id: base.shows[0].import_id }] }).map((i) => i.message).join(), /used twice/)
  const twice = clone(PACKAGE_V1.shows[0]); twice.lineup = [twice.lineup[0], twice.lineup[0]]
  assert.match(issues({ ...PACKAGE_V1, shows: [twice] }).map((i) => i.message).join(), /listed twice/)
  assert.ok(contract.parseManifest(JSON.stringify({ ...base, shows: [{ ...base.shows[0], lineup: twice.lineup }] })).ok, 'since version 2 an artist can play twice')
  assert.match(issues({ ...base, venues: [...base.venues, base.venues[0]] }).map((i) => i.message).join(), /used twice in venues/)
  const many = Array.from({ length: contract.IMPORT_LIMITS.shows + 1 }, (_, i) => ({ ...base.shows[0], import_id: `s${i}` }))
  assert.equal(issues({ ...base, shows: many })[0].path, 'shows')
  assert.ok(issues({ ...base, shows: [] }).length)
  assert.ok(contract.parseManifest('\ufeff' + manifestText()).ok, 'a UTF-8 byte order mark is accepted')

  // What version 2 adds is checked in words, too.
  const show = (patch) => issues({ ...base, shows: [{ ...base.shows[1], ...patch }] }).map((i) => `${i.path}: ${i.message}`).join()
  const entry = { artist: 'local-opener', billing: 'local' }
  assert.match(show({ lineup: [{ ...entry, b2b: 1 }] }), /lineup\[0\]\.b2b: Only one entry has the back-to-back number 1/)
  assert.match(show({ lineup: [{ ...entry, ends: '2027-06-13T00:30' }] }), /lineup\[0\]\.ends: A set with an end needs its start/)
  assert.match(show({ lineup: [{ ...entry, starts: '00:30' }] }), /lineup\[0\]\.starts/)
  assert.match(show({ schedule: [{ kind: 'other', starts: '2027-06-12T18:00' }] }), /schedule\[0\]\.label: An entry of the kind "other" needs a label/)
  assert.match(contract.parseManifest('{"show_tracker_export":1}').issues[0].message, /Open it under Import/)
  assert.match(contract.parseManifest('{"show_tracker_personal_export":1}').issues[0].message, /cannot be imported/)
})

test('contract: a version 1 package keeps its meaning; the newer fields and the venue clock belong to version 2 only', () => {
  const opened = contract.parseManifest(JSON.stringify(PACKAGE_V1))
  assert.equal(opened.ok, true)
  assert.equal(opened.manifest.schema_version, 1)
  assert.deepEqual(opened.manifest, PACKAGE_V1, 'nothing is rewritten when it is opened')
  const drafts = review.showDraftsFrom(opened.manifest)
  assert.deepEqual(drafts.map((d) => [d.import_id, d.title, d.date, d.time, d.package_clock]), PACKAGE_V1.shows.map((s) => [s.import_id, s.title, s.date, s.time ?? '', s.time ? { date: s.date, time: s.time } : null]))
  assert.deepEqual(drafts[0].lineup.map((e) => [e.artist, e.billing, e.starts, e.b2b]), [['example-headliner', 'headliner', '', null], ['sample-support', 'support', '', null]])
  for (const patch of [{ schedule: [] }, { presales: [] }, { photos_url: null }, { lineup: [{ artist: 'local-opener', billing: 'local', starts: '2027-04-10T20:00' }] }]) {
    assert.equal(contract.parseManifest(JSON.stringify({ ...PACKAGE_V1, shows: [{ ...PACKAGE_V1.shows[0], ...patch }] })).ok, false, Object.keys(patch)[0])
  }
  assert.equal(review.showDraftsFrom(contract.EXAMPLE_MANIFEST)[0].package_clock, null, 'a version 2 time is the venue clock from the start')
})

// ---- ZIP safety ---------------------------------------------------------------------------------------------------------

test('zip: a well-formed package opens, a wrapper folder and system files are tolerated, contents are verified', async () => {
  const poster = await png()
  const bytes = makeZip([
    { path: 'import/', data: '' },
    { path: 'import/shows.json', data: manifestText(), deflate: true },
    { path: 'import/posters/show-001.png', data: poster },
    { path: 'import/.DS_Store', data: 'x' },
  ])
  const directory = zip.readZipDirectory(bytes)
  assert.equal(directory.manifest.path, 'shows.json')
  assert.deepEqual(directory.posters.map((p) => p.path), ['posters/show-001.png'])
  assert.deepEqual(directory.ignored, ['import/.DS_Store'])
  assert.equal(new TextDecoder().decode(await zip.extractEntry(bytes, directory.manifest)), manifestText())
  assert.deepEqual(Buffer.from(await zip.extractEntry(bytes, directory.posters[0])), poster)

  const stored = zip.createStoredZip([{ path: 'shows.json', bytes: encoder.encode(manifestText()) }, { path: 'posters/a.png', bytes: poster }])
  const again = zip.readZipDirectory(stored)
  assert.equal(new TextDecoder().decode(await zip.extractEntry(stored, again.manifest)), manifestText(), 'the example writer round-trips')
})

test('zip: unsafe names, duplicates, nested archives, unexpected files and unsupported features are refused', () => {
  const ok = { path: 'shows.json', data: '{}' }
  for (const [path, pattern] of [
    ['../shows.json', /Unsafe path/], ['posters/../../etc/passwd', /Unsafe path/], ['/shows.json', /Absolute/], ['C:/shows.json', /Absolute/],
    ['posters\\a.png', /forward slashes/], ['posters//a.png', /Unsafe path/], ['posters/./a.png', /Unsafe path/], ['bad\u0001name', /control characters/],
  ]) refused(() => zip.readZipDirectory(makeZip([ok, { path, data: 'x' }])), pattern)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/A.png', data: 'x' }, { path: 'posters/a.PNG', data: 'y' }])), /more than once/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'Shows.json', data: '{}' }])), /more than once/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/more.zip', data: 'PK' }])), /Archives inside/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'nested.tar.gz', data: 'x' }])), /Archives inside/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/run.exe', data: 'MZ' }])), /Unexpected file/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/a.svg', data: '<svg/>' }])), /Unexpected file/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/sub/a.png', data: 'x' }])), /Unexpected file/)
  refused(() => zip.readZipDirectory(makeZip([{ path: 'manifest.json', data: '{}' }])), /Name the manifest shows.json/)
  refused(() => zip.readZipDirectory(makeZip([{ path: 'posters/a.png', data: 'x' }])), /no shows.json/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/a.png', data: 'x', flags: 0x0801 }])), /Encrypted/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/a.png', data: 'x', madeBy: (3 << 8) | 20, external: (0o120777 << 16) >>> 0 }])), /Symbolic links/)
  refused(() => zip.readZipDirectory(makeZip([ok, { path: 'posters/a.png', data: 'x', method: 12 }])), /Unsupported compression/)
  refused(() => zip.readZipDirectory(makeZip(Array.from({ length: contract.IMPORT_LIMITS.archiveEntries + 1 }, (_, i) => ({ path: `posters/${i}.png`, data: 'x' })))), /entries/)
  refused(() => zip.readZipDirectory(makeZip([ok, ...Array.from({ length: contract.IMPORT_LIMITS.posterFiles + 1 }, (_, i) => ({ path: `posters/${i}.png`, data: 'x' }))])), /posters; at most/)
  refused(() => zip.readZipDirectory(new Uint8Array(10)), /not a ZIP/)
  refused(() => zip.readZipDirectory(encoder.encode('just text that is long enough to scan for a directory')), /not a ZIP/)
  const truncated = makeZip([ok]).slice(0, -5)
  refused(() => zip.readZipDirectory(truncated), /damaged|not a ZIP/)
})

test('zip: bombs are refused before inflation, and an entry that lies about its size or checksum is rejected', async () => {
  const huge = new Uint8Array(2 * 1024 * 1024) // 2 MiB of zeros deflates more than 100:1
  refused(() => zip.readZipDirectory(makeZip([{ path: 'shows.json', data: '{}' }, { path: 'posters/a.png', data: huge, deflate: true }])), /suspiciously well/)
  refused(() => zip.readZipDirectory(makeZip([{ path: 'shows.json', data: huge, deflate: true }])), /suspiciously well|larger than 1 MB/)
  refused(() => zip.readZipDirectory(makeZip([{ path: 'shows.json', data: '{}' }, { path: 'posters/a.png', data: 'x', size: contract.IMPORT_LIMITS.posterBytes + 1, method: 0 }])), /inconsistent sizes|larger than 15 MB/)

  // Declares 10 bytes but inflates to 50 000: stopped as soon as it passes the declared size.
  const liar = makeZip([{ path: 'shows.json', data: 'a'.repeat(50_000), deflate: true, size: 10 }])
  const directory = zip.readZipDirectory(liar)
  await refusedAsync(zip.extractEntry(liar, directory.manifest), /beyond its declared size/)
  const badCrc = makeZip([{ path: 'shows.json', data: '{"a":1}', crc: 1234 }])
  await refusedAsync(zip.extractEntry(badCrc, zip.readZipDirectory(badCrc).manifest), /checksum/)
  const corrupt = makeZip([{ path: 'shows.json', data: '{"schema_version":1}', deflate: true }])
  corrupt[41] ^= 0xff // inside the deflate stream (local header 30 + name 10)
  await assert.rejects(zip.extractEntry(corrupt, zip.readZipDirectory(corrupt).manifest), zip.PackageError)
})

// ---- Images ---------------------------------------------------------------------------------------------------------------

test('images: type, size and animation come from the bytes, not the name', async () => {
  for (const [make, type] of [[png, 'image/png'], [jpeg, 'image/jpeg'], [webp, 'image/webp']]) {
    const info = readImageInfo(new Uint8Array(await make(321, 456)))
    assert.deepEqual({ type: info.type, width: info.width, height: info.height, animated: info.animated }, { type, width: 321, height: 456, animated: false })
  }
  assert.equal(images.posterProblem(new Uint8Array(await png()), 'posters/a.png'), null)
  assert.match(images.posterProblem(new Uint8Array(await jpeg()), 'posters/a.png'), /named as PNG but contains a JPEG/)
  assert.match(images.posterProblem(encoder.encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'posters/a.png'), /not a readable/)
  // A WebP with the animation flag set in its VP8X header.
  const vp8x = Buffer.alloc(30)
  vp8x.write('RIFF', 0); vp8x.writeUInt32LE(22, 4); vp8x.write('WEBP', 8); vp8x.write('VP8X', 12); vp8x.writeUInt32LE(10, 16); vp8x[20] = 0x02
  vp8x.writeUIntLE(19, 24, 3); vp8x.writeUIntLE(19, 27, 3)
  assert.match(images.posterProblem(new Uint8Array(vp8x), 'posters/a.webp'), /animated/)
  const ihdr = Buffer.from(await png(10, 10)); ihdr.writeUInt32BE(20000, 16)
  assert.match(images.posterProblem(new Uint8Array(ihdr), 'posters/a.png'), /20000 × 10 pixels/)
  assert.equal(images.needsDownscale(1000, { width: 4096, height: 100 }), false)
  assert.equal(images.needsDownscale(1000, { width: 4097, height: 100 }), true)
  assert.equal(images.needsDownscale(4_000_001, { width: 10, height: 10 }), true)
  assert.equal(await images.sha256Hex(encoder.encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

// ---- Review model ---------------------------------------------------------------------------------------------------------

const existingArtists = [
  { id: ARTIST, artist_name: 'The Example Headliners', disambiguation: null, spotify_id: null, slug: 'the-example-headliners', image_url: null },
  { id: '0c000000-0000-4000-8000-000000000202', artist_name: 'Example Support Act', disambiguation: null, spotify_id: '0000000000000000000001', slug: null, image_url: null },
  { id: '0c000000-0000-4000-8000-000000000203', artist_name: 'Riverside Duo', disambiguation: 'Boston', spotify_id: null, slug: null, image_url: null },
  { id: '0c000000-0000-4000-8000-000000000204', artist_name: 'Riverside Duo', disambiguation: 'Chicago', spotify_id: null, slug: null, image_url: null },
]
const existingVenues = [{ id: VENUE, name: 'Harbor Hall', city: 'Boston', address: null, slug: 'harbor-hall' }, { id: '0c000000-0000-4000-8000-000000000102', name: 'Harbour Hall', city: 'Boston', address: null, slug: null }]

function manifestFor() {
  return {
    schema_version: 1,
    venues: [{ ref: 'harbor', name: 'Harbor Hall', city: 'Boston' }, { ref: 'park', name: 'Riverside Park', city: 'Cambridge' }, { ref: 'harbor-2', name: 'Harbor  Hall', city: 'boston' }],
    artists: [
      { ref: 'head', name: 'The Example Headliners' },
      { ref: 'support', name: 'Example Support Act', spotify_id: '0000000000000000000001' },
      { ref: 'duo', name: 'Riverside Duo' },
      { ref: 'fresh', name: 'Brand New Band', spotify_id: '0000000000000000000009' },
      { ref: 'b91', name: 'The Example Headliners', spotify_id: '0000000000000000000008' },
      { ref: 'nobody', name: 'Completely Unknown' },
    ],
    groups: [{ ref: 'fest', name: 'Riverside Fest', type: 'festival' }],
    shows: [
      { import_id: 'one', title: 'Spring Tour', date: '2027-04-10', time: '20:00', venue: 'harbor', lineup: [{ artist: 'head', billing: 'headliner' }, { artist: 'support', billing: 'support' }] },
      { import_id: 'day-1', title: 'Riverside Fest Day 1', date: '2027-06-12', time: '12:00', venue: 'park', group: 'fest', poster: 'posters/fest.png', lineup: [{ artist: 'duo', billing: 'headliner' }] },
      { import_id: 'day-2', title: 'Riverside Fest Day 2', date: '2027-06-13', time: '12:00', venue: 'park', group: 'fest', poster: 'posters/fest.png', lineup: [{ artist: 'fresh', billing: 'headliner' }] },
      { import_id: 'no-time', title: 'Mystery Show', date: '2027-07-01', venue: 'harbor', lineup: [], review_flags: ['Time was not on the flyer.'] },
      { import_id: 'dupe', title: 'Old Favourite', date: '2027-05-01', time: '19:00', venue: 'harbor', lineup: [{ artist: 'nobody', billing: 'headliner' }] },
    ],
  }
}

function resolvedFor(manifest) {
  const resolved = { venues: {}, artists: {}, groups: {}, shows: [
    { id: '0c000000-0000-4000-8000-000000000301', slug: 'old-favourite-2027-05-01', title: 'Old Favourite', date: '2027-05-01', time_local: '19:00', venue: 'Harbor Hall', city: 'Boston', venue_id: VENUE, artists: [], poster_url: null, group_name: null },
    { id: '0c000000-0000-4000-8000-000000000302', slug: null, title: 'Different Night', date: '2027-04-10', time_local: '18:00', venue: 'Elsewhere', city: 'Boston', venue_id: null, artists: [{ name: 'The Example Headliners', artist_id: ARTIST }], poster_url: null, group_name: null },
  ] }
  for (const v of manifest.venues) resolved.venues[v.ref] = review.venueCandidates(v, existingVenues)
  for (const g of manifest.groups) resolved.groups[g.ref] = review.groupCandidates(g, [])
  for (const a of manifest.artists) resolved.artists[a.ref] = { candidates: review.artistCandidates(a, existingArtists), spotify: null }
  resolved.artists.fresh.spotify = { state: 'verified', name: 'Brand New Band', image_url: null }
  resolved.artists.b91.spotify = { state: 'verified', name: 'Someone Else', image_url: null }
  return resolved
}

function reviewContext() {
  const manifest = manifestFor()
  const resolved = resolvedFor(manifest)
  const entities = new Map()
  for (const kind of ['venue', 'artist', 'group']) {
    for (const entry of kind === 'venue' ? manifest.venues : kind === 'artist' ? manifest.artists : manifest.groups) {
      entities.set(review.entityKey(kind, entry.ref), review.initialEntityState(manifest, kind, entry.ref, resolved))
    }
  }
  const postersMap = new Map([['posters/fest.png', { key: 'posters/fest.png', name: 'posters/fest.png', problem: null, width: 600, height: 840, bytes: 1000 }]])
  return { manifest, resolved, entities, posters: postersMap, shows: review.showDraftsFrom(manifest), now: new Date('2027-01-01T12:00:00Z'),
    // Several places are called Cambridge, so the clock of the new venue is a question; here it is answered.
    zones: new Map([['park', 'America/New_York']]) }
}

test('review: only an exact Spotify ID links automatically; names are suggestions; B-91 asks; package twins point to the first', () => {
  const ctx = reviewContext()
  const state = (kind, ref) => ctx.entities.get(review.entityKey(kind, ref))
  assert.deepEqual(state('artist', 'support').resolution, { mode: 'existing', id: existingArtists[1].id }, 'same Spotify ID → linked')
  assert.equal(state('artist', 'head').resolution, null, 'a same-name artist is never linked silently')
  assert.deepEqual(state('artist', 'head').suggestion, { mode: 'existing', id: ARTIST })
  assert.equal(state('artist', 'duo').resolution, null)
  assert.equal(state('artist', 'duo').suggestion, null, 'two artists share the name: the administrator chooses')
  assert.match(state('artist', 'duo').note, /Several artists/)
  assert.deepEqual(state('artist', 'fresh').resolution, { mode: 'new', spotify: true }, 'a verified unknown Spotify ID creates a new artist')
  assert.equal(state('artist', 'b91').resolution, null, 'B-91: a new Spotify ID beside a same-name artist is never merged or split automatically')
  assert.equal(state('artist', 'b91').suggestion, null, 'Accept suggestions must leave this differing Spotify ID for individual review')
  assert.deepEqual(review.packageTwins(ctx.manifest, 'artist', 'b91'), ['head'], 'the administrator can still decide explicitly')
  // MAINT-18 (B-96): an artist with no match and no Spotify ID is no longer created silently.
  assert.equal(state('artist', 'nobody').resolution, null, 'no silent new artist')
  assert.equal(state('artist', 'nobody').suggestion, null)
  assert.equal(state('artist', 'nobody').note, review.NO_MATCH_NOTE)
  assert.equal(state('venue', 'harbor').resolution, null)
  assert.deepEqual(state('venue', 'harbor').suggestion, { mode: 'existing', id: VENUE })
  assert.deepEqual(state('venue', 'harbor-2').suggestion, { mode: 'same', ref: 'harbor' }, 'the same venue twice in a package is one venue')
  assert.ok(ctx.resolved.venues.harbor.some((c) => c.reason === 'similar' && c.name === 'Harbour Hall'), 'similar names are offered, ranked after exact')
  assert.deepEqual(state('venue', 'park').resolution, { mode: 'new' })
  // MAINT-18A: a multi-day festival is a proposed group (the administrator approves it), no longer created silently.
  assert.equal(state('group', 'fest').resolution, null)
  assert.deepEqual(state('group', 'fest').suggestion, { mode: 'new' })
  assert.equal(review.similarNames('Harbor Hall', 'Harbour Hall'), true)
  assert.equal(review.similarNames('Harbor Hall', 'Riverside Park'), false)
})

test('review: statuses, blocking duplicates, possible duplicates and the separate-show confirmation', () => {
  const ctx = reviewContext()
  const assess = (id) => review.assessShow(ctx, ctx.shows.find((s) => s.import_id === id))
  const possibleDuplicates = () => review.summarize(ctx, new Map(ctx.shows.map((show) => [show.import_id, assess(show.import_id)]))).possibleDuplicates
  assert.equal(assess('one').status, 'review', 'an unresolved venue or artist needs review')
  assert.equal(assess('day-1').status, 'review')
  assert.equal(assess('no-time').status, 'invalid', 'no start time blocks the show until one is entered')
  assert.match(assess('no-time').issues.map((i) => i.message).join(), /no start time/)

  for (const [key, state] of ctx.entities) if (!state.resolution && state.suggestion) ctx.entities.set(key, { ...state, resolution: state.suggestion })
  ctx.entities.set(review.entityKey('artist', 'duo'), { ...ctx.entities.get(review.entityKey('artist', 'duo')), resolution: { mode: 'unlinked' } })
  assert.equal(assess('day-1').status, 'ready')
  assert.equal(assess('day-2').status, 'ready')
  const dupe = assess('dupe')
  assert.equal(dupe.status, 'blocked', 'same date, venue, title and time as an existing show')
  assert.equal(dupe.duplicates[0].kind, 'confirmed')
  assert.equal(dupe.unreviewedDuplicates, 0, 'confirmed duplicates belong to the blocked state')

  assert.match(dupe.issues.find((i) => i.level === 'blocked').message, /not added again.*saved as an update/)
  assert.equal(dupe.issues.find((i) => i.level === 'blocked').existing, true)

  const one = assess('one')
  assert.equal(one.status, 'review')
  assert.deepEqual(one.duplicates.map((d) => [d.kind, d.reasons[0]]), [['possible', 'same date and a shared artist']])
  assert.equal(one.unreviewedDuplicates, 1)
  assert.equal(possibleDuplicates(), 1)
  ctx.shows.find((s) => s.import_id === 'one').separate = [one.duplicates[0].id]
  assert.equal(assess('one').status, 'ready', 'marking it a different show clears the review')
  assert.equal(assess('one').duplicates.length, 1, 'the editor retains the comparison and the decision')
  assert.equal(assess('one').unreviewedDuplicates, 0)
  assert.equal(possibleDuplicates(), 0)

  const noTime = ctx.shows.find((s) => s.import_id === 'no-time')
  noTime.time = '19:30'
  assert.equal(assess('no-time').status, 'review', 'the package asked for a check')
  noTime.flags_checked = true
  assert.equal(assess('no-time').status, 'ready')

  // Two shows of the package on the same date, venue, title and time.
  ctx.shows.push({ ...clone(ctx.shows[0]), import_id: 'one-again', separate: [] })
  assert.equal(assess('one-again').status, 'blocked')
  assert.match(assess('one-again').issues.find((i) => i.level === 'blocked').message, /Duplicate of one in this package/)
  assert.equal(assess('one-again').issues.some((i) => i.existing), false)
  ctx.shows.pop()

  // Title, URL and notes errors.
  const bad = { ...clone(ctx.shows[1]), import_id: 'bad', title: 'x', ticket_url: 'javascript:alert(1)', ticket_provider: 'nope', notes: 'n'.repeat(3000) }
  ctx.shows.push(bad)
  const messages = assess('bad').issues.map((i) => i.message).join(' | ')
  for (const part of ['Title:', 'Ticket link:', 'Ticket provider:', 'Notes:']) assert.ok(messages.includes(part), part)
  ctx.shows.pop()
})

/** A lineup entry of an approved batch. */
const billed = (artist, name, position, rest = {}) => ({ artist, name, position, set_label: null, b2b: null, starts: null, ends: null, stage: null, ...rest })

test('review: the summary and the approved batch include only selected ready shows, entities they need and shared posters once', () => {
  const ctx = reviewContext()
  for (const [key, state] of ctx.entities) if (!state.resolution && state.suggestion) ctx.entities.set(key, { ...state, resolution: state.suggestion })
  ctx.entities.set(review.entityKey('artist', 'duo'), { ...ctx.entities.get(review.entityKey('artist', 'duo')), resolution: { mode: 'unlinked' } })
  for (const show of ctx.shows) show.selected = ['day-1', 'day-2'].includes(show.import_id)
  const assessments = new Map(ctx.shows.map((s) => [s.import_id, review.assessShow(ctx, s)]))
  const summary = review.summarize(ctx, assessments)
  assert.equal(summary.selected, 2)
  assert.equal(summary.unresolvedSelected, 0)
  assert.equal(summary.skipped, 3)
  assert.deepEqual(summary.newVenues, ['Riverside Park'])
  assert.deepEqual(summary.newArtists, ['Brand New Band'])
  assert.deepEqual(summary.newGroups, ['Riverside Fest'])
  assert.deepEqual(summary.posters, ['posters/fest.png'])

  const hash = 'a'.repeat(64)
  const batch = review.buildBatch(ctx, new Map([['posters/fest.png', hash]]))
  assert.deepEqual(batch.venues, [{ key: 'park', zones: { package: null, confirmed: 'America/New_York' }, create: { name: 'Riverside Park', city: 'Cambridge', address: null, region: null, country: null, time_zone: null, other_names: [] } }])
  assert.deepEqual(batch.artists, [{ key: 'fresh', create: { name: 'Brand New Band', disambiguation: null, spotify_id: '0000000000000000000009', apple_music: null, soundcloud: null } }])
  assert.deepEqual(batch.groups, [{ key: 'fest', create: { name: 'Riverside Fest', type: 'festival', description: null } }])
  assert.deepEqual(batch.shows.map((s) => [s.import_id, s.poster, s.group, s.lineup]), [
    ['day-1', hash, 'fest', [billed(null, 'Riverside Duo', 'Headliner')]],
    ['day-2', hash, 'fest', [billed('fresh', 'Brand New Band', 'Headliner')]],
  ], 'festival days are separate shows; the unlinked billed name keeps no artist record')

  // "Same as" links follow to one record; the B-91 artist chosen as the existing one never carries its own Spotify ID.
  const b91Key = review.entityKey('artist', 'b91')
  ctx.entities.set(b91Key, { ...ctx.entities.get(b91Key), resolution: { mode: 'same', ref: 'head' } })
  ctx.shows.find((s) => s.import_id === 'one').selected = true
  ctx.shows.find((s) => s.import_id === 'one').lineup.push(review.lineupDraft('b91', 'support'))
  const withLink = review.buildBatch(ctx, new Map())
  assert.deepEqual(withLink.artists.find((a) => a.key === 'head'), { key: 'head', id: ARTIST })
  assert.equal(withLink.artists.some((a) => a.key === 'b91'), false)
  assert.deepEqual(withLink.shows.find((s) => s.import_id === 'one').lineup.map((e) => e.artist), ['head', 'support', 'head'])
})

test('review: a version 1 time is Eastern and is read on the clock of its venue until it is typed (DR-519)', async () => {
  const ctx = reviewContext()
  const at = (zone, date, time) => {
    const own = { ...ctx, resolved: { ...ctx.resolved, shows: [], venues: Object.fromEntries(Object.entries(ctx.resolved.venues).map(([ref, found]) => [ref, found.map((venue) => ({ ...venue, time_zone: zone }))])) } }
    own.entities = new Map(ctx.entities).set(review.entityKey('venue', 'harbor'), { ...ctx.entities.get(review.entityKey('venue', 'harbor')), resolution: { mode: 'existing', id: VENUE, name: 'Harbor Hall' } })
    const draft = { ...ctx.shows[0], lineup: [], date, time, package_clock: { date, time } }
    return { own, draft, shown: review.atVenueClock(own, draft) }
  }
  const clock = ({ date, time }) => `${date} ${time}`
  for (const [zone, date, time, expected] of [
    [null, '2027-04-10', '20:00', '2027-04-10 20:00'], ['America/New_York', '2027-04-10', '20:00', '2027-04-10 20:00'],
    ['America/Chicago', '2027-04-10', '21:00', '2027-04-10 20:00'], ['America/Los_Angeles', '2027-04-11', '00:30', '2027-04-10 21:30'],
    ['Europe/London', '2027-04-10', '15:00', '2027-04-10 20:00'], ['Europe/London', '2027-03-20', '16:00', '2027-03-20 20:00'], // between the two clock changes
    ['Asia/Tokyo', '2027-04-10', '20:00', '2027-04-11 09:00'],
  ]) assert.equal(clock(at(zone, date, time).shown), expected, `${zone} ${date} ${time}`)

  const { own, draft, shown } = at('America/Chicago', '2027-04-10', '21:00')
  assert.equal(review.atVenueClock(own, shown).time, '20:00', 'reading it again never shifts it twice')
  const moved = review.atVenueClock(own, { ...shown, venue: 'park' })
  assert.equal(moved.time, '21:00', 'a new venue without a zone reads it as Eastern')
  assert.equal(review.atVenueClock(own, { ...moved, venue: 'harbor' }).time, '20:00')
  assert.equal(review.atVenueClock(own, { ...shown, time: '19:30', package_clock: null }).time, '19:30', 'a typed time is the venue clock')
  assert.equal(review.showDraftsFrom(ctx.manifest).find((show) => show.import_id === 'no-time').package_clock, null)

  // What is sent and what is stored: 8 PM in Chicago, whichever way it was entered.
  for (const show of [review.atVenueClock(own, draft), { ...shown, time: '20:00', package_clock: null }]) {
    const batch = review.buildBatch({ ...own, shows: [{ ...show, selected: true }] }, new Map())
    assert.deepEqual([batch.shows[0].date, batch.shows[0].time, batch.shows[0].zone], ['2027-04-10', '20:00', 'America/Chicago'])
    globalThis.importTest.venues = [{ id: VENUE, name: 'Harbor Hall', city: 'Boston', time_zone: 'America/Chicago' }]
    const supabase = (await (await import('data:text/javascript,' + encodeURIComponent(stubs['@/lib/supabase/server']))).getAuthenticatedUser()).supabase
    const prepared = await batchServer.prepareBatch(supabase, batch)
    assert.equal(prepared.ok, true, JSON.stringify(batchServer.batchSchema.safeParse(batch).error?.issues ?? prepared.error))
    assert.deepEqual([prepared.batch.payload.shows[0].date, prepared.batch.payload.shows[0].show.date_time, prepared.batch.payload.shows[0].show.time_local], ['2027-04-10', '2027-04-11T01:00:00.000Z', '20:00'])
    globalThis.importTest.venues = [{ id: VENUE, name: 'Harbor Hall', city: 'Boston', time_zone: 'America/Denver' }]
    const changed = await batchServer.prepareBatch(supabase, batch)
    assert.deepEqual([changed.ok, changed.status], [false, 409], 'a zone that changed since the review is refused, never guessed')
    globalThis.importTest.venues = [{ id: VENUE, name: 'Harbor Hall', city: 'Boston' }]
  }
})

// Bundle 05 (I2, I3): the clock of a venue is confirmed where it is unknown or something speaks against it.
const { sameClock, zoneDoubt } = await import('../../lib/venue-time-zone.ts')
test('time zones: a place that keeps another clock, or none that is known, is a doubt; two names of one clock are not', () => {
  const doubt = (city, region, country, zone) => zoneDoubt({ city, region, country }, zone)
  assert.deepEqual(doubt('Chicago', null, null, 'America/New_York'), { why: 'differs', zones: ['America/Chicago'] })
  assert.deepEqual(doubt('Smallville', 'IL', 'US', 'America/New_York'), { why: 'differs', zones: ['America/Chicago'] })
  assert.deepEqual(doubt('Smallville', 'TX', 'US', 'America/New_York'), { why: 'differs', zones: ['America/Chicago', 'America/Denver'] })
  assert.deepEqual(doubt('Smallville', 'TX', 'US', null), { why: 'differs', zones: ['America/Chicago', 'America/Denver'] }, 'no zone is Eastern, which Texas is not')
  assert.deepEqual(doubt('Smallville', null, 'GB', 'America/Chicago'), { why: 'differs', zones: ['Europe/London'] })
  for (const place of [['Smallville', null, null], ['Smallville', 'FL', 'US'], ['Smallville', null, 'US'], ['Cambridge', null, null]]) assert.deepEqual(doubt(...place, null), { why: 'unknown' }, place.join())
  for (const [city, region, country, zone] of [['Chicago', null, null, 'America/Chicago'], ['Detroit', 'MI', 'US', 'America/Detroit'], ['Boston', null, null, 'America/New_York'], ['Boston', null, null, null],
    ['El Paso', 'TX', 'US', 'America/Denver'], ['Pensacola', 'FL', 'US', 'America/Chicago'], ['Smallville', null, null, 'Europe/Oslo'], ['Montreal', 'QC', 'CA', 'America/Montreal']]) assert.equal(doubt(city, region, country, zone), null, `${city} ${zone}`)
  assert.equal(sameClock('America/Detroit', 'America/New_York'), true)
  assert.equal(sameClock('America/Phoenix', 'America/Los_Angeles'), false, 'the same in summer only')
})

test('time zones: a show waits until the clock of its venue is confirmed, and a zone that changes afterwards is asked about again', () => {
  const ctx = { ...reviewContext(), zones: undefined }
  const open = (now) => review.assessShow(now, now.shows.find(({ import_id }) => import_id === 'day-1')).issues.some(({ short, level }) => short === 'Time zone to confirm' && level === 'review')
  const venue = (patch) => ({ ...ctx, manifest: { ...ctx.manifest, venues: ctx.manifest.venues.map((one) => (one.ref === 'park' ? { ...one, ...patch } : one)) } })
  assert.deepEqual(review.zoneQuestion(ctx, 'park'), { ref: 'park', zone: 'America/New_York', existing: false, why: 'unknown', others: [] })
  assert.equal(open(ctx), true)
  assert.equal(open({ ...ctx, zones: new Map([['park', 'America/New_York']]) }), false)

  const odd = venue({ city: 'Chicago', time_zone: 'America/New_York' })
  assert.deepEqual(review.zoneQuestion(odd, 'park'), { ref: 'park', zone: 'America/New_York', existing: false, why: 'place', others: ['America/Chicago'] })
  assert.equal(open({ ...odd, zones: new Map([['park', 'America/New_York']]) }), false, 'a person may know better')
  assert.equal(open({ ...venue({ city: 'Chicago', time_zone: 'America/Los_Angeles' }), zones: new Map([['park', 'America/New_York']]) }), true, 'the answer was about another zone')
  assert.equal(open(venue({ city: 'Chicago', time_zone: 'America/Chicago' })), false)
  assert.equal(open(venue({ city: 'Chicago' })), false, 'a known city needs no question')
  assert.equal(open(venue({ city: 'Chicago', time_zone: 'CST' })), false, 'a name that is no zone is left out, and the city tells')

  // A venue of Show Tracker: a zone somebody set is a decision, but not against what the package says its times are in.
  const PARK = '0c000000-0000-4000-8000-0000000001ff'
  const linked = (row, patch = {}) => {
    const now = venue({ city: 'Chicago', ...patch })
    now.resolved = { ...now.resolved, venues: { ...now.resolved.venues, park: [{ id: PARK, name: 'Riverside Park', address: null, slug: null, reason: 'exact', ...row }] } }
    now.entities = new Map(ctx.entities).set(review.entityKey('venue', 'park'), { kind: 'venue', ref: 'park', resolution: { mode: 'existing', id: PARK }, suggestion: null, note: null })
    return review.zoneQuestion(now, 'park')
  }
  assert.equal(linked({ city: 'Chicago', time_zone: 'America/New_York' }), null)
  assert.equal(linked({ city: 'Boston', time_zone: null }), null)
  assert.deepEqual(linked({ city: 'Chicago', time_zone: null }), { ref: 'park', zone: 'America/New_York', existing: true, why: 'place', others: ['America/Chicago'] })
  assert.deepEqual(linked({ city: 'Smallville', time_zone: null }), { ref: 'park', zone: 'America/New_York', existing: true, why: 'unknown', others: [] })
  assert.deepEqual(linked({ city: 'Chicago', time_zone: 'America/Chicago' }, { time_zone: 'America/New_York' }), { ref: 'park', zone: 'America/Chicago', existing: true, why: 'package', others: ['America/New_York'] })
  assert.equal(linked({ city: 'Detroit', time_zone: 'America/Detroit' }, { time_zone: 'America/New_York' }), null)
})

// ---- Server batch preparation ---------------------------------------------------------------------------------------

function approvedBatch() {
  return {
    updates: [],
    venues: [{ key: 'harbor', id: VENUE }, { key: 'park', zones: { package: null, confirmed: 'America/New_York' }, create: { name: '  Riverside Park ', city: 'Cambridge', address: null, region: null, country: null, time_zone: null, other_names: [] } }],
    artists: [{ key: 'head', id: ARTIST }, { key: 'fresh', create: { name: 'Brand New Band', disambiguation: null, spotify_id: '0000000000000000000009', apple_music: null, soundcloud: null } }],
    groups: [{ key: 'fest', create: { name: 'Riverside Fest', type: 'festival', description: null } }],
    shows: [
      { import_id: 'one', title: ' Spring Tour ', date: '2027-04-10', time: '20:00', zone: null, venue: 'harbor', group: null, ticket_url: 'https://tickets.example.com/x', ticket_provider: null, notes: null, poster: null, photos_url: null, schedule: [], presales: [],
        lineup: [billed('head', 'The Example Headliners', 'Headliner'), billed(null, 'Local Openers', 'Local')], separate: [] },
      { import_id: 'day-1', title: 'Riverside Fest Day 1', date: '2027-06-12', time: '12:00', zone: null, venue: 'park', group: 'fest', ticket_url: null, ticket_provider: null, notes: null, poster: 'b'.repeat(64), photos_url: null, schedule: [], presales: [],
        lineup: [billed('fresh', 'Brand New Band', 'Headliner')], separate: ['pkg:one', 'pkg:one'] },
    ],
  }
}

test('batch: the server validates, normalizes and digests the approved batch; Eastern time becomes UTC', async () => {
  reset()
  const supabase = (await (await import('data:text/javascript,' + encodeURIComponent(stubs['@/lib/supabase/server']))).getAuthenticatedUser()).supabase
  const prepared = await batchServer.prepareBatch(supabase, approvedBatch())
  assert.equal(prepared.ok, true, prepared.error)
  const { payload, digest, posters: expected } = prepared.batch
  assert.match(digest, /^[0-9a-f]{64}$/)
  assert.deepEqual(expected, ['b'.repeat(64)])
  assert.equal(payload.shows[0].show.title, 'Spring Tour')
  assert.equal(payload.shows[0].show.venue, 'Harbor Hall', 'a linked venue stores its current name and city')
  assert.equal(payload.shows[0].show.date_time, '2027-04-11T00:00:00.000Z', '8 PM Eastern (daylight time) is midnight UTC')
  assert.equal(payload.shows[1].show.venue, 'Riverside Park')
  assert.deepEqual(payload.shows[1].separate, ['pkg:one'])
  assert.deepEqual([payload.artists[1].set.artist_name, payload.artists[1].set.spotify_id], ['Brand New Band', '0000000000000000000009'])
  assert.deepEqual([payload.venues[0], payload.artists[0]], [{ key: 'harbor', id: VENUE }, { key: 'head', id: ARTIST }], 'an existing record is only used')
  const again = await batchServer.prepareBatch(supabase, approvedBatch())
  assert.equal(again.batch.digest, digest, 'the same approved batch always has the same digest')

  const refusedWith = async (mutate, pattern, status = 400) => {
    const input = approvedBatch(); mutate(input)
    const result = await batchServer.prepareBatch(supabase, input)
    assert.equal(result.ok, false); assert.equal(result.status, status); assert.match(result.error, pattern)
  }
  await refusedWith((b) => { b.shows[0].rsvp = 'going' }, /not valid/)
  await refusedWith((b) => { b.shows[0].time = '25:00' }, /Spring Tour/)
  await refusedWith((b) => { b.shows[0].date = '2027-02-30' }, /real calendar date/)
  await refusedWith((b) => { b.shows[0].ticket_url = 'javascript:alert(1)' }, /Spring Tour/)
  await refusedWith((b) => { b.shows[0].venue = 'elsewhere' }, /venue is not part/)
  await refusedWith((b) => { b.shows[0].lineup[0].artist = 'ghost' }, /artist is not part/)
  await refusedWith((b) => { b.shows[1].group = 'ghost' }, /group is not part/)
  await refusedWith((b) => { b.shows[1].import_id = 'one' }, /twice/)
  await refusedWith((b) => { b.venues[0].id = '0c000000-0000-4000-8000-000000009999' }, /no longer exists/, 409)
  await refusedWith((b) => { b.shows = [] }, /no shows or too many/)
  await refusedWith((b) => { b.shows[0].poster = 'not-a-hash' }, /not valid/)
})

test('batch: the server asks for the confirmation of a time zone itself, and only for venues whose shows are added', async () => {
  reset()
  const supabase = (await (await import('data:text/javascript,' + encodeURIComponent(stubs['@/lib/supabase/server']))).getAuthenticatedUser()).supabase
  const prepare = async (change) => { const batch = approvedBatch(); change(batch); return batchServer.prepareBatch(supabase, batch) }
  const park = (create, zones) => (batch) => {
    batch.venues[1] = { key: 'park', ...(zones ? { zones } : {}), create: { ...batch.venues[1].create, ...create } }
    batch.shows[1].zone = batch.venues[1].create.time_zone
  }
  const refused = async (change) => { const { ok, status, error } = await prepare(change); assert.equal(ok, false); assert.equal(status, 400); assert.match(error, /confirm the time zone of (Riverside Park|Harbor Hall) first\. Nothing was imported\./) }
  await refused(park({}))
  await refused(park({}, { package: null, confirmed: null }))
  await refused(park({ city: 'Chicago', time_zone: 'America/New_York' }, { package: 'America/New_York', confirmed: null }))
  await refused(park({ city: 'Chicago', time_zone: 'America/New_York' }, { package: 'America/New_York', confirmed: 'America/Chicago' }))
  assert.equal((await prepare(park({ city: 'Chicago', time_zone: 'America/New_York' }, { package: 'America/New_York', confirmed: 'America/New_York' }))).ok, true)
  assert.equal((await prepare(park({ city: 'Chicago', time_zone: 'America/Chicago' }))).ok, true, 'nothing speaks against it, so nothing has to be said')
  assert.equal((await prepare((batch) => { park({})(batch); batch.shows.pop() })).ok, true, 'no show is read in it')

  const harbor = (row, zones, zone = null) => { globalThis.importTest.venues = [{ id: VENUE, name: 'Harbor Hall', region: null, country: null, ...row }]; return (batch) => { batch.venues[0] = { key: 'harbor', id: VENUE, ...(zones ? { zones } : {}) }; batch.shows[0].zone = zone } }
  await refused(harbor({ city: 'Chicago', time_zone: null }))
  await refused(harbor({ city: 'Boston', time_zone: null }, { package: 'America/Chicago', confirmed: null }))
  assert.equal((await prepare(harbor({ city: 'Boston', time_zone: null }, { package: 'America/Chicago', confirmed: 'America/New_York' }))).ok, true)
  assert.equal((await prepare(harbor({ city: 'Chicago', time_zone: 'America/New_York' }, undefined, 'America/New_York'))).ok, true, 'an administrator gave it this zone')
  globalThis.importTest.venues = [{ id: VENUE, name: 'Harbor Hall', city: 'Boston' }]
})

test('batch: new Spotify IDs are verified before the import; an unknown ID refuses it, an outage does not guess', async () => {
  const payload = () => ({ venues: [], groups: [], shows: [], updates: [], artists: [{ key: 'fresh', expected: {}, set: { artist_name: 'Brand New Band', spotify_id: '0000000000000000000009' } }, { key: 'known', id: ARTIST }] })
  const known = payload()
  assert.equal(await batchServer.verifySpotifyArtists(known, async () => ({ images: [{ url: 'https://i.scdn.co/image/abc' }] }), true), null)
  assert.equal(known.artists[0].set.image_url, 'https://i.scdn.co/image/abc')
  const notFound = Object.assign(new Error('nf'), { status: 404 })
  assert.match(await batchServer.verifySpotifyArtists(payload(), async () => { throw notFound }, true), /Spotify has no artist/)
  assert.match(await batchServer.verifySpotifyArtists(payload(), async () => { throw new Error('down') }, true), /could not be reached/)
  assert.equal(await batchServer.verifySpotifyArtists(payload(), async () => { throw notFound }, false), null, 'without credentials the IDs stay unverified, as elsewhere')
})

// ---- Posters --------------------------------------------------------------------------------------------------------------

test('posters: bytes are decoded and re-encoded within limits; disguised, oversized and animated files are refused', async () => {
  const ok = await posters.processImportPoster(new Uint8Array(await jpeg(5000, 3000)), 'image/jpeg')
  assert.equal(ok.ok, true)
  const meta = await sharp(ok.data).metadata()
  assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 4096, 2458], 'scaled to 4096 px on the long side, never enlarged')
  const small = await posters.processImportPoster(new Uint8Array(await png(300, 400)), 'image/png')
  assert.deepEqual([(await sharp(small.data).metadata()).width], [300])
  assert.equal((await posters.processImportPoster(new Uint8Array(await webp()), 'image/webp')).ok, true)

  assert.match((await posters.processImportPoster(new Uint8Array(await png()), 'image/gif')).error, /JPEG, PNG or WebP/)
  assert.match((await posters.processImportPoster(new Uint8Array(await png()), 'image/jpeg')).error, /do not match/)
  assert.match((await posters.processImportPoster(encoder.encode('<svg onload="x"/>'), 'image/png')).error, /do not match/)
  assert.match((await posters.processImportPoster(new Uint8Array(4_000_001), 'image/png')).error, /too large/)
  const truncated = (await png(400, 400)).subarray(0, 120)
  assert.equal((await posters.processImportPoster(new Uint8Array(truncated), 'image/png')).ok, false)
  const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).gif().toBuffer()
  assert.equal((await posters.processImportPoster(new Uint8Array(gif), 'image/png')).ok, false)
})

test('posters: names are per operation and content; only this operation\'s own released objects are ever deleted', async () => {
  const hash = 'c'.repeat(64)
  assert.equal(posters.importPosterPath(OP, hash, 'image/webp'), `posters/import-${OP}-cccccccccccccccc.webp`)
  const own = `${STORE}/posters/import-${OP}-cccccccccccccccc.jpg`
  assert.equal(posters.isOperationPosterUrl(own, OP), true)
  for (const url of [`${STORE}/posters/1700000000000-abc.jpg`, `${STORE}/posters/import-${'0c000000-0000-4000-8000-0000000000bb'}-cccccccccccccccc.jpg`,
    `https://evil.example.com/posters/import-${OP}-cccccccccccccccc.jpg`, `${own}?x=1`, `${STORE}/posters/import-${OP}-cccccccccccccccc.jpgx`]) {
    assert.equal(posters.isOperationPosterUrl(url, OP), false, url)
  }
  reset()
  const left = await posters.deleteReleasedPosters([own, `${STORE}/posters/1700000000000-abc.jpg`], OP)
  assert.equal(left, 1)
  assert.deepEqual(globalThis.importTest.blob, [['del', own]], 'a poster shared with existing shows is never deleted')
  reset()
  const url = await posters.storeImportPoster(`posters/import-${OP}-cccccccccccccccc.jpg`, Buffer.from('x'), 'image/jpeg')
  assert.equal(url, own)
  assert.deepEqual(globalThis.importTest.blob.map((c) => c.slice(0, 3)), [['head', `posters/import-${OP}-cccccccccccccccc.jpg`], ['put', `posters/import-${OP}-cccccccccccccccc.jpg`, false]], 'never overwrites')
  globalThis.importTest.stored = { [`posters/import-${OP}-cccccccccccccccc.jpg`]: own }
  globalThis.importTest.blob = []
  assert.equal(await posters.storeImportPoster(`posters/import-${OP}-cccccccccccccccc.jpg`, Buffer.from('x'), 'image/jpeg'), own)
  assert.deepEqual(globalThis.importTest.blob.map((c) => c[0]), ['head'], 'a retried upload reuses the stored object')
})

// ---- Routes ---------------------------------------------------------------------------------------------------------------

const post = (path, body, headers = {}) => new NextRequest(`http://localhost${path}`, {
  method: 'POST', body: body instanceof Uint8Array ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers },
})
const params = (id) => ({ params: Promise.resolve({ id }) })
const resolveBody = { venues: [{ ref: 'harbor', name: 'Harbor Hall', city: 'Boston' }], artists: [], groups: [], dates: ['2027-04-10'], presale_dates: [] }

test('routes: only a signed-in administrator reaches any import route; every answer is private', async () => {
  const calls = [
    ['resolve', () => resolveRoute.POST(post('/api/show-import/admin/resolve', resolveBody))],
    ['operations', () => operationsRoute.POST(post('/api/show-import/admin/operations', { operation_id: OP, batch: approvedBatch() }))],
    ['status', () => statusRoute.GET(new NextRequest(`http://localhost/api/show-import/admin/operations/${OP}`), params(OP))],
    ['posters', () => postersRoute.POST(post(`/api/show-import/admin/operations/${OP}/posters?sha256=${'d'.repeat(64)}`, new Uint8Array([1]), { 'content-type': 'image/png' }), params(OP))],
    ['run', () => runRoute.POST(post(`/api/show-import/admin/operations/${OP}/run`, { batch: approvedBatch() }), params(OP))],
  ]
  for (const [who, status] of [['anonymous', 401], ['member', 403]]) {
    for (const [name, call] of calls) {
      reset(who)
      const response = await call()
      assert.equal(response.status, status, `${who} ${name}`)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.deepEqual(globalThis.importTest.rpc, [], `${who} ${name} reaches no database function`)
      assert.deepEqual(globalThis.importTest.blob, [], `${who} ${name} reaches no storage`)
    }
  }
  reset()
  assert.equal((await throughBoundary(operationsRoute, post('/api/show-import/admin/operations', {}))).status, 401, 'the deployment boundary refuses a request without a session')
  for (const route of [resolveRoute, operationsRoute, postersRoute, runRoute]) {
    assert.deepEqual(Object.keys(route).filter((name) => /^(GET|PUT|PATCH|DELETE)$/.test(name)), [], 'write routes accept POST only')
  }
  assert.deepEqual(Object.keys(statusRoute).filter((name) => /^(POST|PUT|PATCH|DELETE)$/.test(name)), [], 'the status route is read only')
})

test('routes: starting an import digests the batch and reports what is stored; malformed requests are refused', async () => {
  reset()
  globalThis.importTest.answers.begin_show_import = (args) => ({ data: { status: 'pending', id: args.p_id, posters: { ['b'.repeat(64)]: 'u' } }, error: null })
  const started = await operationsRoute.POST(post('/api/show-import/admin/operations', { operation_id: OP, batch: approvedBatch() }))
  assert.equal(started.status, 200)
  assert.deepEqual(await started.json(), { status: 'pending', id: OP, uploaded: ['b'.repeat(64)], result: null })
  const [[name, args]] = globalThis.importTest.rpc
  assert.equal(name, 'begin_show_import')
  assert.deepEqual([args.p_id, args.p_show_count, args.p_posters], [OP, 2, ['b'.repeat(64)]])
  assert.match(args.p_digest, /^[0-9a-f]{64}$/)

  for (const body of [{}, { operation_id: 'nope', batch: approvedBatch() }, { operation_id: OP, batch: { ...approvedBatch(), shows: 'x' } }]) {
    reset()
    const response = await operationsRoute.POST(post('/api/show-import/admin/operations', body))
    assert.equal(response.status, 400)
    assert.deepEqual(globalThis.importTest.rpc, [])
  }
  reset()
  globalThis.importTest.answers.begin_show_import = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
  const missing = await operationsRoute.POST(post('/api/show-import/admin/operations', { operation_id: OP, batch: approvedBatch() }))
  assert.equal(missing.status, 503)
  assert.match((await missing.json()).error, /database update has not been applied/)
})

test('routes: a poster upload is checked against the operation before it is read, hashed and stored once', async () => {
  const image = new Uint8Array(await png(120, 168))
  const { createHash } = await import('node:crypto')
  const hash = createHash('sha256').update(image).digest('hex')
  const upload = (sha = hash, bytes = image, type = 'image/png') =>
    postersRoute.POST(post(`/api/show-import/admin/operations/${OP}/posters?sha256=${sha}`, bytes, { 'content-type': type }), params(OP))

  reset()
  globalThis.importTest.answers.show_import_status = { data: { status: 'pending', expected: [hash], stored: [] }, error: null }
  globalThis.importTest.answers.record_show_import_poster = { data: null, error: null }
  const stored = await upload()
  assert.equal(stored.status, 200, JSON.stringify(await stored.clone().json()))
  const path = `posters/import-${OP}-${hash.slice(0, 16)}.png`
  assert.deepEqual(globalThis.importTest.blob.map((c) => c.slice(0, 2)), [['head', path], ['put', path]])
  assert.deepEqual(globalThis.importTest.rpc.map((c) => c[0]), ['show_import_status', 'record_show_import_poster'])
  assert.equal(globalThis.importTest.rpc[1][1].p_url, `${STORE}/${path}`)

  const cases = [
    ['an unknown poster', { status: 'pending', expected: ['e'.repeat(64)], stored: [] }, () => upload(), 400],
    ['a finished import', { status: 'completed', expected: [hash], stored: [] }, () => upload(), 409],
    ['altered bytes', { status: 'pending', expected: [hash], stored: [] }, () => upload(hash, new Uint8Array([...image.slice(0, -1), 0])), 400],
    ['a disguised file', { status: 'pending', expected: [hash], stored: [] }, () => upload(hash, image, 'image/jpeg'), 400],
    ['an oversized body', { status: 'pending', expected: [hash], stored: [] }, () => upload(hash, new Uint8Array(4_000_001)), 413],
  ]
  for (const [label, state, call, status] of cases) {
    reset()
    globalThis.importTest.answers.show_import_status = { data: state, error: null }
    const response = await call()
    assert.equal(response.status, status, label)
    assert.deepEqual(globalThis.importTest.blob, [], `${label}: nothing stored`)
  }
  reset()
  assert.equal((await upload('NOT-A-HASH')).status, 400)
  assert.equal((await postersRoute.POST(post('/api/show-import/admin/operations/x/posters?sha256=' + hash, image), params('x'))).status, 400)
  assert.deepEqual(globalThis.importTest.rpc, [])
  reset()
  globalThis.importTest.answers.show_import_status = { data: null, error: { code: 'P0002', message: 'Import not found.' } }
  assert.equal((await upload()).status, 404, 'another administrator\'s operation is not found')
})

test('routes: running reports completed, failed (with cleanup of this operation\'s unused posters) or unknown (no cleanup)', async () => {
  const run = () => runRoute.POST(post(`/api/show-import/admin/operations/${OP}/run`, { batch: approvedBatch() }), params(OP))
  const result = { status: 'completed', operation: OP, shows: [], counts: { shows: 2, venues: 1, artists: 1, groups: 1, posters: 1 } }

  reset()
  globalThis.importTest.answers.run_show_package = { data: result, error: null }
  const completed = await run()
  assert.equal(completed.status, 200)
  assert.deepEqual(await completed.json(), { outcome: 'completed', result, cleanup: null })
  assert.deepEqual(globalThis.importTest.rpc.map((c) => c[0]), ['run_show_package'])
  assert.deepEqual(Object.keys(globalThis.importTest.rpc[0][1]), ['p_id', 'p_digest', 'p_batch'])

  const own = `${STORE}/posters/import-${OP}-bbbbbbbbbbbbbbbb.png`
  reset()
  globalThis.importTest.answers.run_show_package = { data: null, error: { code: 'PT409', message: 'Riverside Fest Day 1 already exists in Show Tracker. Nothing was imported.' } }
  globalThis.importTest.answers.release_show_import_posters = { data: [own], error: null }
  const failed = await run()
  assert.equal(failed.status, 409)
  assert.deepEqual(await failed.json(), { outcome: 'failed', error: 'Riverside Fest Day 1 already exists in Show Tracker. Nothing was imported.', cleanup: { deleted: 1, left: 0 } })
  assert.deepEqual(globalThis.importTest.blob, [['del', own]])

  reset()
  globalThis.importTest.answers.run_show_package = { data: null, error: { message: 'fetch failed' } }
  const unknown = await run()
  assert.equal(unknown.status, 503)
  assert.equal((await unknown.json()).outcome, 'unknown')
  assert.deepEqual(globalThis.importTest.rpc.map((c) => c[0]), ['run_show_package'], 'an unknown outcome releases nothing')
  assert.deepEqual(globalThis.importTest.blob, [])

  reset()
  globalThis.importTest.answers.run_show_package = { data: { ...result, operation: '0c000000-0000-4000-8000-0000000000cc', replayed: true }, error: null }
  globalThis.importTest.answers.release_show_import_posters = { data: [], error: null }
  const replay = await run()
  assert.equal((await replay.json()).outcome, 'completed')
  assert.deepEqual(globalThis.importTest.rpc.map((c) => c[0]), ['run_show_package', 'release_show_import_posters'], 'the same batch done elsewhere releases this operation\'s uploads')

  reset()
  const invalid = await runRoute.POST(post(`/api/show-import/admin/operations/${OP}/run`, { batch: { ...approvedBatch(), venues: 'x' } }), params(OP))
  assert.equal(invalid.status, 400)
  assert.deepEqual(globalThis.importTest.rpc, [])
})

test('routes: resolution reads existing records and shows on the package dates, under the administrator\'s session', async () => {
  reset()
  const response = await resolveRoute.POST(post('/api/show-import/admin/resolve', { ...resolveBody, dates: ['2027-04-10'], extra: 1 }))
  assert.equal(response.status, 400, 'unknown request fields are refused')
  assert.equal(routeServer.importDatabaseError({ code: '42501' }).status, 403)
  assert.equal(routeServer.importDatabaseError({ code: '23505' }).status, 409)
  assert.equal(routeServer.importDatabaseError({ code: 'XX000', message: 'secret detail' }).error, 'The import could not be completed.', 'unexpected database text is never shown')
})

test('source: no route logs request bodies or tokens, and the browser client never names the Blob token', () => {
  for (const file of ['app/api/show-import/admin/resolve/route.ts', 'app/api/show-import/admin/operations/route.ts', 'app/api/show-import/admin/operations/[id]/route.ts',
    'app/api/show-import/admin/operations/[id]/posters/route.ts', 'app/api/show-import/admin/operations/[id]/run/route.ts']) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    for (const line of source.split('\n').filter((l) => l.includes('console.'))) {
      assert.doesNotMatch(line, /body|batch|payload|token|args|data\b/i, `${file}: ${line.trim()}`)
    }
  }
  for (const file of ['lib/show-import/client.ts', 'components/show-import/BulkImport.tsx', 'components/show-import/PackageShowEditor.tsx', 'lib/show-import/editor-draft.ts', 'lib/show-import/recovery.ts']) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /BLOB_READ_WRITE_TOKEN|@vercel\/blob|server-only|\.server'/, file)
  }
  const page = readFileSync(new URL('../../app/profile/settings/admin/bulk-importer/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /await requireSettingsAdmin\('bulk-import'\)/, 'the page authorizes on the server before rendering')
})

// ---- MAINT-17B: existing-show enrichment, mixed batches, the venue directory --------------------------------------------------
// The database side of an import is in tests/db/features/show-package-database.mjs.

const SHOW_A = '0c000000-0000-4000-8000-0000000003a1'
const KNOWN = '0c000000-0000-4000-8000-000000000301'
const SECOND = '0c000000-0000-4000-8000-000000000302'
const HASH = 'a'.repeat(64)

function enrichmentFixture({ date_time = '2027-05-20T23:00:00+00:00', ticket_url = null, ticket_provider = null, poster_url = null, artists } = {}) {
  const manifest = {
    schema_version: 1, venues: [{ ref: 'v', name: 'Pier Hall', city: 'Boston' }],
    artists: [{ ref: 'known', name: 'Known Headliner' }, { ref: 'second', name: 'Second Act' }, { ref: 'fresh', name: 'Fresh Face' }, { ref: 'loose', name: 'Opener Two' }],
    shows: [],
  }
  const target = {
    id: SHOW_A, slug: 'upcoming-bill', title: 'Upcoming Bill', date: '2027-05-20', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: VENUE,
    poster_url, group_name: null,
    artists: artists ?? [{ name: 'Known Headliner', artist_id: KNOWN, billing: 'Headliner' }, { name: 'Opener Two', artist_id: null, billing: 'Support' }],
    enrichment: { date_time, series_id: null, lineup_revision: 3, ticket_url, ticket_provider },
  }
  const entity = (ref, resolution) => [review.entityKey('artist', ref), { kind: 'artist', ref, resolution, suggestion: null, note: null }]
  const entities = new Map([entity('known', { mode: 'existing', id: KNOWN }), entity('second', { mode: 'existing', id: SECOND }), entity('fresh', { mode: 'new' }), entity('loose', { mode: 'unlinked' })])
  const posters = new Map([['posters/p.png', { key: 'posters/p.png', name: 'p.png', problem: null, width: 60, height: 84, bytes: 100 }]])
  const draft = (extra = {}) => ({ import_id: 'u1', title: 'Upcoming Bill', date: '2027-05-20', time: '', venue: 'v', group: null, lineup: [], ticket_url: '', ticket_provider: '',
    notes: '', poster: null, review_flags: [], flags_checked: false, times_checked: false, separate: [], selected: true, edited: false, package_clock: null, schedule: [], presales: [], photos_url: '', ...extra })
  const ctx = { manifest, resolved: { venues: {}, artists: {}, groups: {}, shows: [target] }, entities, posters, shows: [], now: new Date('2027-01-01T12:00:00Z') }
  return { ctx, target, draft }
}
const entry = (artist, billing = 'support', rest = {}) => review.lineupDraft(artist, billing, rest)

test('enrichment: an empty ticket link or poster is a safe addition, a replacement or a mismatched pair needs a decision', () => {
  const { ctx, target, draft } = enrichmentFixture()
  const safe = enrichment.describeEnrichment(ctx, draft({ ticket_url: 'https://www.ticketmaster.com/event/1', ticket_provider: 'ticketmaster', poster: 'posters/p.png' }), target)
  assert.deepEqual(safe.proposals.map((p) => [p.kind, p.review]), [['ticket_url', false], ['ticket_provider', false], ['poster', false]])

  const filled = enrichmentFixture({ ticket_url: 'https://www.example.org/old', ticket_provider: 'dice', poster_url: `${STORE}/posters/1700000000-a.jpg` })
  const replace = enrichment.describeEnrichment(filled.ctx, filled.draft({ ticket_url: 'https://www.ticketmaster.com/event/1', ticket_provider: 'ticketmaster', poster: 'posters/p.png' }), filled.target)
  assert.ok(replace.proposals.length === 3 && replace.proposals.every((p) => p.review), 'every replacement of a stored value is an individual decision')
  assert.deepEqual(replace.proposals.map((p) => p.previous), ['https://www.example.org/old', 'dice', `${STORE}/posters/1700000000-a.jpg`])

  const same = enrichment.describeEnrichment(filled.ctx, filled.draft({ ticket_url: 'https://www.example.org/old', ticket_provider: 'dice' }), filled.target)
  assert.deepEqual(same.proposals, [], 'a value equal to the stored one is no change at all')
  const omitted = enrichment.describeEnrichment(filled.ctx, filled.draft(), filled.target)
  assert.deepEqual(omitted.proposals, [], 'omitted information proposes nothing; it never clears a stored value')

  const mismatch = enrichment.describeEnrichment(ctx, draft({ ticket_url: 'https://www.ticketmaster.com/event/1', ticket_provider: 'dice' }), target)
  assert.ok(mismatch.proposals.length === 2 && mismatch.proposals.every((p) => p.review), 'a link and provider that disagree are reviewed, not bulk approved')
  const unusable = enrichment.describeEnrichment(ctx, draft({ ticket_url: 'javascript:alert(1)', ticket_provider: 'nope' }), target)
  assert.deepEqual(unusable.proposals, [], 'an unsafe link or unknown provider is never proposed')
  const noEnrichment = enrichment.describeEnrichment(ctx, draft({ ticket_url: 'https://www.example.org/x' }), { ...target, enrichment: undefined })
  assert.deepEqual(noEnrichment, { proposals: [], artistNotes: [], past: false })
})

test('enrichment: lineup additions are append-only, upcoming only, and existing billing is kept (B-91)', () => {
  const { ctx, target, draft } = enrichmentFixture()
  const out = enrichment.describeEnrichment(ctx, draft({ lineup: [entry('second', 'support'), entry('fresh', 'local'), entry('known', 'support'), entry('loose', 'support'), entry('second', 'support')] }), target)
  const kinds = out.proposals.map((p) => [p.kind === 'artist' ? p.name : p.kind, p.review])
  assert.deepEqual(kinds, [['Second Act', false], ['Fresh Face', true]], 'a resolved support artist is safe; a new untracked identity needs an individual decision')
  assert.deepEqual(out.artistNotes.map((n) => [n.name, n.message]), [
    ['Known Headliner', 'Already billed as Headliner. Existing billing is kept.'],
    ['Opener Two', 'A billed name or identity already matches. Review the identity before adding it.'],
    ['Second Act', 'A billed name or identity already matches. Review the identity before adding it.'],
  ], 'an identity already billed keeps its billing; a colliding unlinked name is never linked or duplicated silently; a repeat in the package is noted and added once')
  const headliner = enrichment.describeEnrichment(ctx, draft({ lineup: [entry('second', 'headliner')] }), target)
  assert.equal(headliner.proposals[0].review, true, 'a newly proposed headliner or co-headliner is reviewed individually')

  const distinct = enrichmentFixture({ artists: [{ name: 'Second Act', artist_id: KNOWN, billing: 'Support' }] })
  const twin = enrichment.describeEnrichment(distinct.ctx, distinct.draft({ lineup: [entry('second', 'support')] }), distinct.target)
  assert.deepEqual([twin.proposals[0]?.distinct, twin.proposals[0]?.review], [true, true], 'a different identity under the same billed name is explicit and reviewed')

  const past = enrichmentFixture({ date_time: '2026-03-01T23:00:00+00:00' })
  const started = enrichment.describeEnrichment(past.ctx, past.draft({ lineup: [entry('second')], ticket_url: 'https://www.ticketmaster.com/event/1' }), past.target)
  assert.equal(started.past, true)
  assert.deepEqual(started.proposals.map((p) => p.kind), ['ticket_url'], 'a show that has started takes poster and ticket changes only, never lineup additions')

  const unresolved = enrichmentFixture()
  unresolved.ctx.entities.delete(review.entityKey('artist', 'second'))
  const blocked = enrichment.describeEnrichment(unresolved.ctx, unresolved.draft({ lineup: [entry('second')] }), unresolved.target)
  assert.deepEqual([blocked.proposals.length, blocked.artistNotes[0]?.message], [0, 'Resolve this artist in Matches first.'])
})

test('enrichment: an update needs the same-day show, read notes and only the ticked changes; it carries the reviewed values', () => {
  const { ctx, target, draft } = enrichmentFixture({ ticket_url: null })
  const show = draft({ ticket_url: 'https://www.ticketmaster.com/event/1', ticket_provider: 'ticketmaster', poster: 'posters/p.png', lineup: [entry('second'), entry('fresh', 'local')] })
  const all = enrichment.describeEnrichment(ctx, show, target).proposals
  const plan = (item, choice) => planShows({ ...ctx, shows: [item] }, new Map([[item.import_id, { targetId: SHOW_A, approved: [], flagsChecked: false, ...choice }]]))[0]
  assert.deepEqual([plan(show, { targetId: '0c000000-0000-4000-8000-0000000000ff' }).target, plan(show, { targetId: '0c000000-0000-4000-8000-0000000000ff' }).ready], [null, false], 'an unknown target')
  assert.equal(plan({ ...show, date: '2027-05-21' }, {}).ready, false, 'a target on another date')
  assert.equal(plan({ ...show, review_flags: ['Doors time conflicts'] }, { approved: all.map((p) => p.key) }).ready, false, 'an unread note of the package')
  assert.equal(plan({ ...show, review_flags: ['Doors time conflicts'] }, { flagsChecked: true }).ready, true)
  assert.deepEqual(plan(show, { approved: [all[0].key, all[3].key, 'ghost'] }).approved, [all[0].key, all[3].key], 'only approved, still-valid proposals survive; unknown keys are dropped')

  const full = enrichment.buildUpdate(ctx, show, target, all, new Map([['posters/p.png', HASH]]))
  assert.deepEqual(full, {
    import_id: 'u1', id: SHOW_A, date: '2027-05-20', revision: 3,
    match: { title: 'Upcoming Bill', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: VENUE, date_time: '2027-05-20T23:00:00+00:00', series_id: null }, zone: null,
    expected: { poster_url: null, ticket_url: null, ticket_provider: null },
    patch: { ticket_url: 'https://www.ticketmaster.com/event/1', ticket_provider: 'ticketmaster' }, poster: HASH,
    lineup: [billed('second', 'Second Act', 'Support', { distinct: false }), billed('fresh', 'Fresh Face', 'Local', { distinct: false })], sets: [], schedule: [], presales: [],
  })
  assert.equal(enrichment.buildUpdate(ctx, show, target, [], new Map()), null, 'nothing approved is no update')

  const imported = `${STORE}/posters/import-${OP}-${HASH}.png`
  const again = enrichmentFixture({ poster_url: imported })
  const same = enrichment.buildUpdate(again.ctx, show, again.target, enrichment.describeEnrichment(again.ctx, show, again.target).proposals.filter((p) => p.kind === 'poster'), new Map([['posters/p.png', HASH]]))
  assert.equal(same, null, 'the poster object this package already put there is recognised by its content hash: no upload, no change')
  assert.equal(enrichment.matchesImportedPoster(imported, HASH), true)
  assert.equal(enrichment.matchesImportedPoster(imported, 'b'.repeat(64)), false)
  assert.equal(enrichment.matchesImportedPoster(`${STORE}/posters/import-${OP}-${HASH.slice(0, 16)}.png`, HASH), true, 'the first half of the hash names the file as well')
  assert.equal(enrichment.matchesImportedPoster(`${STORE}/posters/1700000000-a.png`, HASH), false, 'an upload of somebody else proves nothing')
  assert.equal(enrichment.matchesImportedPoster(`https://elsewhere.example.com/posters/import-${OP}-${HASH}.png`, HASH), false, 'only the trusted store counts')
  assert.equal(enrichment.matchesImportedPoster(null, HASH), false)
})

test('review: plannedEntities includes artists that only an update adds, without duplicating created ones', () => {
  const { ctx, draft } = enrichmentFixture()
  const shows = [draft({ lineup: [entry('known')] })]
  const base = review.plannedEntities({ manifest: ctx.manifest, entities: ctx.entities }, [], [entry('second'), entry('fresh'), entry('loose'), entry('second')])
  assert.deepEqual(base.artists.map((a) => a.key), ['second', 'fresh'], 'linked and new identities are planned once; an unlinked billed name needs no record')
  assert.deepEqual(base.artists.find((a) => a.key === 'fresh').create, { name: 'Fresh Face', disambiguation: null, spotify_id: null, apple_music: null, soundcloud: null }, 'an untracked identity carries no Spotify ID')
  const combined = review.plannedEntities({ manifest: ctx.manifest, entities: ctx.entities }, shows.map((s) => ({ ...s, venue: 'v' })), [entry('known')])
  assert.equal(combined.artists.filter((a) => a.key === 'known').length, 1)
})

test('batch: update entries are validated, normalized and part of the digest; an entry that changes nothing or lacks its original values is refused', async () => {
  reset()
  const supabase = (await (await import('data:text/javascript,' + encodeURIComponent(stubs['@/lib/supabase/server']))).getAuthenticatedUser()).supabase
  const update = (extra = {}) => ({
    import_id: 'u1', id: SHOW_A, date: '2027-05-20', revision: 3,
    match: { title: 'Upcoming Bill', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: VENUE, date_time: '2027-05-20T23:00:00+00:00', series_id: null }, zone: null, sets: [], schedule: [], presales: [],
    expected: { ticket_url: null, ticket_provider: null, poster_url: null },
    patch: { ticket_url: ' https://www.ticketmaster.com/event/1 ', ticket_provider: 'ticketmaster' }, poster: HASH,
    lineup: [billed('head', '  Headliner Again ', 'Support', { distinct: false })], ...extra,
  })
  const mixed = (extra = {}, shows = []) => ({ venues: [], groups: [], artists: [{ key: 'head', id: ARTIST }], shows, updates: [update(extra)] })
  const ok = await batchServer.prepareBatch(supabase, mixed())
  assert.equal(ok.ok, true, ok.error)
  assert.equal(ok.batch.payload.updates[0].set.ticket_url, 'https://www.ticketmaster.com/event/1', 'the link is sanitized')
  assert.equal(ok.batch.payload.updates[0].lineup[0].name, 'Headliner Again')
  assert.deepEqual(ok.batch.posters, [HASH], 'an update poster is part of the operation')
  const refuse = async (extra, pattern, shows) => {
    const result = await batchServer.prepareBatch(supabase, mixed(extra, shows))
    assert.equal(result.ok, false, JSON.stringify(extra)); assert.match(result.error, pattern)
  }
  await refuse({ patch: {}, poster: null, lineup: [] }, /no changes/)
  await refuse({ expected: { poster_url: null } }, /values seen in the review are missing/)
  await refuse({ expected: { ticket_url: null, ticket_provider: null } }, /values seen in the review are missing/)
  await refuse({ patch: { ticket_url: 'javascript:alert(1)' } }, /URL|link/i)
  await refuse({ patch: { ticket_provider: 'napster' } }, /provider/)
  await refuse({ lineup: [billed('ghost', 'Ghost', 'Support')] }, /artist is not part of the import/)
  await refuse({ lineup: [billed(null, '   ', 'Support')] }, /every artist needs a name/)
  await refuse({ lineup: [billed(null, 'Odd', 'Opener')] }, /not valid/)
  await refuse({ date: '2027-02-30' }, /date is not valid/)
  await refuse({ match: { ...update().match, date_time: 'not a date' } }, /date is not valid/)
  await refuse({ id: 'not-a-uuid' }, /not valid/)
  await refuse({ extra: true }, /not valid/)
  const twice = mixed(); twice.updates.push(update({ import_id: 'u2' }))
  assert.match((await batchServer.prepareBatch(supabase, twice)).error, /twice/, 'two entries cannot update one show')
  const sharedId = mixed(); sharedId.updates[0].import_id = 'one'; sharedId.shows = approvedBatch().shows.slice(0, 1); sharedId.venues = approvedBatch().venues; sharedId.artists = approvedBatch().artists
  assert.match((await batchServer.prepareBatch(supabase, sharedId)).error, /twice/, 'an import id cannot be both a create and an update')
  assert.match((await batchServer.prepareBatch(supabase, { venues: [], groups: [], artists: [], shows: [], updates: [] })).error, /no shows or too many/)
  const other = await batchServer.prepareBatch(supabase, mixed({ revision: 4 }))
  assert.notEqual(other.batch.digest, ok.batch.digest, 'the digest covers the update fields')
})

test('routes: new shows and updates go through one operation; a refused or unanswered run is reported as such', async () => {
  const update = { import_id: 'u1', id: SHOW_A, date: '2027-05-20', revision: 3,
    match: { title: 'Upcoming Bill', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: VENUE, date_time: '2027-05-20T23:00:00+00:00', series_id: null }, zone: null, sets: [], schedule: [], presales: [],
    expected: { ticket_url: null, ticket_provider: null }, patch: { ticket_url: 'https://www.ticketmaster.com/event/1' }, poster: null, lineup: [] }
  const plan = { venues: [], groups: [], artists: [], shows: [], updates: [update] }
  reset()
  globalThis.importTest.answers.begin_show_import = (args) => ({ data: { status: 'pending', id: args.p_id, posters: {} }, error: null })
  const begun = await operationsRoute.POST(post('/api/show-import/admin/operations', { operation_id: OP, batch: plan }))
  assert.equal(begun.status, 200, JSON.stringify(await begun.clone().json()))
  assert.deepEqual(globalThis.importTest.rpc.map((c) => [c[0], c[1].p_show_count]), [['begin_show_import', 1]])
  const { p_digest } = globalThis.importTest.rpc[0][1]

  reset()
  globalThis.importTest.answers.run_show_package = { data: { status: 'completed', operation: OP, shows: [], counts: { shows: 0, venues: 0, artists: 0, groups: 0, posters: 0, updated: 1 } }, error: null }
  const ran = await runRoute.POST(post(`/api/show-import/admin/operations/${OP}/run`, { batch: plan }), params(OP))
  assert.equal(ran.status, 200)
  assert.deepEqual(globalThis.importTest.rpc.map(([name, args]) => [name, args.p_id, args.p_digest, args.p_batch.updates.length]), [['run_show_package', OP, p_digest, 1]], 'the run is the batch that was started')

  for (const [code, outcome, status] of [['PT409', 'failed', 409], [undefined, 'unknown', 503]]) {
    reset()
    globalThis.importTest.answers.run_show_package = { data: null, error: { code, message: 'x' } }
    const response = await runRoute.POST(post(`/api/show-import/admin/operations/${OP}/run`, { batch: plan }), params(OP))
    assert.equal(response.status, status)
    assert.equal((await response.json()).outcome, outcome)
    assert.deepEqual(globalThis.importTest.rpc.map((c) => c[0]), code ? ['run_show_package', 'release_show_import_posters'] : ['run_show_package'], 'without an answer nothing is cleaned up')
    assert.deepEqual(globalThis.importTest.blob, [])
  }

  // An operation that was started before version 2.2.5 names its posters with the full hash.
  assert.equal(posters.importPosterPath(OP, HASH, 'image/png', true), `posters/import-${OP}-${HASH}.png`)
  assert.equal(posters.importPosterPath(OP, HASH, 'image/png'), `posters/import-${OP}-${HASH.slice(0, 16)}.png`, 'the create-only name is unchanged')
})

test('routes: the venue directory is administrator-only, complete, sorted by the database, private and limited to public naming fields', async () => {
  const venueRoute = () => venuesRoute.GET()
  for (const [who, status] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    globalThis.importTest.venueRows = [{ id: VENUE, name: 'Harbor Hall', city: 'Boston', address: '1 Main St' }]
    const response = await venueRoute()
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(await response.text().then((t) => t.includes('Harbor')), false, `${who} receives no venue`)
  }
  reset()
  globalThis.importTest.venueRows = [
    { id: VENUE, name: 'Harbor Hall', city: 'Boston', address: '1 Main St', region: 'MA', country: 'US', time_zone: 'America/New_York' },
    { id: '0c000000-0000-4000-8000-000000000102', name: 'The Grand', city: 'Boston', address: null, region: null, country: null, time_zone: null },
  ]
  globalThis.importTest.aliasRows = [{ id: 'x1', venue_id: VENUE, alias: 'The Harbor' }]
  const response = await venueRoute()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.match(response.headers.get('content-disposition'), /attachment; filename="show-tracker-venues\.json"/)
  assert.deepEqual(await response.json(), [{ name: 'Harbor Hall', city: 'Boston', address: '1 Main St', region: 'MA', country: 'US', time_zone: 'America/New_York', other_names: ['The Harbor'] }, { name: 'The Grand', city: 'Boston' }],
    'the words of a package leave, no id, and what is not known is omitted')
  assert.ok(contract.venueSchema.safeParse({ ref: 'a', name: 'Harbor Hall', city: 'Boston', address: '1 Main St', region: 'MA', country: 'US', time_zone: 'America/New_York', other_names: ['The Harbor'] }).success, 'a line can be copied into a package as it is')
  reset()
  globalThis.importTest.readError = true
  const failed = await venueRoute()
  assert.equal(failed.status, 503, 'a failed page fails the download instead of returning an incomplete directory')
  assert.doesNotMatch(await failed.text(), /XX000/)
  const source = readFileSync(new URL('../../app/api/show-import/admin/venues/route.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /createSupabaseAdminClient|SUPABASE_SECRET_KEY/, 'the directory is read on the administrator\'s own session')
  assert.deepEqual(Object.keys(venuesRoute).filter((name) => /^(POST|PUT|PATCH|DELETE)$/.test(name)), [], 'read only')
})

test('routes: resolution returns each existing show with the values an update is checked against', async () => {
  reset()
  globalThis.importTest.showRows = [{ id: SHOW_A, slug: 'upcoming-bill', title: 'Upcoming Bill', date_time: '2027-05-20T23:00:00+00:00', time_local: '19:00', venue: 'Pier Hall', city: 'Boston',
    venue_id: VENUE, series_id: null, lineup_revision: 3, ticket_url: null, ticket_provider: null, poster_url: null, series: null,
    show_artists: [{ artist: 'Known Headliner', artist_id: KNOWN, position: 'Headliner' }, { position: 'Support' }] }]
  const response = await resolveRoute.POST(post('/api/show-import/admin/resolve', { venues: [], artists: [], groups: [], dates: ['2027-05-20', '2027-05-21'], presale_dates: [] }))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.shows[0].enrichment, { date_time: '2027-05-20T23:00:00+00:00', series_id: null, lineup_revision: 3, ticket_url: null, ticket_provider: null, zone: null, schedule: [], presales: [] })
  assert.deepEqual(body.shows[0].artists, [{ name: 'Known Headliner', artist_id: KNOWN, billing: 'Headliner', entry_id: null }], 'an entry without a name is skipped')
  assert.equal(body.shows[0].date, '2027-05-20')
  assert.equal(globalThis.importTest.filters.length, 1)
  assert.match(globalThis.importTest.filters[0][1], /^and\(date_time\.gte\..+,date_time\.lt\..+\),and\(date_time\.gte\./, 'one bounded Eastern-day range per requested date')
  assert.match(globalThis.importTest.filters[0][1], /,lifecycle_status\.eq\.postponed$/, 'and the postponed shows, whose new date the package may bring')
  reset()
  const none = await resolveRoute.POST(post('/api/show-import/admin/resolve', { venues: [], artists: [], groups: [], dates: [], presale_dates: [] }))
  assert.deepEqual((await none.json()).shows, [])
  assert.deepEqual(globalThis.importTest.filters, [])
})

test('formatter: the instructions carry the extraction policy in one readable page', () => {
  const text = instructions.aiImportInstructions()
  const must = (pattern, label) => assert.match(text, pattern, label)
  must(/Never guess\. Leave out an optional field the sources do not answer/, 'the one rule')
  must(/not to decide what Show Tracker already has/, 'matching is the review')
  must(/Several announcements of the same event make one show/, 'repeated announcements')
  must(/Never convert them/, 'times stay on the venue clock')
  must(/When only doors are given, use that time/, 'doors time when there is no other')
  must(/copy the matching venue from it as it is, including its time zone/, 'the venue list')
  must(/never by a similar name alone/, 'venue identity')
  must(/Do not look them up/, 'profiles only from the source')
  must(/A tour poster does not confirm the openers of every city/, 'tour artwork')
  must(/local only when the source says so/, 'local support')
  must(/A set after midnight has the next date/, 'sets after midnight')
  must(/Tour stops in different cities are no group/, 'groups')
  must(/never a personal one/, 'presale codes')
  assert.ok(text.length < 9_000, `short enough to be read: ${text.length} characters`)
  assert.match(contract.importJsonSchema().properties.venues.items.properties.name.description, /Established venue name/)
  assert.deepEqual(Object.keys(contract.showSchema.shape), ['import_id', 'title', 'date', 'time', 'venue', 'lineup', 'schedule', 'group', 'ticket_url', 'ticket_provider', 'presales', 'photos_url', 'notes', 'poster', 'review_flags'])
  assert.deepEqual(Object.keys(contract.lineupEntrySchema.shape), ['artist', 'billing', 'billed_name', 'set_label', 'b2b', 'starts', 'ends', 'stage'])
})
