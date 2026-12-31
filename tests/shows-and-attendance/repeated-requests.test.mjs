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
  const response = await handler[init.method](new NextRequest(`http://localhost${url}`, init), { params: Promise.resolve(params ?? {}) })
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

test('The same new item sent twice at once is one item with each picture once; two items that share a picture both keep it', async () => {
  const real = session.supabase
  const url = (name) => `https://dorosdstv5ifoevu.public.blob.vercel-storage.com/merch/${name}.png`
  // Every request finds the new item without pictures, and only then may the first of them add its own.
  const meet = (requests) => {
    let arrive
    const all = new Promise((resolve) => { arrive = () => { if (--requests === 0) resolve() } })
    session.supabase = { from: (table) => table !== 'merch_item_images' ? real.from(table) : {
      insert: (rows) => { arrive(); return all.then(() => real.from(table).insert(rows)) },
      select: (...columns) => real.from(table).select(...columns),
      delete: () => real.from(table).delete(),
    } }
  }
  const send = async (key, name, pictures) => {
    const response = await routes['/api/merch'][0].POST(new NextRequest('http://localhost/api/merch', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ name, artist_name: 'Act', category: 'shirt', quantity: '1', image_urls: pictures }) }))
    return [response.status, (await response.json()).id]
  }
  const pictures = async (item) => (await db.query('select image_url from merch_item_images where merch_item_id = $1 order by display_order', [item])).rows.map((row) => row.image_url)
  try {
    const wanted = [url('front'), url('back'), url('front')]
    meet(3)
    const answers = await Promise.all([1, 2, 3].map(() => send(id(0xa1), 'Twice', wanted)))
    assert.deepEqual(answers, [1, 2, 3].map(() => [200, answers[0][1]]))
    assert.deepEqual([await count('merch_items', "name = 'Twice'"), await pictures(answers[0][1])], [1, wanted])

    meet(2)
    const [[, one], [, other]] = await Promise.all([send(id(0xa2), 'Shirt A', [url('front')]), send(id(0xa3), 'Shirt B', [url('front')])])
    assert.notEqual(one, other)
    assert.deepEqual([await pictures(one), await pictures(other)], [[url('front')], [url('front')]])
    assert.equal(await count('private.unused_pictures'), 0, 'a picture that is still used is not listed for the clean-up')
  } finally { session.supabase = real }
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
  for (const table of ['shows', 'show_series', 'venues', 'merch_items', 'festival_info_items', 'companion_checklist_items', 'presales']) {
    assert.equal((await session.supabase.from(table).insert({ id: key })).error?.code, '42501', table)
  }
})

// Saving a change again has always been safe: the database refuses what no longer starts from what was loaded. It must not say then that somebody
// else changed something, when the first request did.
const put = (url, body) => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const putAgain = async (url, body) => {
  lose = 1
  await assert.rejects(put(url, body), TypeError)
  const response = await put(url, body)
  return [response.status, await response.json()]
}

test('Edit Show saved again after a lost answer is saved: artists, their order, set times', async () => {
  const added = await (await post('/api/shows', { ...show, title: 'Edited Twice' })).json()
  const url = '/api/shows/edited'
  routes[url] = [await route('shows/[id]'), { id: added.id }]
  const edit = { title: 'Edited Twice', date_local: show.date_local, time_local: show.time_local, city: 'Boston', venue: 'Hall' }
  const now = async () => (await db.query('select show_artists, lineup_revision, notes from shows where id = $1', [added.id])).rows[0]
  const sets = async () => (await db.query(`select id, entry_id, starts_at, ends_at from show_schedule_items where show_id = $1 order by starts_at`, [added.id])).rows
  const was = (set) => ({ starts_at: set.starts_at.toISOString(), ends_at: set.ends_at?.toISOString() ?? null })
  const time = { slot: 1, entry_id: null, item_id: null, was: null, start: '21:00', end: '22:00' }

  let stored = await now()
  const lineup = [...stored.show_artists, { artist: 'Second', position: 'Support' }]
  const [status] = await putAgain(url, { ...edit, show_artists: lineup, lineup_revision: stored.lineup_revision, set_times: [time], notes: 'Doors at seven' })
  assert.equal(status, 200)
  const [set, ...more] = await sets()
  stored = await now()
  assert.deepEqual([more.length, stored.show_artists.length, set.entry_id, stored.notes], [0, 2, stored.show_artists[1].entry_id, 'Doors at seven'])

  const swapped = { ...edit, show_artists: [...stored.show_artists].reverse(), lineup_revision: stored.lineup_revision }
  assert.equal((await putAgain(url, swapped))[0], 200)
  const revision = (await now()).lineup_revision
  assert.equal(revision, stored.lineup_revision + 1, 'one change')

  const entry = set.entry_id, moved = { ...edit, set_times: [{ slot: 0, entry_id: entry, item_id: set.id, was: was(set), start: '21:30', end: '' }] }
  assert.equal((await putAgain(url, moved))[0], 200)
  const [later] = await sets()
  assert.deepEqual([later.starts_at.toISOString().slice(11, 16), later.ends_at], ['01:30', null])
  const removed = { ...edit, set_times: [{ slot: 0, entry_id: entry, item_id: later.id, was: was(later), start: '', end: '' }] }
  assert.equal((await putAgain(url, removed))[0], 200)
  assert.equal((await sets()).length, 0)

  // A real conflict is still one: somebody else gave that set another time, or changed the lineup, meanwhile.
  assert.equal((await put(url, { ...edit, set_times: [{ ...time, slot: 0, entry_id: entry }] })).status, 200)
  const [theirs] = await sets()
  await db.query("update show_schedule_items set starts_at = starts_at + interval '5 minutes' where id = $1", [theirs.id])
  for (const mine of [{ start: '21:00', end: '22:00' }, { start: '23:00', end: '' }, { start: '', end: '' }]) {
    const refused = await put(url, { ...edit, set_times: [{ slot: 0, entry_id: entry, item_id: theirs.id, was: was(theirs), ...mine }] })
    assert.deepEqual([refused.status, (await refused.json()).reason], [409, 'set_times'], JSON.stringify(mine))
  }
  const refused = await put(url, { ...edit, show_artists: lineup, lineup_revision: stored.lineup_revision })
  assert.deepEqual([refused.status, (await refused.json()).reason], [409, 'lineup'])
})

