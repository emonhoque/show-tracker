// The Journal (V2.3.0, MIG-135 to MIG-137): private cards and photos, saves that happen once, limits, tidying, the switch, and accounts
// that hold cards. The Storage service is a stand-in here (JOURNAL_STORAGE_STUBS): only the columns the Journal reads. The real service
// is covered by tests/local-auth. Synthetic data only. PGlite is one session, so two saves together are not shown here.
import { SHOWN_SQL, SWITCH_SQL } from '../../helpers/database/features.mjs'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { removeShowsPermanently } from '../../helpers/database/show-removal.mjs'

export const JOURNAL_STORAGE_STUBS = `
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, owner uuid, owner_id text,
    metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;`

const id = (n) => `77000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad), MIA = id(1), NOA = id(2), KAY = id(11), DEE = id(12)
const MB = 1048576

export async function journalChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `not true: ${JSON.stringify(r) ?? String(r)}`) }
    catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }
  await db.exec('create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);')
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADMIN, 'Ada Admin'], [MIA, 'Mia Member'], [NOA, 'Noa Member'], [KAY, 'Kay Kept'], [DEE, 'Dee Double']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADMIN])
  const show = async (title, when) => (await one(`insert into public.shows (title, date_time, venue, time_local) values ($1, now() + $2::interval, 'Hall', '20:00') returning id`, [title, when])).id
  const [S1, S2, S3, FUTURE] = [await show('One', '-3 days'), await show('Two', '-5 days'), await show('Three', '-9 days'), await show('Later', '9 days')]
  for (const [user, s] of [[MIA, S1], [MIA, S2], [MIA, FUTURE], [NOA, S1], [ADMIN, S1], [KAY, S1], [DEE, S1], [DEE, S2]]) {
    await db.query(`insert into public.rsvps (show_id, user_id, name, status) values ($1, $2::uuid, 'n' || $2::text, 'going')`, [s, user])
  }

  let n = 1000
  const next = () => id(++n)
  const call = (user, fn, params, args) => member(user, async () => (await one(`select public.${fn}(${args ?? params.map((_, i) => `$${i + 1}`).join(', ')}) r`, params)).r)
  // The Journal is a part of Studio, so an administrator previews both.
  const previewed = (feature, preview) => (feature === 'journal' ? ['journal', 'studio'] : [feature]).map((f) => ({ feature: f, preview }))
  const shown = async (who, feature, preview = false) => {
    if (preview) await call(ADMIN, 'apply_feature_changes', [await revision(), JSON.stringify(previewed(feature, true))], '$1, $2::jsonb')
    const answer = (await member(who, () => one(SHOWN_SQL, [feature]))).r
    if (preview) await call(ADMIN, 'apply_feature_changes', [await revision(), JSON.stringify(previewed(feature, false))], '$1, $2::jsonb')
    return answer
  }
  const revision = async () => (await member(ADMIN, () => one("select public.admin_features() ->> 'revision' r"))).r
  const turn = async (who, feature, on) => (await member(who, () => one(SWITCH_SQL, [feature, on]))).r
  const reserve = (user, photo, card, kind, bytes) => call(user, 'reserve_journal_photo', [photo, card, kind, bytes])
  const put = (file, user, bytes) => db.query(`insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('journal', $1, $2, $3, $4)`, [`${file}.jpg`, user, user, JSON.stringify({ size: bytes })])
  const send = async (user, card, kind = 'photo', bytes = 100000) => {
    const photo = next(), place = await reserve(user, photo, card, kind, bytes)
    if (place.status !== 'ok') return place
    await put(place.file, user, bytes)
    const done = await call(user, 'confirm_journal_photo', [photo])
    return { ...done, photo, file: place.file }
  }
  const save = (user, card, showId, base, preview, photos, more = {}) => call(user, 'save_journal_card',
    [more.save ?? next(), card, showId, base, JSON.stringify(more.facts ?? { showName: 'One' }), JSON.stringify(more.layout ?? { format: 1, items: [] }), more.notes ?? '', preview, photos],
    '$1::uuid, $2::uuid, $3::uuid, $4::int, $5::jsonb, $6::jsonb, $7::text, $8::uuid, $9::uuid[]')
  const listed = async (file) => (await one('select count(*)::int n from private.journal_file_removals where file = $1', [file])).n === 1

  await step('MIG-137: the Journal starts off: nothing can be reserved or saved by a member, and an administrator can try it', async () => {
    const access = [await shown(MIA, 'journal', MIA === ADMIN), await shown(ADMIN, 'journal'), await shown(ADMIN, 'journal', ADMIN === ADMIN)].join()
    const mine = (await reserve(MIA, next(), next(), 'photo', 1000)).status, admins = (await reserve(ADMIN, next(), next(), 'photo', 1000)).status
    return (access === 'off,off,preview' && mine === 'off' && admins === 'ok') || JSON.stringify({ access, mine, admins })
  })
  await step('MIG-137: only an administrator turns it on, once, and the change is in the audit log', async () => {
    const refused = await failure(() => turn(MIA, 'journal', true))
    await turn(ADMIN, 'studio', true) // the Journal is a part of it (MIG-158)
    const on = await turn(ADMIN, 'journal', true), again = await turn(ADMIN, 'journal', true)
    const log = (await one(`select count(*)::int n from private.audit_changes where entity_type = 'feature_setting' and entity_label = 'Journal cards' and changes ? 'audience'`)).n
    return (refused?.code === '42501' && on.status === 'updated' && again.status === 'unchanged' && log === 1 && await shown(MIA, 'journal') === 'on') || JSON.stringify({ refused: refused?.message, on, again, log })
  })

  const CARD = next(), SAVE = next()
  let photo, preview, saved
  await step('MIG-135: a photo is reserved, arrives and belongs to the card its save names; the size is the one of the store', async () => {
    const number = next(), place = await reserve(MIA, number, CARD, 'photo', 500)
    const early = (await call(MIA, 'confirm_journal_photo', [number])).status
    await put(place.file, MIA, 700)
    const done = await call(MIA, 'confirm_journal_photo', [number])
    photo = { photo: number, file: place.file }; preview = await send(MIA, CARD, 'preview', 300)
    saved = await save(MIA, CARD, S1, 0, preview.photo, [number], { save: SAVE, notes: 'A quiet night' })
    const owner = (await one('select count(*)::int n from storage.objects where owner is not null or owner_id is not null')).n
    return (early === 'missing' && done.bytes === 700 && saved.status === 'saved' && saved.revision === 1 && saved.photos.join() === number && owner === 0) || JSON.stringify({ early, done, saved, owner })
  })
  await step('MIG-135: the same save sent again is answered the same and done once', async () => {
    const again = await save(MIA, CARD, S1, 0, preview.photo, [photo.photo], { save: SAVE, notes: 'A quiet night' })
    return (JSON.stringify(again) === JSON.stringify(saved) && (await one('select revision r from public.journal_cards where id = $1', [CARD])).r === 1) || JSON.stringify(again)
  })
  await step('MIG-135: another member, an administrator, a visitor and the server role read no card and no photo; nobody writes a row', async () => {
    const seen = async (role, who, table) => { let c = 0; const e = await failure(async () => { c = await as(role, who, async () => (await one(`select count(*)::int n from public.${table}`)).n) }); return e ? e.code : c }
    const counts = []
    for (const table of ['journal_cards', 'journal_photos']) for (const [role, who] of [['authenticated', NOA], ['authenticated', ADMIN], ['anon', null], ['service_role', null]]) counts.push(await seen(role, who, table))
    // The administrator's own reserved photo of the first step is the only row they see.
    const writes = []
    for (const sql of [`update public.journal_cards set notes = 'x'`, 'delete from public.journal_cards', `delete from public.journal_photos`, `insert into public.journal_photos (id, user_id, meant_for, kind, bytes) values (gen_random_uuid(), '${MIA}', gen_random_uuid(), 'photo', 1)`]) writes.push((await failure(() => member(MIA, () => q(sql))))?.code)
    const own = await seen('authenticated', MIA, 'journal_cards')
    return (counts.join() === '0,0,42501,42501,0,1,42501,42501' && writes.every((c) => c === '42501') && own === 1) || JSON.stringify({ counts, writes, own })
  })
  await step('MIG-135: another member cannot save, delete or send into a card of somebody else, and learns nothing about it', async () => {
    const p = await send(NOA, next(), 'preview', 10)
    const r = [(await save(NOA, CARD, S1, 1, p.photo, [])).status, (await call(NOA, 'delete_journal_card', [CARD, 1])).status, (await reserve(NOA, next(), CARD, 'photo', 10)).status, (await reserve(NOA, photo.photo, CARD, 'photo', 700)).status, (await call(NOA, 'confirm_journal_photo', [photo.photo])).status]
    return r.join() === 'not_found,not_found,conflict,conflict,missing' || r.join()
  })
  await step('MIG-136: in the store a member reads their own files and adds only where a photo waits; nobody changes or deletes one', async () => {
    const names = (who, role = 'authenticated') => as(role, who, async () => (await q(`select name from storage.objects where bucket_id = 'journal' order by name`)).map((r) => r.name))
    const mine = await names(MIA), noas = await names(NOA), admins = await names(ADMIN), visitors = await names(null, 'anon')
    const add = (who, name) => failure(() => member(who, () => q(`insert into storage.objects (bucket_id, name) values ('journal', $1)`, [name])))
    const waiting = next(), place = await reserve(MIA, waiting, CARD, 'photo', 50)
    const byOther = await add(NOA, `${place.file}.jpg`), anyName = await add(MIA, `${next()}.jpg`), right = await add(MIA, `${place.file}.jpg`)
    const gone = await member(MIA, async () => (await q(`delete from storage.objects where bucket_id = 'journal' returning name`)).length)
    const moved = await member(MIA, async () => (await q(`update storage.objects set name = 'x' where bucket_id = 'journal' returning name`)).length)
    const bucket = await one(`select public, file_size_limit::int l, allowed_mime_types t from storage.buckets where id = 'journal'`)
    return (mine.length === 2 && noas.length === 1 && !mine.includes(noas[0]) && admins.length === 0 && visitors.length === 0 && byOther && anyName && !right && gone === 0 && moved === 0
      && bucket.public === false && bucket.l === MB && bucket.t.join() === 'image/jpeg') || JSON.stringify({ mine, noas, admins, visitors, byOther: byOther?.message, anyName: anyName?.message, right: right?.message, gone, moved, bucket })
  })
  await step('MIG-135: a card is for a show the member went to: not a later one, not one without "going", not one that is gone, and one card for a show', async () => {
    const r = []
    for (const s of [FUTURE, S3, next()]) { const c = next(), p = await send(MIA, c, 'preview', 10); r.push((await save(MIA, c, s, 0, p.photo, [])).status) }
    const c = next(), p = await send(MIA, c, 'preview', 10), second = await save(MIA, c, S1, 0, p.photo, [])
    return (r.join() === 'not_attended,not_attended,not_attended' && second.status === 'card_exists' && second.card === CARD) || JSON.stringify({ r, second })
  })
  await step('MIG-152: a cancelled show gets no new card, and one that is restored does; a card and its photos outlive what becomes of the show', async () => {
    const mark = (s, status) => db.query("update public.shows set lifecycle_status = $2, lifecycle_changed_at = now() where id = $1", [s, status])
    const kept = () => one('select (select count(*)::int from public.journal_cards where id = $1) cards, (select count(*)::int from public.journal_photos where card_id = $1) photos', [CARD])
    const before = JSON.stringify(await kept()), r = []
    for (const status of ['cancelled', 'postponed']) {
      await mark(S2, status); await mark(S1, status)
      const c = next(), p = await send(MIA, c, 'preview', 10)
      r.push((await save(MIA, c, S2, 0, p.photo, [])).status, JSON.stringify(await kept()) === before)
    }
    await mark(S1, null); await mark(S2, null)
    // Moved to a day still to come it waits for that day.
    await db.query("update public.shows set date_time = date_time + interval '30 days' where id = $1", [S2])
    const early = next(), q1 = await send(MIA, early, 'preview', 10)
    r.push((await save(MIA, early, S2, 0, q1.photo, [])).status)
    await db.query("update public.shows set date_time = date_time - interval '30 days' where id = $1", [S2])
    const c = next(), p = await send(MIA, c, 'preview', 10), saved = await save(MIA, c, S2, 0, p.photo, [])
    r.push(saved.status, (await call(MIA, 'delete_journal_card', [c, 1])).status)
    return r.join() === 'not_attended,true,not_attended,true,not_attended,saved,deleted' || r.join()
  })
  await step('MIG-135: a save on an old revision changes nothing and says which revision stands', async () => {
    const p2 = await send(MIA, CARD, 'preview', 310), p3 = await send(MIA, CARD, 'preview', 320)
    const first = await save(MIA, CARD, S1, 1, p2.photo, [photo.photo], { notes: 'phone' }), late = await save(MIA, CARD, S1, 1, p3.photo, [photo.photo], { notes: 'computer' })
    const notes = (await one('select notes from public.journal_cards where id = $1', [CARD])).notes
    const listedOld = await listed(preview.file); preview = p2
    return (first.revision === 2 && late.status === 'revision' && late.revision === 2 && notes === 'phone' && listedOld) || JSON.stringify({ first, late, notes, listedOld })
  })
  await step('MIG-135: a photo the card names but that is not there stops the save, and nothing is lost', async () => {
    const ghost = next(), other = await send(MIA, next(), 'photo', 10), r = await save(MIA, CARD, S1, 2, preview.photo, [photo.photo, ghost, other.photo])
    return (r.status === 'missing_photos' && r.photos.sort().join() === [ghost, other.photo].sort().join() && !(await listed(photo.file))) || JSON.stringify(r)
  })
  await step('MIG-135: a photo taken off a card goes to the list only with the save, is due a day later, and its number never comes back', async () => {
    const p = await send(MIA, CARD, 'preview', 330), before = await listed(photo.file)
    const r = await save(MIA, CARD, S1, 2, p.photo, []), old = preview; preview = p
    const due = await one(`select due_at > now() + interval '23 hours' later from private.journal_file_removals where file = $1`, [photo.file])
    const back = await save(MIA, CARD, S1, 3, p.photo, [photo.photo])
    return (!before && r.revision === 3 && due.later && await listed(old.file) && back.status === 'missing_photos') || JSON.stringify({ before, r, due, back })
  })
  await step('MIG-135: a card too large, a card without its picture and thirteen photos are refused without a word of the member in the error', async () => {
    const p = preview.photo, errors = []
    for (const more of [{ notes: 'secret '.repeat(2000) }, { layout: { a: 'secret'.repeat(20000) } }]) errors.push(await failure(() => save(MIA, CARD, S1, 3, p, [], more)))
    errors.push(await failure(() => save(MIA, CARD, S1, 3, null, []))); errors.push(await failure(() => save(MIA, CARD, S1, 3, p, Array.from({ length: 13 }, next))))
    return errors.every((e) => e?.code === '22023' && !/secret/.test(`${e.message}${e.detail ?? ''}`)) || JSON.stringify(errors.map((e) => e?.message))
  })

  await step('MIG-135: only administrators read the totals and set the limits, and the change is in the audit log', async () => {
    const refused = [await failure(() => call(MIA, 'admin_journal_store', [])), await failure(() => call(MIA, 'set_journal_limits', [5, 1000])), await failure(() => call(ADMIN, 'set_journal_limits', [0, 1000]))].map((e) => e?.code).join()
    const now = await call(ADMIN, 'set_journal_limits', [1, 100])
    const log = await one(`select changes from private.audit_changes where entity_label = 'Journal limits'`)
    const words = Object.keys(now).sort().join()
    return (refused === '42501,42501,22023' && now.member_mb === 1 && log.changes.member_mb.from === 250 && log.changes.store_mb.to === 100 && words === 'member_mb,notice_percent,state,stop_percent,store_mb,tidying,used') || JSON.stringify({ refused, now, log })
  })
  await step('MIG-135: a full member can still change cards, swap a photo for a smaller one and take one off, but not add one', async () => {
    await call(ADMIN, 'set_journal_limits', [250, 100])
    const a = await send(MIA, CARD, 'photo', 900000), b = await send(MIA, CARD, 'photo', 900000), p = await send(MIA, CARD, 'preview', 400)
    const full = await save(MIA, CARD, S1, 3, p.photo, [a.photo, b.photo])
    await call(ADMIN, 'set_journal_limits', [1, 100])
    const storage = await call(MIA, 'my_journal_storage', [])
    const c = await send(MIA, CARD, 'photo', 800000), d = await send(MIA, CARD, 'photo', 700000), views = []
    for (let i = 0; i < 4; i++) views.push((await send(MIA, CARD, 'preview', 401)).photo)
    const more = await save(MIA, CARD, S1, 4, views[0], [a.photo, b.photo, d.photo])
    const words = await save(MIA, CARD, S1, 4, views[1], [a.photo, b.photo], { notes: 'still mine' })
    const swap = await save(MIA, CARD, S1, 5, views[2], [a.photo, c.photo])
    const less = await save(MIA, CARD, S1, 6, views[3], [c.photo])
    return (full.status === 'saved' && storage.reason === 'member' && storage.used === 1800000 && more.status === 'member_full' && words.revision === 5 && swap.revision === 6 && less.revision === 7) || JSON.stringify({ full, storage, more, words, swap, less })
  })
  await step('MIG-135: the store shows notice at 70 percent; at 90 it takes no new photo, and a saved card can still be changed', async () => {
    await call(ADMIN, 'set_journal_limits', [250, 100])
    const used = (await call(ADMIN, 'admin_journal_store', [])).used
    const fill = async (bytes) => { while (bytes > 0) { const part = Math.min(bytes, 1000 * MB); await db.query('insert into private.journal_file_removals (file, bytes) values (gen_random_uuid(), $1)', [part]); bytes -= part } }
    await fill(71 * MB - used); const notice = (await call(ADMIN, 'admin_journal_store', [])).state
    await fill(20 * MB); const stopped = (await call(ADMIN, 'admin_journal_store', [])).state
    const photoNow = (await reserve(MIA, next(), CARD, 'photo', 10)).status, p = await send(MIA, CARD, 'preview', 402)
    const keep = (await q(`select id from public.journal_photos where card_id = $1 and kind = 'photo'`, [CARD])).map((r) => r.id)
    const edit = await save(MIA, CARD, S1, 7, p.photo, keep, { notes: 'store full' }), reason = (await call(MIA, 'my_journal_storage', [])).reason
    await db.query(`delete from private.journal_file_removals where bytes >= $1`, [15 * MB])
    return (notice === 'notice' && stopped === 'stopped' && photoNow === 'store_full' && reason === 'store' && edit.revision === 8) || JSON.stringify({ used, notice, stopped, photoNow, reason, edit })
  })

  await step('MIG-135: the tidying is for the server only, takes only what is due, never the same file twice, and keeps a file that is still there', async () => {
    const refused = [await failure(() => call(ADMIN, 'take_journal_files_to_delete', [10])), await failure(() => call(ADMIN, 'finish_journal_tidying', [[], 0]))].map((e) => e?.code).join()
    const take = () => server(async () => (await one('select public.take_journal_files_to_delete(500) r')).r)
    const early = await take()
    await db.query(`update private.journal_file_removals set due_at = now() - interval '1 minute'`)
    const waiting = await send(NOA, next(), 'photo', 20); await db.query(`update public.journal_photos set created_at = now() - interval '2 days' where id = $1`, [waiting.photo])
    const due = await take(), second = await take()
    const kept = (await q('select file from public.journal_photos where card_id is not null')).map((r) => r.file)
    const [stays, ...gone] = due.filter((f) => f !== waiting.file)
    if (!(await one(`select 1 x from storage.objects where name = $1`, [`${stays}.jpg`]))) await put(stays, null, 1)
    await db.query(`delete from storage.objects where name = any ($1)`, [gone.map((f) => `${f}.jpg`)])
    await server(() => q('select public.finish_journal_tidying($1, 1)', [due]))
    const s = (await call(ADMIN, 'admin_journal_store', [])).tidying
    return (refused === '42501,42501' && early.length === 0 && due.length > 5 && second.length === 0 && !kept.some((f) => due.includes(f)) && await listed(waiting.file) && await listed(stays)
      && !(await listed(gone[0])) && s.last_deleted === gone.length && s.last_failures === 1 && s.waiting_files === 2) || JSON.stringify({ refused, early, due: due.length, second, s })
  })
  await step('MIG-135: files that nothing names are counted for administrators and never deleted', async () => {
    const name = next(); await put(name, null, 5); await db.query(`update storage.objects set created_at = now() - interval '3 days' where name = $1`, [`${name}.jpg`])
    const s = (await call(ADMIN, 'admin_journal_store', [])).tidying.stray_files, due = await server(async () => (await one('select public.take_journal_files_to_delete(500) r')).r)
    return (s === 1 && !due.includes(name)) || JSON.stringify({ s, due })
  })

  await step('MIG-135: a show deleted for good leaves the card with its words, facts and photos, and it can still be changed', async () => {
    const c = next(), a = await send(MIA, c, 'photo', 600), p = await send(MIA, c, 'preview', 50), p2 = await send(MIA, c, 'preview', 51)
    await save(MIA, c, S2, 0, p.photo, [a.photo], { facts: { showName: 'Two' }, notes: 'kept' })
    await removeShowsPermanently(db, ADMIN, S2)
    const row = await one('select show_id, notes, facts from public.journal_cards where id = $1', [c])
    const edit = await save(MIA, c, null, 1, p2.photo, [a.photo], { facts: { showName: 'Two' }, notes: 'kept, changed' })
    return (row.show_id === null && row.notes === 'kept' && row.facts.showName === 'Two' && edit.revision === 2) || JSON.stringify({ row, edit })
  })
  await step('MIG-137: turned off again: cards stay readable and can be deleted, nothing new is saved, and a save whose answer was lost is still answered', async () => {
    const c = await one(`select id, last_save, revision from public.journal_cards where user_id = $1 and show_id is null`, [MIA])
    await turn(ADMIN, 'journal', false)
    const read = await member(MIA, async () => (await one('select count(*)::int n from public.journal_cards')).n), view = (await one(`select id from public.journal_photos where card_id = $1 and kind = 'preview'`, [c.id])).id
    const lost = await save(MIA, c.id, null, 1, view, [], { save: c.last_save }), fresh = await save(MIA, c.id, null, 2, view, []), wrong = await call(MIA, 'delete_journal_card', [c.id, 1]), gone = await call(MIA, 'delete_journal_card', [c.id, 2])
    await turn(ADMIN, 'journal', true)
    const files = (await one('select count(*)::int n from public.journal_photos where meant_for = $1', [c.id])).n
    return (read === 2 && lost.status === 'saved' && fresh.status === 'off' && wrong.status === 'revision' && gone.status === 'deleted' && files === 0) || JSON.stringify({ read, lost, fresh, wrong, gone, files })
  })
  await step('MIG-137: the wall or the crate is remembered for the member, and nothing else is accepted', async () => {
    const saved = await call(MIA, 'set_my_journal_view', ['crate']), wrong = await failure(() => call(MIA, 'set_my_journal_view', ['heap'])), seen = await member(NOA, async () => (await q('select journal_view from public.member_preferences where journal_view is not null')).length)
    return (saved === 'crate' && wrong?.code === '22023' && seen === 0) || JSON.stringify({ saved, wrong: wrong?.message, seen })
  })

  await step('MIG-137: joining two accounts moves the cards; where both have a card for a show, the second stays as a keepsake', async () => {
    for (const [user, name] of [[KAY, 'kept_journal'], [DEE, 'dup_journal']]) await member(user, () => one('select public.set_my_username($1)', [name]))
    const ids = []
    for (const user of [KAY, DEE]) { const c = next(), a = await send(user, c, 'photo', 600), p = await send(user, c, 'preview', 50); await save(user, c, S1, 0, p.photo, [a.photo], { notes: user }); ids.push(c) }
    await db.query(`update auth.users set banned_until = now() + interval '30 days' where id = $1`, [DEE])
    const plan = (await one('select private.preview_consolidation($1, $2) r', [KAY, DEE])).r
    await db.query('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false)', [KAY, DEE, ADMIN, 'signed_in_to_both', plan.digest, 'keep kept_journal retire dup_journal'])
    const cards = await q('select id, show_id, notes from public.journal_cards where user_id = $1 order by created_at', [KAY])
    const left = (await one('select (select count(*) from public.journal_cards where user_id = $1)::int + (select count(*) from public.journal_photos where user_id = $1)::int n', [DEE])).n
    const photos = (await one('select count(*)::int n from public.journal_photos where user_id = $1 and card_id = any ($2)', [KAY, ids])).n
    const archived = (await one(`select count(*)::int n from private.consolidation_archive where source = 'journal_cards'`)).n
    return (cards.length === 2 && cards.find((c) => c.id === ids[0]).show_id === S1 && cards.find((c) => c.id === ids[1]).show_id === null && cards.find((c) => c.id === ids[1]).notes === DEE && left === 0 && photos === 4 && archived >= 1) || JSON.stringify({ cards, left, photos, archived })
  })
  await step('MIG-137: an account with a card is not an unused account, and removing the member lists every file', async () => {
    const c = next(), p = await send(NOA, c, 'preview', 60); await save(NOA, c, S1, 0, p.photo, [])
    await db.query('delete from public.rsvps where user_id = $1', [NOA])
    const hold = (await one('select private.account_lifecycle_hold($1) r', [NOA])).r
    const files = (await q('select file from public.journal_photos where user_id = $1', [NOA])).map((r) => r.file)
    const direct = await failure(() => db.query('delete from auth.users where id = $1', [NOA]))
    await member(NOA, () => one('select public.set_my_username($1)', ['noa_gone']))
    const digest = (await call(ADMIN, 'admin_member_removal_preview', [NOA])).digest
    await call(ADMIN, 'admin_remove_member', [NOA, 'noa_gone', digest])
    await db.query('delete from auth.users where id = $1', [NOA])
    const all = []; for (const f of files) all.push(await listed(f))
    const rows = (await one('select count(*)::int n from public.journal_cards where user_id = $1', [NOA])).n
    return (hold === 'member' && !!direct && files.length > 0 && all.every(Boolean) && rows === 0) || JSON.stringify({ hold, direct: direct?.message, files, all, rows })
  })
}
