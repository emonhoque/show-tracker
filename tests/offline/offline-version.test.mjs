// The one question that stands for the whole offline copy (public.offline_copy_version, DR-474 (5)): equal answers must mean an equal copy. The real
// reader (lib/offline/snapshot.server.ts) and the real function run side by side on the real schema with a member's own rights, and everything
// the reader could notice is changed: each column of each table it touches, each row, the clock, the features and who may be seen.
// A new table or column in the copy that the function does not know fails here.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { after, before } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { dbSession } from '../helpers/database/db-session.mjs'
import { pgliteApi } from '../helpers/database/pglite-api.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'

registerHooks({ resolve: (specifier, context, next) => stubResolution({ 'server-only': '' }, specifier) ?? next(specifier, context) })
const { buildOfflineSnapshot, readOfflineVersion } = await import('../../lib/offline/snapshot.server.ts')

const id = (kind, n) => `27550${kind}00-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ANN, BEN, CAL] = [1, 2, 3].map((n) => id(0, n))
const [NIGHT, DAY_ONE, DAY_TWO, NEXT_EDITION, LAST_YEAR, FAR, BENS] = [1, 2, 3, 4, 5, 6, 7].map((n) => id(1, n))
const FESTIVAL = id(2, 1)
const NOW = new Date('2027-06-10T15:00:00.000Z')
const at = (hours) => new Date(NOW.getTime() + hours * 3_600_000).toISOString()

let db, s, api
before(async () => {
  db = await buildV2Target()
  s = dbSession(db)
  const run = (sql, values) => db.query(sql, values)
  await seedMembers(db, [[ANN, 'Ann'], [BEN, 'Ben'], [CAL, 'Cal']].map(([member, name]) => ({ id: member, email: `${name}@example.test`.toLowerCase(), name })), [CAL])
  for (const n of [1, 2]) await run('insert into artists(id, artist_name, spotify_id, spotify_url, image_url) values ($1, $2, $3, $4, $5)',
    [id(3, n), `Artist ${n}`, `${'A'.repeat(21)}${n}`, `https://open.spotify.com/artist/${'A'.repeat(21)}${n}`, `https://i.scdn.co/image/${n}`])
  await run("insert into show_series(id, name, type, description) values ($1, 'Synthetic Fields', 'festival', 'Two days outside')", [FESTIVAL])
  await run("insert into venues(id, name, city, address) values ($1, 'Hall One', 'Boston', '1 Main Street')", [id(5, 1)])
  const lineup = JSON.stringify([1, 2].map((n) => ({ artist: `Artist ${n}`, position: n === 1 ? 'Headliner' : 'Support', artist_id: id(3, n), spotify_id: `${'A'.repeat(21)}${n}` })))
  for (const [show, title, hours, series] of [[NIGHT, 'One Night', 30, null], [DAY_ONE, 'First Day', 200, FESTIVAL], [DAY_TWO, 'Second Day', 224, FESTIVAL],
    [NEXT_EDITION, 'Again Two Weeks Later', 536, FESTIVAL], [LAST_YEAR, 'A Year Before', 200 - 8760, FESTIVAL], [FAR, 'Not Yet Near', 800, null], [BENS, 'Only Ben', 50, null]]) {
    await run("insert into shows(id, title, date_time, time_local, venue, city, series_id, notes, show_artists, venue_id) values ($1, $2, $3, '20:00', 'Hall One', 'Boston', $4, 'By the door', $5, $6)", [show, title, at(hours), series, lineup, id(5, 1)])
    await run("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show, BEN])
    if (show !== BENS && show !== DAY_TWO) await run("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show, ANN])
    if (show !== NIGHT && show !== DAY_ONE) continue // what belongs to a show is tried on two of them
    await run("insert into show_lineup(show_id, slot, billed_name, billing, artist_id) values ($1, 0, 'Artist 1', 'Headliner', $2)", [show, id(3, show === NIGHT ? 1 : 2)])
    await run("insert into show_schedule_items(id, show_id, kind, label, stage, starts_at, ends_at) values ($1, $2, 'set', 'Artist 1', 'Main', $3, $4)", [show.replace('27550100', '27550400'), show, at(hours + 1), at(hours + 2)])
    await run('insert into companion_set_picks(user_id, item_id) values ($1, $3), ($2, $3)', [ANN, BEN, show.replace('27550100', '27550400')])
    await run("insert into show_companion(show_id, details) values ($1, 'No large bags')", [show])
    await run("insert into show_ticket_status(show_id, user_id, status) values ($1, $2, 'secured'), ($1, $3, 'not_yet')", [show, ANN, BEN])
    await run("insert into show_ticket_private(show_id, user_id, question_state, access_method) values ($1, $2, 'answered', 'email'), ($1, $3, 'answered', 'email')", [show, ANN, BEN])
    await run("insert into companion_checklist_items(user_id, show_id, label) values ($1, $3, 'Charge the battery'), ($2, $3, 'Bring cash')", [ANN, BEN, show])
    await run('insert into rsvp_guests(show_id, user_id, guests) values ($1, $2, 2)', [show, BEN])
  }
  await run("insert into rsvps(show_id, name, status) values ($1, 'Old Ben', 'maybe'), ($1, 'Somebody', 'maybe')", [NIGHT])
  await run("insert into legacy_identities(legacy_name, user_id, claimed_at) values ('Old Ben', $1, now())", [BEN])
  await run("insert into festival_info_items(series_id, kind, title, body, url) values ($1, 'map', 'The site', 'North gate', 'https://example.test/map')", [FESTIVAL])
  await run("insert into festival_branding(series_id, accent) values ($1, '#336699')", [FESTIVAL])
  await run('insert into show_schedule_edits(show_id, edited_by, edited_at) values ($1, $2, now()) on conflict (show_id) do update set edited_by = excluded.edited_by', [NIGHT, BEN])
  api = pgliteApi(db, { cap: 1000 })
})
after(async () => { await api.idle(); await db.close() })

