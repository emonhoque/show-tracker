// MAINT-09 Batch 2 on PostgreSQL, inside the canonical database suite: stable lineup entries (MIG-034), artist
// attendance, its authorization boundaries and the badge writes that go with it (MIG-035). All data is synthetic.
// PGlite has one connection, so races between two connections are exercised by the local real-Auth suite instead.
import '../../helpers/app/load-app-typescript.mjs'

const MEMBERS = {
  ALEX: 'e0000000-0000-4000-8000-000000000001',
  BEA: 'e0000000-0000-4000-8000-000000000002',
  ADMIN: 'e0000000-0000-4000-8000-000000000003',
}
const OUTSIDER = 'e0000000-0000-4000-8000-0000000000ff' // signed in, no profile
const artist = (n) => `e1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n) => `e2000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** The two new files applied to the upgraded database (the fifteen applied migrations plus historical data). */
export async function attendanceUpgradeChecks(db, migrations, fingerprint, ok) {
  const q = async (sql) => (await db.query(sql)).rows
  const records = async () => JSON.stringify({
    shows: (await q('select * from public.shows order by id')).map(({ show_artists, ...row }) => ({
      ...row,
      lineup_revision: undefined,
      show_artists: Array.isArray(show_artists) ? show_artists.map((e) => (e && typeof e === 'object' ? { ...e, entry_id: undefined } : e)) : show_artists,
    })),
    lineup: await q('select show_id, slot, billed_name, billing, artist_id from public.show_lineup order by show_id, slot'),
    rsvps: await q('select * from public.rsvps order by id'),
    badges: await q('select * from public.user_badges order by 1, 2, 3, 4, 6'),
  })
  const before = await records()
  const lineupRows = (await q('select count(*)::int c from public.show_lineup'))[0].c
  const [first] = (await db.query('select show_id, slot, billed_name from public.show_lineup order by show_id, slot limit 1')).rows
  await db.query("update public.show_lineup set billed_name = 'Mismatched Upgrade Fixture' where show_id = $1 and slot = $2", [first.show_id, first.slot])
  const refused = await db.exec(migrations[0].sql).then(() => false, (error) => error.code === '23514' && /align by slot/.test(error.message))
  await db.exec('rollback').catch(() => {})
  await db.query('update public.show_lineup set billed_name = $3 where show_id = $1 and slot = $2', [first.show_id, first.slot, first.billed_name])
  ok('MIG-034 refuses billing/lineup drift before assigning IDs, leaving the pre-upgrade schema intact', refused && await records() === before)
  await db.exec('begin; set local role service_role')
  const oldAward = await db.exec("insert into public.user_badges(user_id, badge_key) select id, 'upgrade_fixture' from public.profiles limit 1")
  await db.exec('rollback')
  ok('the prior schema permits the retired direct award writer, with rollback of the test fixture', Boolean(oldAward))
  for (const { file, sql } of migrations) {
    const schema = await fingerprint()
    let aborted = false
    try { await db.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
    await db.exec('rollback').catch(() => {})
    ok(`a failure at the end of ${file} rolls everything back`, aborted && await fingerprint() === schema && await records() === before)
    try { await db.exec(sql); ok(`apply ${file} to the upgraded database (applied migrations plus data)`, true) }
    catch (e) { ok(`apply ${file} to the upgraded database (applied migrations plus data)`, false, e.message); throw e }
  }
  ok('the upgrade changes no show, lineup entry, RSVP or badge beyond adding entry ids', await records() === before)
  ok('every existing lineup entry has its own id and starts at revision 0, as does every show', lineupRows > 0 &&
    (await q('select count(distinct id)::int ids, count(*)::int rows, max(added_revision)::int r from public.show_lineup'))
      .every((c) => c.ids === lineupRows && c.rows === lineupRows && c.r === 0) &&
    (await q('select count(*)::int c from public.shows where lineup_revision <> 0'))[0].c === 0)
  ok('each billing element carries the id of the entry in its position', (await q(`
    select count(*)::int c from public.show_lineup l join public.shows s on s.id = l.show_id
     where s.show_artists -> l.slot::int ->> 'entry_id' is distinct from l.id::text`))[0].c === 0)
  ok('the id synchronization is idempotent (the import pipeline may run it again)',
    (await q('select private.sync_billing_entry_ids() c'))[0].c === 0)
  ok('all history starts as default attendance: no selection, entry or member counter exists', (await q(`
    select (select count(*) from public.show_attendance_selections) + (select count(*) from public.show_attendance_entries)
         + (select count(*) from public.member_attendance_state) c`))[0].c == 0)
  const schema = await fingerprint()
  for (const { file, sql } of migrations) {
    const refused = await db.exec(sql).then(() => false, (e) => /already exists|does not exist/.test(e.message))
    await db.exec('rollback').catch(() => {})
    ok(`running ${file} a second time is refused and changes nothing`, refused && await fingerprint() === schema && await records() === before)
  }
}

export async function attendanceDatabaseChecks(db, ok) {
  const { ALEX, BEA, ADMIN } = MEMBERS
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  const as = async (role, sub, fn) => {
    await db.exec(`set role ${role}`)
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub ?? ''])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false)")
    }
  }
  const member = (sub, fn) => as('authenticated', sub, fn)
  const server = (fn) => as('service_role', null, fn)
  /** The error a statement raises, or null. Each statement is its own transaction. */
  const failure = async (sql, params) => { try { await db.query(sql, params); return null } catch (e) { return e } }
  const refused = async (name, sql, params, code, message) => {
    const error = await failure(sql, params)
    ok(name, !!error && error.code === code && (!message || message.test(error.message)), error ? `${error.code} ${error.message}` : '(no error)')
  }

  for (const [i, id] of Object.values(MEMBERS).entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`att${i}@example.test`, `att${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)", [id, `att${i}@example.test`, JSON.stringify({ invite_token: `att${i}`, display_name: `Member ${i}` })])
  }
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
  for (let n = 1; n <= 4; n++) await db.query('insert into artists(id, artist_name, is_active) values ($1, $2, false)', [artist(n), `Artist ${n}`])
  const insertShow = (n, when) => db.query('insert into shows(id, title, date_time, venue, city, time_local) values ($1, $2, now() + $3::interval, $4, $5, $6)', [show(n), `Show ${n}`, when, 'Venue', 'City', '20:00'])

  const revision = async (id) => (await one('select lineup_revision r from public.shows where id = $1', [id])).r
  const entries = (id) => q('select id, slot, billed_name, billing, artist_id, added_revision from public.show_lineup where show_id = $1 order by slot', [id])
  const rowVersions = async (id) => JSON.stringify([
    await q('select xmin::text from public.shows where id = $1', [id]),
    await q('select id, xmin::text from public.show_lineup where show_id = $1 order by slot', [id]),
  ])
  const writeLineup = (who, id, lineup, expected) =>
    member(who, () => db.query('select public.set_show_lineup($1, $2, $3)', [id, JSON.stringify(lineup), expected]))
  const lineupError = async (who, id, lineup, expected) => { try { await writeLineup(who, id, lineup, expected); return null } catch (e) { return e } }
  /** The stored lineup as an editor would send it back, ids included. */
  const asSent = async (id) => (await entries(id)).map((e) => ({ entry_id: e.id, name: e.billed_name, position: e.billing, artist_id: e.artist_id }))
  const edit = async (id, change) => {
    const next = await asSent(id)
    const result = change(next) ?? next
    await writeLineup(ALEX, id, result, await revision(id))
    return entries(id)
  }

  // -- Stable entry identity -------------------------------------------------------------------------------------
  await insertShow(1, '-10 days')
  await writeLineup(ALEX, show(1), [
    { name: 'Artist 1', position: 'Headliner', artist_id: artist(1) },
    { name: 'The Larks', position: 'Support' },
    { name: 'Artist 3', position: 'Local', artist_id: artist(3) },
  ], null)
  const first = await entries(show(1))
  const billing = (await one('select show_artists from public.shows where id = $1', [show(1)])).show_artists
  ok('a first lineup gets one id per entry, copied into the billing JSON, at revision 1',
    new Set(first.map((e) => e.id)).size === 3 && billing.every((e, i) => e.entry_id === first[i].id) &&
    await revision(show(1)) === 1 && first.every((e) => e.added_revision === 1))
  const [headliner, larks, third] = first.map((e) => e.id)

  let now = await edit(show(1), (l) => [l[2], { ...l[0], position: 'Support' }, l[1]])
  ok('reordering and billing changes keep every id and bump the revision once',
    now.map((e) => e.id).join() === [third, headliner, larks].join() && now[1].billing === 'Support' && await revision(show(1)) === 2)
  now = await edit(show(1), (l) => { l[2].name = '  the   LARKS ' })
  ok('a spelling, case or spacing correction keeps the id', now[2].id === larks && now[2].billed_name === 'the   LARKS')
  now = await edit(show(1), (l) => { l[2].artist_id = artist(2) })
  ok('linking an unresolved entry keeps the id', now[2].id === larks)
  now = await edit(show(1), (l) => { l[2].name = 'Larks (UK)' })
  ok('renaming an entry that stays linked to the same artist keeps the id', now[2].id === larks)
  now = await edit(show(1), (l) => { l[2].artist_id = null })
  ok('unlinking keeps the id', now[2].id === larks)
  now = await edit(show(1), (l) => { l[2].name = 'Completely Different'; l[2].same_act = true })
  ok('a different name confirmed as the same act keeps the id', now[2].id === larks)
  now = await edit(show(1), (l) => { l[2].name = 'Another Act' })
  const replaced = now[2].id
  ok('a different name without that confirmation is a new entry (the safe default)', replaced !== larks && now[2].added_revision === await revision(show(1)))
  now = await edit(show(1), (l) => { l[1].artist_id = artist(4) })
  ok('moving an entry from one artist to another without confirmation is a new entry', now[1].id !== headliner)
  const moved = now[1].id
  now = await edit(show(1), (l) => { l[1].artist_id = artist(1); l[1].same_act = true })
  ok('the same move confirmed as the same act keeps the id', now[1].id === moved)
  now = await edit(show(1), (l) => l.slice(0, 2))
  now = await edit(show(1), (l) => [...l, { name: 'Another Act', position: 'Support' }])
  ok('removing an entry and adding it again gives a new id', now[2].id !== replaced)

  // -- Concurrency -----------------------------------------------------------------------------------------------
  const current = await revision(show(1))
  const frozen = await rowVersions(show(1))
  const stale = await asSent(show(1))
  stale[0].position = 'Headliner'
  for (const [label, expected] of [['a stale revision', current - 1], ['no revision', null], ['a future revision', current + 1]]) {
    const error = await lineupError(BEA, show(1), stale, expected)
    ok(`a changed lineup with ${label} is a PT409 conflict`, error?.code === 'PT409', error?.message)
  }
  await writeLineup(BEA, show(1), await asSent(show(1)), current - 1)
  await writeLineup(BEA, show(1), await asSent(show(1)), null)
  ok('an unchanged lineup from a stale page is accepted and writes nothing at all',
    await rowVersions(show(1)) === frozen && await revision(show(1)) === current)
  const gone = await lineupError(ALEX, show(1), [{ name: 'X', position: 'Support', entry_id: replaced }], current)
  ok('naming an entry that no longer exists is a PT409 conflict', gone?.code === 'PT409')
  const twice = await lineupError(ALEX, show(1), [{ ...stale[0] }, { ...stale[0] }], current)
  ok('naming one entry twice is refused', twice?.code === '22023' && /twice/.test(twice.message))
  ok('every refused save left the lineup as it was', await rowVersions(show(1)) === frozen)
  await insertShow(2, '-9 days')
  await writeLineup(ALEX, show(2), [{ name: 'Only', position: 'Headliner' }], 0)
  const seen = await revision(show(2))
  await writeLineup(BEA, show(2), [], seen)
  const resurrect = await lineupError(ALEX, show(2), [{ name: 'Only', position: 'Headliner' }], seen)
  ok('a stale page cannot bring back a lineup that was deliberately cleared', resurrect?.code === 'PT409' && (await entries(show(2))).length === 0)

  // A historical lineup whose slots have gaps keeps its entries on an unchanged save.
  await insertShow(3, '-8 days')
  await db.query("insert into show_lineup(show_id, slot, billed_name, billing) values ($1, 1, 'Gap A', 'Headliner'), ($1, 4, 'Gap B', 'Support')", [show(3)])
  const gapped = await entries(show(3))
  await writeLineup(ALEX, show(3), [{ name: 'Gap A', position: 'Headliner' }, { name: 'Gap B', position: 'Support' }], 0)
  now = await entries(show(3))
  ok('an unchanged save of a gapped historical lineup keeps both ids and renumbers them',
    now.map((e) => `${e.slot}:${e.id}`).join() === gapped.map((e, i) => `${i}:${e.id}`).join())

  // -- The single writer and capacity ----------------------------------------------------------------------------
  await member(ALEX, async () => {
    await refused('a member cannot insert a lineup row directly', "insert into public.show_lineup(show_id, slot, billed_name) values ($1, 100, 'Direct')", [show(1)], '42501')
    await refused('a member cannot update a lineup row directly', "update public.show_lineup set billed_name = 'Direct' where show_id = $1", [show(1)], '42501')
    await refused('a member cannot delete a lineup row directly', 'delete from public.show_lineup where show_id = $1', [show(1)], '42501')
    await refused('a member cannot write the billing JSON directly', "update public.shows set show_artists = '[]' where id = $1", [show(1)], '42501')
    await refused('a member cannot write the lineup revision', 'update public.shows set lineup_revision = 0 where id = $1', [show(1)], '42501')
    await refused('a member cannot run the id synchronization', 'select private.sync_billing_entry_ids()', [], '42501')
  })
  await server(() => refused('service_role cannot write a lineup through the function', "select public.set_show_lineup($1, '[]')", [show(1)], '42501'))
  await insertShow(4, '-7 days')
  const many = Array.from({ length: 200 }, (_, i) => ({ name: `Act ${i + 1}`, position: i < 5 ? 'Headliner' : i < 150 ? 'Support' : 'Local' }))
  await writeLineup(ALEX, show(4), many, 0)
  ok('200 entries are saved, in order', (await entries(show(4))).length === 200)
  const over = await lineupError(ALEX, show(4), [...many, { name: 'One More', position: 'Local' }], await revision(show(4)))
  ok('201 entries are refused', over?.code === '22023' && /at most 200/.test(over.message))

  // -- The database name key equals the application's ------------------------------------------------------------
  const { normalizedArtistName } = await import('../../../lib/artist-attendance.ts')
  const samples = ['  DJ\tNova ', 'DJ Nova', 'DJ　　Nova', 'Beyoncé', 'Beyonce\u0301', 'SIGUR RÓS', 'Æther  Ø',
    '﻿Zeds Dead﻿', 'a\r\nb\vc\fd', 'Ω Mega', '東京事変', '   ', 'Kit  Marlow b2b DJ Nova', 'ΟΣ', 'ος', 'οσ',
    'İ', 'i\u0307', 'I', 'ı', 'a\u0085b', 'a\u00a0b']
  const keys = []
  for (const sample of samples) keys.push((await one('select private.artist_name_key($1) k', [sample])).k)
  const differing = samples.filter((sample, i) => keys[i] !== normalizedArtistName(sample))
  ok(`the database and the application agree on the artist name key (${samples.length} spellings)`, differing.length === 0, JSON.stringify(differing))

  // -- Attendance: who may write -----------------------------------------------------------------------------------
  await insertShow(5, '-6 days')
  await insertShow(6, '+30 days')
  const lineup5 = [
    { name: 'Artist 1', position: 'Headliner', artist_id: artist(1) },
    { name: 'Artist 2', position: 'Support', artist_id: artist(2) },
    { name: 'The Larks', position: 'Local' },
    { name: 'Artist 1', position: 'Support', artist_id: artist(1) },
  ]
  await writeLineup(ALEX, show(5), lineup5, 0)
  await writeLineup(ALEX, show(6), [{ name: 'Later', position: 'Headliner' }], 0)
  const [h, s, l, d] = (await entries(show(5))).map((e) => e.id)
  await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going'), ($1, $3, 'going'), ($4, $2, 'going')", [show(5), ALEX, BEA, show(6)])

  const SAVE = 'select public.save_attendance_selection($1, $2, $3, $4, $5, $6, $7, $8, $9) v'
  const counter = async (user) => Number((await one('select coalesce((select version from public.member_attendance_state where user_id = $1), 0) v', [user])).v)
  const epoch = async () => (await one('select public.read_badge_input_epoch() v')).v
  const save = async (user, id, custom, ids, { version, rev, expectedEpoch, revoke = [] } = {}) => server(async () => Number((await one(SAVE, [
    user, id, custom, ids, rev ?? await revision(id), version ?? await counter(user),
    expectedEpoch ?? await epoch(), new Date().toISOString(), JSON.stringify(revoke),
  ])).v))
  const saveError = async (...args) => { try { await save(...args); return null } catch (e) { return e } }
  const stored = async (user, id) => ({
    custom: (await q('select 1 from public.show_attendance_selections where user_id = $1 and show_id = $2', [user, id])).length === 1,
    entries: (await q('select entry_id from public.show_attendance_entries where user_id = $1 and show_id = $2 order by entry_id', [user, id])).map((r) => r.entry_id),
  })
  const sorted = (ids) => [...ids].sort().join()

  for (const [label, role, sub] of [['a member', 'authenticated', ALEX], ['an administrator', 'authenticated', ADMIN], ['anon', 'anon', null]]) {
    await as(role, sub, async () => {
      await refused(`${label} cannot execute the selection save, even for themselves`, SAVE, [sub ?? ALEX, show(5), true, [h], 1, 0, '0', new Date().toISOString(), '[]'], '42501', /permission denied/)
      await refused(`${label} cannot execute the badge award`, "select public.award_badges($1, '0', '[]')", [sub ?? ALEX], '42501', /permission denied/)
      await refused(`${label} cannot read the badge input epoch`, 'select public.read_badge_input_epoch()', [], '42501')
      await refused(`${label} cannot insert a selection`, 'insert into public.show_attendance_selections(user_id, show_id, reviewed_revision) values ($1, $2, 1)', [ALEX, show(5)], '42501')
      await refused(`${label} cannot insert a selected entry`, 'insert into public.show_attendance_entries(user_id, show_id, entry_id) values ($1, $2, $3)', [ALEX, show(5), h], '42501')
      await refused(`${label} cannot change the member counter`, 'update public.member_attendance_state set version = 99', [], '42501')
      await refused(`${label} cannot delete selections`, 'delete from public.show_attendance_selections', [], '42501')
    })
  }
  await server(async () => {
    await refused('service_role has no direct write either: only the functions', 'insert into public.show_attendance_selections(user_id, show_id, reviewed_revision) values ($1, $2, 1)', [ALEX, show(5)], '42501')
    await refused('... and none on the counter', 'update public.member_attendance_state set version = 99', [], '42501')
  })

  // -- Attendance: save, conflicts and the no-op -------------------------------------------------------------------
  ok('a first customization stores exactly the chosen entries and returns version 1',
    await save(ALEX, show(5), true, [h, d]) === 1 && sorted((await stored(ALEX, show(5))).entries) === sorted([h, d]))
  const rows = () => q('select xmin::text, * from public.show_attendance_selections where user_id = $1', [ALEX]).then(JSON.stringify)
  const untouched = await rows()
  ok('saving what is already stored, even from a stale page, writes nothing and succeeds',
    await save(ALEX, show(5), true, [d, h, h], { version: 0, rev: 0 }) === 1 && await rows() === untouched)
  let error = await saveError(ALEX, show(5), true, [h], { version: 0 })
  ok('a different selection from a stale counter is refused', error?.code === 'PT409' && error.message === 'attendance_changed')
  error = await saveError(ALEX, show(5), true, [h], { rev: 0 })
  ok('a different selection against an older lineup is refused', error?.code === 'PT409' && error.message === 'lineup_changed')
  error = await saveError(ALEX, show(6), true, [])
  ok('an upcoming show cannot be customized', error?.code === '22023')
  error = await saveError(ADMIN, show(5), true, [h])
  ok('a show the member did not mark Going cannot be customized', error?.code === '22023')
  error = await saveError(OUTSIDER, show(5), true, [h])
  ok('an account without a profile cannot be given a selection', error?.code === '42501')
  error = await saveError(ALEX, show(5), true, [(await entries(show(4)))[0].id])
  ok('an entry from another show is refused by the composite key', error?.code === '23503')
  error = await saveError(ALEX, show(5), true, Array.from({ length: 201 }, (_, i) => show(1000 + i)))
  ok('more than 200 selected entries are refused', error?.code === '22023')
  error = await saveError(ALEX, show(999), true, [], { rev: 0 })
  ok('a missing show is reported as such', error?.code === 'P0002')
  ok('every refused save left the stored selection and counter unchanged',
    sorted((await stored(ALEX, show(5))).entries) === sorted([h, d]) && Number((await one('select version from public.member_attendance_state where user_id = $1', [ALEX])).version) === 1)

  // -- Who may read ------------------------------------------------------------------------------------------------
  const visible = (sub) => member(sub, async () => (await one(`select (select count(*)::int from public.show_attendance_selections) s,
    (select count(*)::int from public.show_attendance_entries) e, (select count(*)::int from public.member_attendance_state) m`)))
  ok('a member reads their own selection rows', JSON.stringify(await visible(ALEX)) === '{"s":1,"e":2,"m":1}')
  for (const [label, sub] of [['another member', BEA], ['an administrator', ADMIN], ['an account without a profile', OUTSIDER]]) {
    ok(`${label} reads no raw selection of theirs`, (await visible(sub)).s === 0 && (await visible(sub)).e === 0)
  }
  await as('anon', null, async () => {
    await refused('anon cannot read selections', 'select * from public.show_attendance_selections', [], '42501')
    await refused('anon cannot call the overrides', 'select * from public.attendance_overrides($1)', [[show(5)]], '42501')
    await refused('anon cannot call the duplicate lookup', 'select * from public.claimed_duplicate_rsvps($1)', [[show(5)]], '42501')
  })

  const overrides = (sub = BEA, ids = [show(5), show(6)]) => member(sub, () => q('select * from public.attendance_overrides($1)', [ids]))
  let others = await overrides()
  ok('others see the entries of the artists a member saw, every billing of that artist included',
    others.length === 1 && others[0].user_id === ALEX && others[0].show_id === show(5) && sorted(others[0].entry_ids) === sorted([h, d]) &&
    Object.keys(others[0]).join() === 'show_id,user_id,entry_ids')
  ok('an account without a profile learns nothing', (await overrides(OUTSIDER)).length === 0)
  await save(ALEX, show(5), true, [d, s, l])
  // V2.1 Task 6 (MIG-076): a selection is reported as it was made, per entry. Before, one billing of a repeated artist covered
  // every billing and looked like the default; now each billing is its own set, so leaving one out is a selection.
  others = await overrides()
  ok('a selection that leaves out one billing of a repeated artist is reported as made, not spread over the artist',
    others.length === 1 && sorted(others[0].entry_ids) === sorted([d, s, l]))
  await save(ALEX, show(5), true, [])
  others = await overrides()
  ok('an explicit empty selection is reported as saw nobody, and stays customized',
    others.length === 1 && others[0].entry_ids.length === 0 && (await stored(ALEX, show(5))).custom)
  // From the independent audit of V2.3.7 (A-06): whoever is leaving is hidden here too, except from themselves.
  await q(`insert into private.account_deletions (user_id, by_member, due_at) values ($1, true, now() + interval '14 days')`, [ALEX])
  const leaving = [await overrides(), await overrides(ALEX)]; await q('delete from private.account_deletions where user_id = $1', [ALEX])
  ok('the artists a leaving member chose are hidden from others, and seen again when they stay', leaving[0].length === 0 && (await overrides()).length === 1, JSON.stringify(leaving))
  await save(ALEX, show(5), true, [h, s, l, d])
  ok('select all stays customized', (await stored(ALEX, show(5))).custom && (await overrides()).length === 0)
  await save(ALEX, show(5), false, null)
  ok('reset returns to the default: no row at all', !(await stored(ALEX, show(5))).custom && (await stored(ALEX, show(5))).entries.length === 0)

  // -- RSVP changes keep the customization -------------------------------------------------------------------------
  await save(ALEX, show(5), true, [s])
  for (const change of [
    () => db.query("update rsvps set status = 'maybe' where show_id = $1 and user_id = $2", [show(5), ALEX]),
    () => db.query("update rsvps set status = 'not_going' where show_id = $1 and user_id = $2", [show(5), ALEX]),
    () => db.query('delete from rsvps where show_id = $1 and user_id = $2', [show(5), ALEX]),
  ]) {
    await change()
    ok('a changed or removed RSVP keeps the selection but stops sharing it', (await stored(ALEX, show(5))).entries.join() === s && (await overrides()).length === 0)
  }
  error = await saveError(ALEX, show(5), true, [h])
  ok('while not Going the selection cannot be edited', error?.code === '22023')
  error = await saveError(ALEX, show(5), false, null)
  ok('... or reset', error?.code === '22023' && (await stored(ALEX, show(5))).custom)
  await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(5), ALEX])
  ok('restoring Going restores the customization', (await overrides())[0].entry_ids.join() === s)
  await db.query("update shows set date_time = now() + interval '5 days' where id = $1", [show(5)])
  ok('a show moved into the future is never shared', (await overrides()).length === 0 && (await stored(ALEX, show(5))).custom)
  await db.query("update shows set date_time = now() - interval '6 days' where id = $1", [show(5)])

  // -- Lineup changes ----------------------------------------------------------------------------------------------
  now = await edit(show(5), (list) => [...list, { name: 'Artist 3', position: 'Support', artist_id: artist(3) }])
  const added = now[4]
  const mine = async (user = ALEX) => sorted((await stored(user, show(5))).entries)
  const newTo = () => member(ALEX, () => q('select show_id from public.attendance_review_shows($1)', [[show(5)]]))
  ok('an artist added later joins a customized selection (MIG-140); what was left out stays out, and it is newer than the member last saw',
    await mine() === sorted([s, added.id]) && (await newTo()).length === 1 &&
    added.added_revision > (await one('select reviewed_revision r from public.show_attendance_selections where user_id = $1 and show_id = $2', [ALEX, show(5)])).r)
  const confirm = (who, rev) => member(who, async () => (await one('select public.confirm_attendance_selection($1, $2) c', [show(5), rev])).c)
  const at = await revision(show(5))
  ok('confirming an older lineup, or without a selection, changes nothing', !(await confirm(ALEX, at - 1)) && !(await confirm(BEA, at)) && (await newTo()).length === 1 && !(await stored(BEA, show(5))).custom)
  ok('confirming the lineup keeps the selection and the artist is no longer new', await confirm(ALEX, at) && (await newTo()).length === 0 && await mine() === sorted([s, added.id]))
  await member(OUTSIDER, () => refused('an account without a profile cannot confirm', 'select public.confirm_attendance_selection($1, $2)', [show(5), at], '42501'))
  await as('service_role', null, () => refused('the crediting function is reachable from the lineup save only', "select private.carry_attendance_choices($1, '{}', '{}')", [show(5)], '42501'))
  now = await edit(show(5), (list) => [...list, { name: 'Artist 1', position: 'Local', artist_id: artist(1) }, { name: 'the  LARKS', position: 'Local', artist_id: artist(4) }])
  ok('another entry of an artist the member had left out is not given to them, linked or not', now.length === 7 && await mine() === sorted([s, added.id]))
  now = await edit(show(5), (list) => list.slice(0, 5))
  now = await edit(show(5), (list) => [...list.filter((e) => e.entry_id !== s), { name: 'Artist 2', position: 'Local', artist_id: artist(2) }])
  const readded = now.find((e) => e.artist_id === artist(2)).id
  ok('removing an entry while the same artist is still billed moves the selection to it', readded !== s && await mine() === sorted([readded, added.id]))
  now = await edit(show(5), (list) => { const e = list.find((x) => x.entry_id === readded); e.artist_id = artist(4); e.name = 'Artist 4' })
  const other = now.find((e) => e.artist_id === artist(4))
  ok('a different artist in its place is an added artist like any other', other.id !== readded && await mine() === sorted([other.id, added.id]))
  await save(ALEX, show(5), true, [])
  now = await edit(show(5), (list) => [...list, { name: 'After Nobody', position: 'Local' }])
  ok('a member who saw nobody gets only what is added', await mine() === now.at(-1).id)

  // Taken off and added again, in different saves: what the member had answered stays (left_out).
  await writeLineup(ALEX, show(5), [{ name: 'Artist 1', position: 'Headliner', artist_id: artist(1) }, { name: 'Artist 2', position: 'Support', artist_id: artist(2) }, { name: 'The Larks', position: 'Local' }], await revision(show(5)))
  const billed = async () => (await q('select l.billed_name from public.show_attendance_entries e join public.show_lineup l on l.id = e.entry_id where e.show_id = $1 and e.user_id = $2 order by l.slot', [show(5), ALEX])).map((e) => e.billed_name)
  const leftOut = async () => (await one('select left_out from public.show_attendance_selections where user_id = $1 and show_id = $2', [ALEX, show(5)])).left_out
  await edit(show(5), (list) => list.slice(1, 2))
  const remembers = await leftOut()
  ok('the artists a member had left out are remembered when they go, also when their entry was made anew before', ['artist:' + artist(1), 'billed:artist 1', 'name:the larks'].every((key) => remembers.includes(key)) && (await billed()).join() === 'Artist 2', JSON.stringify(await leftOut()))
  await edit(show(5), (list) => [...list, { name: 'ARTIST 1', position: 'Local' }, { name: 'The Larks', position: 'Local', artist_id: artist(4) }, { name: 'Somebody New', position: 'Local' }])
  ok('added again they stay left out, linked by now or not; a new one counts', JSON.stringify(await billed()) === JSON.stringify(['Artist 2', 'Somebody New']) && (await newTo()).length === 1, JSON.stringify(await billed()))
  await edit(show(5), (list) => list.slice(0, 1))
  await edit(show(5), (list) => [...list, { name: 'Artist 1', position: 'Local', artist_id: artist(1) }])
  ok('also the second time, without the member having looked', JSON.stringify(await billed()) === JSON.stringify(['Artist 2']))
  await save(ALEX, show(5), true, (await entries(show(5))).map((e) => e.id))
  await edit(show(5), () => [{ name: 'Somebody New', position: 'Local' }])
  await edit(show(5), (list) => [...list, { name: 'Artist 1', position: 'Local', artist_id: artist(1) }, { name: 'Artist 2', position: 'Local', artist_id: artist(2) }])
  ok('one the member had selected since is given back', (await billed()).join() === 'Somebody New,Artist 1,Artist 2' && !(await leftOut()).some((key) => key.includes(artist(1))), JSON.stringify([await billed(), await leftOut()]))

  // The preview of a correction counts what the database will store: both answer the same for many edits.
  const { selectionAfter } = await import('../../../lib/artist-attendance.ts')
  const lineupNow = () => q('select id, slot, billed_name, billing, artist_id, set_tag, b2b_group from public.show_lineup where show_id = $1 order by slot', [show(5)])
  let seed = 7
  const roll = (n) => { seed = (seed * 48271) % 2147483647; return seed % n }
  const acts = [['Artist 1', artist(1)], ['Artist 2', artist(2)], ['Artist 3', artist(3)], ['Artist 3', null], ['Larks', null], ['Larks', artist(4)], ['Solo', null]]
  const differ = []
  let credited = 0, left = 0, recalled = 0
  for (let round = 0; round < 80; round++) {
    // Every third time the member has not looked in between.
    const old = await lineupNow(), looked = round % 3 !== 2, picked = looked ? old.filter(() => roll(2)).map((e) => e.id) : (await stored(ALEX, show(5))).entries
    if (looked) await save(ALEX, show(5), true, picked)
    const remembered = await leftOut()
    const reviewed = (await one('select reviewed_revision r from public.show_attendance_selections where user_id = $1 and show_id = $2', [ALEX, show(5)])).r
    const group = () => (roll(3) ? null : 1 + roll(2))
    const kept = old.filter(() => roll(4)).slice(0, 6).map((e) => ({ entry_id: e.id, name: e.billed_name, position: 'Support', artist_id: e.artist_id, b2b_group: group() }))
    const fresh = Array.from({ length: 1 + roll(3) }, () => { const [name, id] = acts[roll(acts.length)]; return { name, position: 'Support', artist_id: id, b2b_group: group() } })
    const next = [...kept, ...fresh].sort(() => roll(3) - 1)
    await writeLineup(ALEX, show(5), next, await revision(show(5)))
    const written = await lineupNow()
    const planned = next.map((e, slot) => ({ id: e.entry_id ?? written[slot].id, billed_name: e.name, artist_id: e.artist_id, b2b_group: e.b2b_group }))
    const expected = sorted(selectionAfter(old, planned, new Set(picked), remembered))
    if (await mine() !== expected) differ.push([round, picked, planned, await mine(), expected])
    const given = written.filter((e) => !old.some(({ id }) => id === e.id))
    const has = new Set((await stored(ALEX, show(5))).entries)
    recalled += given.filter((e) => !has.has(e.id) && remembered.length && !old.some((o) => o.billed_name.toLowerCase() === e.billed_name.toLowerCase())).length
    credited += given.filter(({ id }) => has.has(id)).length; left += given.filter(({ id }) => !has.has(id)).length
    if ((await one('select reviewed_revision r from public.show_attendance_selections where user_id = $1 and show_id = $2', [ALEX, show(5)])).r !== reviewed) differ.push([round, 'reviewed'])
  }
  ok('80 edits with groups, removals and second entries: the preview and the database agree, both ways', !differ.length && credited > 30 && left > 15 && recalled > 5, JSON.stringify([credited, left, recalled, differ[0]]))
  await writeLineup(ALEX, show(5), [{ name: 'Artist 1', position: 'Headliner', artist_id: artist(1) }, { name: 'Artist 2', position: 'Support', artist_id: artist(2) }, { name: 'Larks', position: 'Local' }], await revision(show(5)))
  await save(ALEX, show(5), true, [])
  const two = await entries(show(5))
  await save(ALEX, show(5), true, [two[0].id, two[1].id])
  await edit(show(5), (list) => list.slice(2))
  ok('removing every billing of a selected artist leaves an empty customization, not the default',
    (await stored(ALEX, show(5))).custom && (await stored(ALEX, show(5))).entries.length === 0)

  // -- 200 artists -------------------------------------------------------------------------------------------------
  await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(4), ALEX])
  const big = (await entries(show(4))).map((e) => e.id)
  await save(ALEX, show(4), true, big.slice(0, 199))
  ok('a 200-artist show records 199 seen, and others see the same 199', (await stored(ALEX, show(4))).entries.length === 199 && (await overrides(BEA, [show(4)]))[0].entry_ids.length === 199)
  await save(ALEX, show(4), true, big)
  ok('all 200 can be selected', (await stored(ALEX, show(4))).entries.length === 200 && (await overrides(BEA, [show(4)])).length === 0)

  // -- Selection, badges and rollback ------------------------------------------------------------------------------
  await db.query("insert into secret_badge_definitions(key, spotify_id, name, description, scope) values ('secret_att_fx', 'spAttFxAAAAAAAAAAAAAAA', 'Fixture Secret', 'Synthetic.', 'lifetime')")
  await db.query(`insert into user_badges(user_id, badge_key, scope_year) values
    ($1, 'first_show', null), ($1, 'artist_devotee', null), ($1, 'diverse_taste_5', null), ($1, 'artist_fan', 2025),
    ($1, 'artist_fan', 2024), ($1, 'secret_att_fx', null), ($1, 'secret_merch_att_fx', null), ($1, 'merch_collector', null), ($2, 'artist_devotee', null)`, [ALEX, BEA])
  const badges = (user = ALEX) => q("select badge_key || coalesce(':' || scope_year, '') k from user_badges where user_id = $1 order by 1", [user]).then((r) => r.map((x) => x.k).join())
  const earned = await badges()
  const revoke = [
    { badge_key: 'artist_devotee', scope_year: null }, { badge_key: 'diverse_taste_5', scope_year: null }, { badge_key: 'artist_fan', scope_year: 2025 },
    { badge_key: 'secret_att_fx', scope_year: null }, { badge_key: 'first_show', scope_year: null }, { badge_key: 'merch_collector', scope_year: null }, { badge_key: 'secret_merch_att_fx', scope_year: null },
  ]
  error = await saveError(ALEX, show(4), true, [big[0], show(999)], { revoke })
  ok('a failure while storing the selection removes no badge and keeps the old selection',
    error?.code === '23503' && await badges() === earned && (await stored(ALEX, show(4))).entries.length === 200)
  error = await saveError(ALEX, show(4), true, [big[0]], { revoke: { badge_key: 'artist_devotee' } })
  ok('a failure while removing badges rolls the selection back too', !!error && await badges() === earned && (await stored(ALEX, show(4))).entries.length === 200)
  await save(ALEX, show(4), true, [big[0]], { revoke })
  ok('the save removes exactly the named attendance artist badges; show, merchandise and other years stay',
    await badges() === 'artist_fan:2024,first_show,merch_collector,secret_merch_att_fx')
  ok('another member keeps the same badge', await badges(BEA) === 'artist_devotee')
  await save(ALEX, show(4), true, [big[0]], { revoke: [{ badge_key: 'artist_fan', scope_year: 2024 }] })
  ok('an unchanged save removes nothing', /artist_fan:2024/.test(await badges()))

  const version = await epoch()
  const award = (state, list) => server(async () => (await one('select public.award_badges($1, $2, $3) a', [ALEX, state, JSON.stringify(list)])).a)
  ok('an evaluation that read an older epoch awards nothing', await award((BigInt(version) - 1n).toString(), [{ badge_key: 'artist_devotee', scope_year: null }]) === false && !/artist_devotee/.test(await badges()))
  await server(async () => {
    await refused('the retired direct badge writer cannot award with the service role',
      "insert into public.user_badges(user_id, badge_key) values ($1, 'artist_devotee')", [ALEX], '42501')
    await refused('the service role cannot rewrite earned dates', 'update public.user_badges set unlocked_at = now()', [], '42501')
    await refused('the service role cannot delete earned badges directly', 'delete from public.user_badges', [], '42501')
  })
  ok('with the current counter it awards, and an earned badge is left as it was',
    await award(version, [{ badge_key: 'artist_devotee', scope_year: null, metadata: { n: 1 } }, { badge_key: 'first_show', scope_year: null }]) === true &&
    /artist_devotee/.test(await badges()) && (await q("select 1 from user_badges where user_id = $1 and badge_key = 'first_show'", [ALEX])).length === 1)

  error = await saveError(ALEX, show(4), true, [big[1]], { expectedEpoch: version })
  ok('a save whose removal list was worked out before a new award is refused, so the list is worked out again',
    error?.code === 'PT409' && error.message === 'badges_changed' && (await stored(ALEX, show(4))).entries.join() === big[0])
  const beforeDuplicateAward = await q('select * from user_badges order by user_id, badge_key, scope_year')
  await award(await epoch(), [{ badge_key: 'first_show', scope_year: null }])
  ok('awarding nothing new preserves the earned records byte for byte', JSON.stringify(beforeDuplicateAward) ===
    JSON.stringify(await q('select * from user_badges order by user_id, badge_key, scope_year')))

  // -- B-81 --------------------------------------------------------------------------------------------------------
  for (const [name, user] of [['Old Alex', ALEX], ['Another Spelling', ALEX], ['Unclaimed Sam', null]]) {
    await db.query('insert into legacy_identities(legacy_name, user_id, claimed_at) values ($1, $2, case when $2::uuid is null then null else now() end)', [name, user])
  }
  await insertShow(7, '-5 days')
  await insertShow(8, '-4 days')
  await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going'), ($3, $2, 'maybe')", [show(7), ALEX, show(8)])
  const named = {}
  for (const [key, id, name] of [['claimed', show(7), 'Old Alex'], ['alias', show(7), 'Another Spelling'],
    ['unclaimed', show(7), 'Unclaimed Sam'], ['samename', show(7), 'Member 0'], ['conflict', show(8), 'Old Alex']]) {
    named[key] = (await one("insert into rsvps(show_id, name, status) values ($1, $2, 'going') returning id", [id, name])).id
  }
  const rsvpsBefore = JSON.stringify(await q('select * from rsvps order by id'))
  const duplicates = await member(BEA, () => q('select * from public.claimed_duplicate_rsvps($1)', [[show(7), show(8)]]))
  ok('the account RSVP takes precedence for all claimed spellings, even with a conflicting status; unclaimed and display-name matches stay distinct',
    sorted(duplicates.map((r) => r.rsvp_id)) === sorted([named.claimed, named.alias, named.conflict]))
  ok('nothing is changed or deleted', JSON.stringify(await q('select * from rsvps order by id')) === rsvpsBefore)
  await db.query('delete from public.rsvps where show_id = $1 and user_id = $2', [show(7), ALEX])
  await db.query("update public.rsvps set status = 'maybe' where id = $1", [named.alias])
  const aliasOnly = await member(BEA, () => q('select * from public.claimed_duplicate_rsvps($1)', [[show(7)]]))
  ok('with only claimed aliases on that show the Going row takes precedence without publishing the claim',
    aliasOnly.length === 1 && aliasOnly[0].rsvp_id === named.alias)
  ok('an account without a profile gets no duplicate list', (await member(OUTSIDER, () => q('select * from public.claimed_duplicate_rsvps($1)', [[show(7)]]))).length === 0)

  // -- Deletion and configuration ----------------------------------------------------------------------------------
  await db.query('delete from shows where id = $1', [show(4)])
  ok('deleting a show removes its selections', (await q('select 1 from show_attendance_selections where show_id = $1', [show(4)])).length === 0)

  const functions = await q(`select p.pronamespace::regnamespace::text || '.' || p.proname n, p.prosecdef d, p.proconfig::text c,
      has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth,
      has_function_privilege('service_role', p.oid, 'execute') service
    from pg_proc p where p.proname in ('set_show_lineup', 'save_show', 'attendance_overrides', 'claimed_duplicate_rsvps', 'save_attendance_selection',
      'award_badges', 'artist_name_key', 'sync_billing_entry_ids', 'carry_attendance_to_duplicate', 'attendance_review_shows',
      'lineup_artist_key', 'read_badge_input_epoch', 'bump_badge_input_epoch') order by 1`)
  const matrix = functions.map((f) => `${f.n} ${f.d ? 'definer' : 'invoker'} ${['anon', 'auth', 'service'].filter((r) => f[r]).join('+') || '-'}`).join('|')
  ok('each new or replaced function has exactly its intended execute grants', matrix === [
    'private.artist_name_key invoker -', 'private.bump_badge_input_epoch definer -', 'private.carry_attendance_to_duplicate definer -',
    'private.lineup_artist_key invoker -', 'private.sync_billing_entry_ids invoker -', 'public.attendance_overrides definer auth',
    'public.attendance_review_shows definer auth', 'public.award_badges definer service', 'public.claimed_duplicate_rsvps definer auth',
    'public.read_badge_input_epoch definer service',
    'public.save_attendance_selection definer service', 'public.save_show invoker auth', 'public.set_show_lineup definer auth',
  ].join('|'), matrix)
  ok('every one of them pins an empty search_path', functions.every((f) => f.c === '{"search_path=\\"\\""}'), JSON.stringify(functions.map((f) => f.c)))
  const tables = await q(`select table_name t, grantee g, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants
    where table_name in ('show_attendance_selections', 'show_attendance_entries', 'member_attendance_state') and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role') group by 1, 2 order by 1, 2`)
  ok('the three tables grant SELECT only, to authenticated and service_role', tables.length === 6 && tables.every((r) => r.p === 'SELECT' && ['authenticated', 'service_role'].includes(r.g)))
  ok('row level security is on for all three', (await one("select count(*)::int c from pg_class where relname in ('show_attendance_selections', 'show_attendance_entries', 'member_attendance_state') and relrowsecurity")).c === 3)
}