test('A presale is added and announced once, from its own dialog and from Edit Show', async () => {
  const added = await (await post('/api/shows', { ...show, title: 'Presold' })).json()
  const presale = { type: 'venue', startsLocal: '2027-05-02T10:00', timeZone: 'America/New_York', provider: 'AXS', link: null, code: null }
  const rows = async () => [await count('presales', `show_id = '${added.id}'`), await count('presale_deliveries', `presale_id in (select id from presales where show_id = '${added.id}')`)]
  routes['/api/shows/presales'] = [await route('shows/[id]/presales'), { id: added.id }]
  assert.equal((await again('/api/shows/presales', presale))[0], 201)
  assert.deepEqual(await rows(), [1, 2])

  const url = '/api/shows/presold'
  routes[url] = [await route('shows/[id]'), { id: added.id }]
  const edit = () => fetchNew(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Presold', date_local: show.date_local, time_local: show.time_local,
    city: 'Boston', venue: 'Hall', notes: 'Two presales', presale: { ...presale, type: 'artist' }, set_times: [{ slot: 0, entry_id: added.show_artists[0].entry_id, item_id: null, was: null, start: '20:30', end: '' }] }) })
  lose = 1
  await assert.rejects(edit(), TypeError)
  const response = await edit()
  assert.deepEqual([response.status, (await response.json()).notes], [200, 'Two presales'])
  assert.deepEqual([...await rows(), await count('show_schedule_items', `show_id = '${added.id}'`)], [2, 4, 1])
})

test('Expenses saved again after a lost answer are saved once; changed somewhere else, they are refused as before', async () => {
  const added = await (await post('/api/shows', { ...show, title: 'Spent' })).json()
  const { series } = await (await post('/api/series', { name: 'Fest', type: 'festival' })).json()
  routes['/api/costs/show'] = [await route('shows/[id]/costs'), { id: added.id }]
  routes['/api/costs/festival'] = [await route('series/[id]/costs'), { id: series.id }]
  for (const [url, table] of [['/api/costs/show', 'show_costs'], ['/api/costs/festival', 'festival_costs']]) {
    const loaded = (costs) => costs.map(({ id: cost, updated_at }) => ({ id: cost, updated_at }))
    const taxi = { category: 'rideshare', amount_minor: 1200, note: ' to the hall ' }
    const [status, first] = await putAgain(url, { expected: [], inserts: [taxi, taxi, { category: 'ticket', amount_minor: 5000, note: '' }] })
    assert.deepEqual([status, first.length, await count(table)], [200, 3, 3], url)
    const [kept, edited, dropped] = first
    const change = { expected: loaded(first), inserts: [{ category: 'other', amount_minor: 300, note: null }], updates: [{ id: edited.id, category: 'parking', amount_minor: 900, note: 'lot' }], deletes: [dropped.id] }
    const [again, second] = await putAgain(url, change)
    assert.deepEqual([again, second.map((cost) => cost.amount_minor)], [200, [1200, 900, 300]], url)

    // Another tab changes something the save leaves alone, or what it edits, or adds an expense.
    const undo = `update ${table} set amount_minor = $2, note = $3 where id = $1`
    for (const [changed, amount, note] of [[kept.id, 1200, 'by taxi'], [edited.id, 901, 'lot']]) {
      await db.query(undo, [changed, amount, note])
      const refused = await put(url, change)
      assert.deepEqual([refused.status, (await refused.json()).stale], [409, true], url)
    }
    const fresh = await (await routes[url][0].GET(new NextRequest(`http://localhost${url}`), { params: Promise.resolve(routes[url][1]) })).json()
    assert.equal((await put(url, { expected: loaded(fresh), inserts: [taxi] })).status, 200)
    assert.equal((await put(url, change)).status, 409, url)
    assert.equal(await count(table), 4)
  }
})