/** A client for one request, as the route has: what it asked once is remembered only there. */
const as = (member) => api.client('authenticated', member)
async function copyOf(member = ANN, now = NOW) {
  return JSON.stringify({ ...await buildOfflineSnapshot(as(member), member, now), generatedAt: null })
}
/** The bare answer of the database: readOfflineVersion adds the member, the build and the day, which would hide what it misses. */
async function answerOf(member = ANN, now = NOW) {
  const client = as(member)
  let answer
  await readOfflineVersion({ rpc: async (...call) => (answer = await client.rpc(...call)) }, member, now)
  assert.equal(answer.error, null, JSON.stringify(answer.error))
  assert.match(answer.data, /^[0-9a-f]{64}$/)
  return answer.data
}

/** The tables the reader touches: named in its own requests, joined ones included. */
async function tablesRead() {
  const seen = new Set()
  const transaction = db.transaction.bind(db)
  db.transaction = (work) => transaction((tx) => work(new Proxy(tx, { get: (target, key) => (key !== 'query' ? Reflect.get(target, key).bind?.(target) ?? target[key]
    : (sql, values) => { for (const [, table] of String(sql).matchAll(/\bpublic\."(\w+)"(?!\()/g)) seen.add(table); return target.query(sql, values) }) })))
  try { await copyOf() } finally { db.transaction = transaction }
  return [...seen].sort()
}
/** Changes rows as nobody could through the application: no trigger answers, so exactly this one thing is different. */
const quietly = async (work) => { await db.exec('set session_replication_role = replica'); try { return await work() } finally { await db.exec('set session_replication_role = origin') } }

const placeOf = async (table, row) => (await s.one(`select ctid::text as place from public.${table} t where to_jsonb(t) = $1::jsonb`, [JSON.stringify(row)])).place

/** Values that differ from what is there; the first that a column takes is used. */
const OTHER = {
  uuid: [CAL, id(9, 9)], text: ['maybe', 'not_yet', 'going', 'reopened', 'physical', 'doors', 'other', 'transport', 'policy', 'Local', '#112233', 'https://example.test/x', 'https://i.scdn.co/image/x', 'B'.repeat(22), 'something-else', 'cancelled', null],
  timestamptz: [at(31), at(201)], bool: [true, false], int2: [1, 3, 7], int4: [1, 3, 7], int8: [1, 3], float8: [1], numeric: [1], date: ['2027-06-11'], jsonb: ['[]', '{}', 'null'], _text: ['{x}', '{}'],
}

test('every column of every table the copy is read from: what changes the copy changes the answer', async () => {
  const tables = await tablesRead()
  for (const table of ['shows', 'rsvps', 'rsvp_guests', 'venues', 'show_series', 'show_lineup', 'artists', 'profiles', 'show_ticket_status', 'show_ticket_private', 'show_companion',
    'show_schedule_items', 'companion_set_picks', 'companion_checklist_items', 'show_schedule_edits', 'festival_info_items', 'festival_branding']) assert.ok(tables.includes(table), table)
  const [answer, copy] = [await answerOf(), await copyOf()]
  const noticed = new Set()
  const missed = []
  const compare = async (what, table) => {
    if (await answerOf() !== answer) noticed.add(table)
    else if (await copyOf() !== copy) missed.push(what)
  }
  await quietly(async () => {
    for (const table of [...tables, 'legacy_identities']) {
      const columns = await s.q("select column_name as name, udt_name as type from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'", [table])
      const rows = await s.q(`select to_jsonb(t) as row from public.${table} t order by to_jsonb(t)::text`)
      for (const { row } of rows) {
        // The whole row away, and back.
        await db.query(`delete from public.${table} where ctid = $1::tid`, [await placeOf(table, row)])
        await compare(`${table}: a row`, table)
        await db.query(`insert into public.${table} (${columns.map(({ name }) => `"${name}"`).join()}) overriding system value select ${columns.map(({ name }) => `r."${name}"`).join()} from jsonb_populate_record(null::public.${table}, $1::jsonb) r`, [JSON.stringify(row)])
      }
      assert.equal(await answerOf(), answer, `${table} is as it was`)
      for (const { name, type } of columns) {
        for (const { row } of rows) {
          for (const value of OTHER[type] ?? []) {
            const plain = value === null ? null : String(value)
            if (plain === (row[name] === null ? null : String(row[name]))) continue
            const set = (v, where) => db.query(`update public.${table} set "${name}" = $1::${type} where ctid = $2::tid returning ctid::text as place`, [v, where])
            let changed
            try { changed = (await set(plain, await placeOf(table, row))).rows[0].place } catch { continue } // a value this column refuses
            await compare(`${table}.${name} = ${plain}`, table)
            const old = row[name]
            await set(old === null ? null : typeof old !== 'object' ? String(old) : type.startsWith('_') ? `{${old.join()}}` : JSON.stringify(old), changed)
            break
          }
        }
      }
      assert.equal(await answerOf(), answer, `${table} is as it was after its columns`)
    }
  })
  assert.deepEqual(missed, [], 'the copy changed and the answer did not')
  assert.deepEqual([...tables].filter((table) => !noticed.has(table) && table !== 'companion_arrivals'), [], 'each of them matters: nothing here passes because nothing was changed')
  assert.equal(await copyOf(), copy, 'everything is as it was')
})

test('the clock: a show that comes near or is over, and a festival whose edition ends, change the answer with the copy', async () => {
  const seen = new Map()
  const copies = new Set()
  // Around every edge: 30 days before a show, 36 hours after it, 60 hours after the last day of an edition.
  for (const hours of [-2, 0, 1, 65, 67, 79, 80, 81, 235, 237, 259, 261, 283, 285, 200 - 720, 200 - 721]) {
    const now = new Date(at(hours))
    const [answer, copy] = [await answerOf(ANN, now), await copyOf(ANN, now)]
    copies.add(copy)
    assert.equal(seen.get(answer) ?? copy, copy, `${hours} hours from now`)
    seen.set(answer, copy)
  }
  assert.notEqual(await copyOf(ANN, new Date(at(285))), await copyOf(ANN, new Date(at(283))), 'the next edition takes over 60 hours after the last day of this one')
  assert.ok(copies.size >= 5, `${copies.size} different copies`)
  assert.equal(await answerOf(ANN, new Date(at(0.25))), await answerOf(), 'a quarter of an hour alone changes nothing')
})

test('features and members who may not be seen: the answer follows what the member is shown', async () => {
  const [answer, copy] = [await answerOf(), await copyOf()]
  for (const feature of ['concert_day', 'festival_mode']) {
    await db.query("update private.feature_settings set audience = 'nobody' where feature = $1", [feature])
    assert.notEqual(await copyOf(), copy, feature)
    assert.notEqual(await answerOf(), answer, feature)
    await db.query("update private.feature_settings set audience = 'everyone' where feature = $1", [feature])
    assert.equal(await answerOf(), answer)
  }
  // Another member's own things are not the viewer's: they change neither, and the answer says nothing about them.
  await quietly(async () => {
    await db.query("update companion_checklist_items set label = 'Something private' where user_id = $1", [BEN])
    await db.query("update show_ticket_private set access_method = 'physical' where user_id = $1", [BEN])
    // Nor do a show the viewer never answered and the figures of an artist that the copy does not show.
    await db.query("update shows set notes = 'Another place' where id = $1", [BENS])
    await db.query('update artists set last_checked = now(), popularity = 7')
  })
  assert.equal(await answerOf(), answer)
  assert.equal(await copyOf(), copy)
  const others = [await answerOf(BEN), await answerOf(CAL)]
  assert.equal(new Set([answer, ...others]).size, 3, 'each member has an answer of their own')
})

test('only a signed-in member can ask, with their own rights, and nothing readable comes back', async () => {
  const [fn] = await s.q(`select p.prosecdef, p.provolatile, p.proconfig, p.proretset, array(select r from unnest(array['public', 'anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute')) as who
    from pg_proc p where p.oid = 'public.offline_copy_version(timestamptz, timestamptz, timestamptz)'::regprocedure`)
  assert.deepEqual(fn, { prosecdef: false, provolatile: 's', proconfig: ['search_path=""'], proretset: false, who: ['authenticated'] })
})

test('the version names the member, the build and the day beside the answer, and is null when nobody could answer', async () => {
  const client = (result) => ({ rpc: async () => result })
  const same = client({ data: 'a'.repeat(64), error: null })
  const version = await readOfflineVersion(same, ANN, NOW)
  assert.match(version, /^[A-Za-z0-9_-]{32}$/)
  assert.equal(await readOfflineVersion(same, ANN, new Date(NOW.getTime() + 900_000)), version)
  assert.notEqual(await readOfflineVersion(same, BEN, NOW), version, 'another member with the same rows')
  assert.notEqual(await readOfflineVersion(same, ANN, new Date(NOW.getTime() + 86_400_000)), version, 'the next day: the copy is built again')
  process.env.NEXT_PUBLIC_BUILD_TAG = 'next'
  try { assert.notEqual(await readOfflineVersion(same, ANN, NOW), version, 'another build may read more') } finally { delete process.env.NEXT_PUBLIC_BUILD_TAG }
  assert.equal(await readOfflineVersion(client({ data: null, error: { code: 'PGRST202' } }), ANN, NOW), null, 'a database without the function')
  assert.equal(await readOfflineVersion(client({ data: null, error: null }), ANN, NOW), null)
})
