// A request that creates something is sent again because its answer was lost: the real form helper, the real routes, and the real tables,
// rights and functions in PGlite. Exactly one record may exist afterwards, and the member gets it.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { after, before } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { memberRest } from '../helpers/database/member-rest.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'

const id = (n) => `66000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), BEN = id(1)
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const session = globalThis.repeatedRequests = { supabase: null, user: { id: ADA } }
const stubs = {
  '@/lib/active-member.server': 'export const getActiveMember = async () => globalThis.repeatedRequests',
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.repeatedRequests',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { throw Error("Unexpected admin client") }',
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' || specifier === 'next/headers' ? `${specifier}.js` : specifier, context)
  },
})
const route = (path) => import(`../../app/api/${path}/route.ts`)
const { fetchNew } = await import('../../lib/create-once.ts')
const { NextRequest } = await import('next/server')
const routes = {
  '/api/shows': [await route('shows')], '/api/series': [await route('series')], '/api/venues': [await route('venues')], '/api/merch': [await route('merch')],
  '/api/companion/checklist': [await route('companion/checklist')],
}

let db
const count = async (table, where = 'true') => (await db.query(`select count(*)::int n from ${table} where ${where}`)).rows[0].n

/** The network between the form and the routes. `lose` drops that many answers after the route has done its work. */
let lose = 0
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const [handler, params] = routes[url]
  const response = await handler.POST(new NextRequest(`http://localhost${url}`, init), { params: Promise.resolve(params ?? {}) })
  if (lose > 0) { lose--; throw new TypeError('Failed to fetch') }
  return response
}
const post = (url, body) => fetchNew(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
const again = async (url, body) => {
  lose = 1
  await assert.rejects(post(url, body), TypeError)
  const response = await post(url, body)
  return [response.status, await response.json()]
}

before(async () => {
  db = await buildV2Target()
  await seedMembers(db, [{ id: ADA, email: 'rr-a@example.test', name: 'Ada' }, { id: BEN, email: 'rr-b@example.test', name: 'Ben' }], [ADA])
  session.supabase = await memberRest(db, ADA)
})
after(async () => { globalThis.fetch = realFetch; await db.close() })

const show = { title: 'Once Only', date_local: '2027-06-01', time_local: '20:00', city: 'Boston', venue: 'Hall', ticket_provider: '', show_artists: [{ name: 'Act', position: 'Headliner' }] }

test('Add Show: the second request is answered with the first show, and nobody is told twice', async () => {
  const presale = { type: 'artist', startsLocal: '2027-05-01T10:00', timeZone: 'America/New_York', provider: 'AXS', link: null, code: null }
  const [status, saved] = await again('/api/shows', { ...show, presale })
  assert.equal(status, 200)
  assert.deepEqual([saved.title, saved.show_artists.length], ['Once Only', 1])
  assert.equal(await count('shows', "title = 'Once Only'"), 1)
  assert.deepEqual([await count('presales'), await count('presale_deliveries'), await count('show_lineup')], [1, 2, 1])
  // Adding it once more on purpose is a new show, and so is a changed one.
  assert.notEqual((await (await post('/api/shows', { ...show, presale: undefined })).json()).id, saved.id)
  assert.equal((await post('/api/shows', { ...show, title: 'Another' })).status, 200)
  assert.equal(await count('shows'), 3)
})

test('Copying a show, a new group, venue, item, reminder and festival entry: one each', async () => {
  const original = (await db.query("select id from shows where title = 'Another'")).rows[0].id
  routes['/api/shows/x/duplicate'] = [await route('shows/[id]/duplicate'), { id: original }]
  assert.equal((await again('/api/shows/x/duplicate'))[1].title, 'Another')
  assert.equal(await count('shows', "title = 'Another'"), 2)

  const [groupStatus, { series }] = await again('/api/series', { name: 'Tour', type: 'festival' })
  assert.deepEqual([groupStatus, series.name, await count('show_series')], [201, 'Tour', 1])
  const [, { venue }] = await again('/api/venues', { name: 'New Hall', city: 'Boston', address: null })
  assert.deepEqual([venue.name, await count('venues')], ['New Hall', 1])
  const [, reminder] = await again('/api/companion/checklist', { target: { show_id: original }, label: 'Earplugs' })
  assert.deepEqual([reminder.item.label, await count('companion_checklist_items')], ['Earplugs', 1])
  routes['/api/series/x/festival/info'] = [await route('series/[id]/festival/info'), { id: series.id }]
  assert.equal((await again('/api/series/x/festival/info', { kind: 'announcement', title: 'Gates at noon', body: null, url: null }))[1].title, 'Gates at noon')
  assert.equal(await count('festival_info_items'), 1)
})

test('A new item whose pictures failed says so, and trying again adds the pictures to that item', async () => {
  const picture = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/merch/a.png'
  const item = { name: 'Shirt', artist_name: 'Act', category: 'shirt', quantity: '1', condition: 'new', image_urls: [picture] }
  assert.deepEqual([(await again('/api/merch', item))[1].name, await count('merch_items'), await count('merch_item_images')], ['Shirt', 1, 1])
  await db.exec('revoke insert on merch_item_images from authenticated; revoke insert (merch_item_id, image_url, display_order) on merch_item_images from authenticated')
  const refused = await post('/api/merch', { ...item, name: 'Poster' })
  assert.deepEqual([refused.status, (await refused.json()).error], [500, 'The item was added, but its pictures were not. Try again to add them.'])
  await db.exec('grant insert (merch_item_id, image_url, display_order) on merch_item_images to authenticated')
  assert.equal((await post('/api/merch', { ...item, name: 'Poster' })).status, 200)
  assert.deepEqual([await count('merch_items', "name = 'Poster'"), await count('merch_item_images')], [1, 2])
})

test('A key leads only to records of the same account, and nobody can choose an id', async () => {
  const key = '66000000-0000-4000-8000-00000000beef'
  const add = async (who, name) => {
    const [supabase, user] = [session.supabase, session.user]
    if (who !== ADA) Object.assign(session, { supabase: await memberRest(db, who), user: { id: who } })
    const response = await routes['/api/merch'][0].POST(new NextRequest('http://localhost/api/merch', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ name, artist_name: 'Act', category: 'shirt', quantity: '1' }),
    }))
    Object.assign(session, { supabase, user })
    return response.json()
  }
  const [mine, theirs, mineAgain] = [await add(ADA, 'Mine'), await add(BEN, 'Theirs'), await add(ADA, 'Changed')]
  assert.deepEqual([mine.name, theirs.name, mineAgain.name], ['Mine', 'Theirs', 'Mine'])
  assert.equal(new Set([mine.id, theirs.id, key]).size, 3)
  assert.match(mine.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  for (const table of ['shows', 'show_series', 'venues', 'merch_items', 'festival_info_items', 'companion_checklist_items']) {
    assert.equal((await session.supabase.from(table).insert({ id: key })).error?.code, '42501', table)
  }
})
