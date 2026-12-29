// The Journal's photo store does not answer, answers too late, or loses its answer: every request ends within its limit, the unfinished card stays
// on the device, no photo is stored twice, and the tidying never takes a photo that a card has. The real functions of the database (PGlite, with a
// stand-in for Supabase's storage tables), the real client library, and the application's own code on both sides. Synthetic data only.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import test, { after, before, beforeEach } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'
import { JOURNAL_STORAGE_STUBS } from '../db/features/journal-database.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'
import { installDir } from '../helpers/database/migration-source.mjs'
import { emptyPlatform } from '../helpers/database/v2-target.mjs'

registerHooks({ resolve: (specifier, context, next) => (specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)) })
const { limitedFetch, PHOTO_STORE_LIMIT_MS } = await import('../../lib/supabase/database-limit.ts')
const { photoAddresses, sendPhoto } = await import('../../lib/journal/server/photos.server.ts')
const { tidyJournalFiles } = await import('../../lib/journal/server/tidying.server.ts')
const { saveDraft } = await import('../../lib/journal/save.ts')
const { JournalError } = await import('../../lib/journal/client.ts')

const id = (n) => `78000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MIA = id(1), BASE = 'https://store.show-tracker.invalid'
let db, member, service, number = 100
const next = () => id(++number)

/** The store. `mood`: how it treats the next request; afterwards it is well again. */
const store = { mood: 'well', asked: [], late: null }
async function answer(method, path, body, user) {
  if (method === 'POST' && path.startsWith('/storage/v1/object/journal/')) {
    const name = path.split('/').at(-1)
    const { rows } = await db.query(`insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('journal', $1, $2, $3, $4) on conflict do nothing returning name`, [name, user, user, JSON.stringify({ size: body.size ?? body.byteLength })])
    return rows.length ? Response.json({ Id: next(), Key: `journal/${name}` }) : Response.json({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, { status: 400 })
  }
  if (method === 'DELETE') {
    const names = JSON.parse(body).prefixes
    return Response.json((await db.query(`delete from storage.objects where bucket_id = 'journal' and name = any ($1) returning name`, [names])).rows)
  }
  return Response.json(JSON.parse(body).paths.map((path) => ({ error: null, path, signedURL: `/object/sign/journal/${path}?token=x` })))
}
const realFetch = globalThis.fetch
globalThis.fetch = (url, init) => {
  const { pathname } = new URL(url), work = () => answer(init.method, pathname, init.body, MIA), mood = store.mood
  store.asked.push([init.method, pathname.split('/').slice(3, 5).join('/'), init.body])
  store.mood = 'well'
  if (mood === 'well') return work()
  const never = new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
  if (mood === 'loses the answer') return work().then(() => never)
  if (mood === 'arrives late') store.late = work // the store got all of it, and writes it down after everybody has left
  return never
}

before(async () => {
  db = await emptyPlatform()
  await db.exec(JOURNAL_STORAGE_STUBS)
  const dir = installDir()
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) await db.exec(readFileSync(join(dir, file), 'utf8'))
  await seedMembers(db, [{ id: MIA, email: 'mia@example.test', name: 'Mia' }], [MIA])
  await db.exec("update private.feature_settings set enabled = true where feature = 'journal'").catch(() => {})
  const { storage } = createClient(BASE, 'fixture-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: limitedFetch } })
  const rpc = (role, user) => async (name, args) => {
    try {
      const { rows } = await db.transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [user ?? '', JSON.stringify({ sub: user, role })])
        await tx.exec(`set local role ${role}`)
        return tx.query(`select public.${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(', ')}) as answer`, Object.values(args))
      })
      return { data: rows[0].answer, error: null }
    } catch (error) { return { data: null, error } }
  }
  member = { storage, rpc: rpc('authenticated', MIA) }
  service = { storage, rpc: rpc('service_role', null) }
})
after(async () => { globalThis.fetch = realFetch; await db.close() })
beforeEach((t) => {
  // The limit is shortened, not taken away.
  const real = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms) => { assert.equal(ms, PHOTO_STORE_LIMIT_MS); return real(30) })
  t.mock.method(console, 'error', () => {})
  const alive = setInterval(() => {}, 1000)
  t.after(() => clearInterval(alive))
  Object.assign(store, { mood: 'well', asked: [], late: null })
})

const photo = (more = {}) => ({ id: next(), cardId: next(), kind: 'photo', bytes: new Uint8Array(500), ...more })
const files = async () => (await db.query("select name from storage.objects where bucket_id = 'journal' order by name")).rows.map(({ name }) => name)
const rows = async (which) => (await db.query('select file || \'.jpg\' as name, arrived, card_id from public.journal_photos where id = $1', [which])).rows

test('the limit is shorter than the page waits, and long enough for a photo', () => {
  const client = readFileSync(new URL('../../lib/journal/client.ts', import.meta.url), 'utf8')
  for (const [, ms] of client.matchAll(/TIMEOUT_MS = ([\d_]+)/g)) assert.ok(PHOTO_STORE_LIMIT_MS < Number(ms.replaceAll('_', '')))
  assert.ok(PHOTO_STORE_LIMIT_MS >= 15_000)
})

test('a photo the store never answers for fails within the limit; sent again it is stored once', async () => {
  const one = photo(), before = (await files()).length
  store.mood = 'silent'
  await assert.rejects(sendPhoto(member, one), /did not arrive/)
  assert.equal((await files()).length, before)
  assert.deepEqual((await rows(one.id)).map(({ arrived }) => arrived), [false], 'its place is kept')
  assert.deepEqual(await sendPhoto(member, one), { bytes: 500 })
  assert.deepEqual([(await files()).length, (await rows(one.id))[0].arrived], [before + 1, true])
})

test('the store has the photo but its answer is lost: it counts as sent, at once', async () => {
  const one = photo(), before = (await files()).length
  store.mood = 'loses the answer'
  assert.deepEqual(await sendPhoto(member, one), { bytes: 500 })
  assert.equal((await files()).length, before + 1)
})

test('a photo that arrives after it was given up on is found when it is sent again, and is not stored twice', async () => {
  const one = photo(), before = (await files()).length
  store.mood = 'arrives late'
  await assert.rejects(sendPhoto(member, one), /did not arrive/)
  await store.late()
  assert.deepEqual(await sendPhoto(member, one), { bytes: 500 })
  assert.deepEqual([(await files()).length, (await rows(one.id)).length], [before + 1, 1])
})

test('a card whose photos meet an outage keeps its whole draft on the device; Done again sends what is missing, once', async () => {
  const [first, second, cardId, start] = [next(), next(), next(), (await files()).length]
  const held = new Map([first, second].map((key) => [key, { bytes: new ArrayBuffer(400), w: 4, h: 3 }]))
  const piece = (key) => ({ id: `on-${key}`, kind: 'photo', x: 1, y: 1, w: 1, h: 1, rot: 0, photo: key, zoom: 1, px: 0.5, py: 0.5 })
  const draft = { cardId, showId: null, baseRevision: 0, facts: {}, layout: { format: 1, design: null, colors: [], pieces: [first, second].map(piece) }, notes: 'Words', photos: [first, second], sent: [], change: 1, updatedAt: '2026-12-05T10:00:00Z' }
  let onDevice = null, dropped = 0, saves = 0, sent = 0
  const api = {
    // As the route and the browser's client do: whatever the store does wrong is "failed" to the page.
    async sendPhoto({ photoId, kind, bytes }) {
      if (++sent === 2) store.mood = 'arrives late'
      const result = await sendPhoto(member, { id: photoId, cardId, kind, bytes: new Uint8Array(bytes) }).catch(() => { throw new JournalError('failed') })
      if ('code' in result) throw new JournalError(result.code)
    },
    async save({ saveId, photoIds }) { saves += 1; return { saveId, cardId, revision: 1, photoIds } },
    saved: async () => null,
  }
  const tools = { api, photos: held, preview: async () => new ArrayBuffer(300), keep: async (next) => { onDevice = next }, drop: async () => { dropped += 1 }, newId: next }
  const outcome = await saveDraft(draft, tools)
  assert.deepEqual([outcome.state, outcome.why, dropped, saves], ['kept', 'failed', 0, 0])
  assert.deepEqual([onDevice.photos, onDevice.sent, onDevice.notes, held.size], [[first, second], [first], 'Words', 2], 'everything is still here')
  await store.late()
  const again = await saveDraft(outcome.draft, tools)
  assert.deepEqual([again.state, dropped, saves, (await files()).length - start], ['saved', 1, 1, 3], 'two photos and the small picture')
})

test('addresses that never come fail within the limit', async () => {
  store.mood = 'silent'
  await assert.rejects(photoAddresses(member, [next()]), { message: /did not answer in time/ })
})

test('the tidying deletes only files no photo has, also when the store does not answer and is asked again', async () => {
  const [keep, gone] = [photo(), photo()]
  await sendPhoto(member, keep); await sendPhoto(member, gone)
  const [kept] = await rows(keep.id), [left] = await rows(gone.id)
  // The first belongs to a saved card; the second was sent for a card that was never saved, two days ago.
  await db.query("insert into public.journal_cards (id, user_id, facts, layout, last_save) values ($1, $2, '{}', '{}', $3)", [keep.cardId, MIA, next()])
  await db.query('update public.journal_photos set card_id = $2 where id = $1', [keep.id, keep.cardId])
  await db.query("update public.journal_photos set created_at = now() - interval '2 days' where id = any ($1)", [[keep.id, gone.id]])
  assert.deepEqual(await tidyJournalFiles(service), { deleted: 0 }, 'it is listed now and goes a day later')
  const due = () => db.query("update private.journal_file_removals set due_at = now() - interval '1 minute', taken_at = null")
  for (const mood of ['silent', 'loses the answer']) {
    await due()
    store.mood = mood
    await assert.rejects(tidyJournalFiles(service), /Could not delete the files/, mood)
    assert.equal((await db.query('select tidy_failures as n from private.journal_settings')).rows[0].n > 0, true, 'an administrator sees it')
    assert.ok((await files()).includes(kept.name), mood)
    assert.equal((await db.query('select count(*)::int as n from private.journal_file_removals where file || \'.jpg\' = $1', [left.name])).rows[0].n, 1, 'it stays on the list')
  }
  await due()
  await tidyJournalFiles(service)
  assert.equal((await db.query('select count(*)::int as n from private.journal_file_removals')).rows[0].n, 0)
  assert.deepEqual([(await files()).includes(kept.name), (await files()).includes(left.name), (await rows(keep.id)).length], [true, false, 1])
  assert.ok(store.asked.filter(([method]) => method === 'DELETE').every(([, , body]) => !body.includes(kept.name)), 'no run ever asked for the photo of a card')
})
