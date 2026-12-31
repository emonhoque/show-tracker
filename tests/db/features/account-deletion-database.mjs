// V2.3.7 (MIG-174): an account goes for good, and a restored backup does not bring it back. The members come from the checks of the export, which fill
// every place a member can have something. A new table with rows of a member fails here until it is filled there and handled by private.erase_account.
import { seedFullMembers } from './personal-export-database.mjs'
import { accountSessions, sha } from './account-states-database.mjs'

// Columns with the number of an account and no foreign key. Whoever acted stays as a number that belongs to nobody; the rest goes with its parent row.
const WITHOUT_KEY = {
  'private.apple_music_release_matching.changed_by': 'who acted', 'private.apple_music_release_runs.started_by': 'who acted', 'private.audit_events.actor_id': 'who acted; the name is taken away',
  'private.badge_holds.decided_by': 'who acted', 'private.data_transfers.created_by': 'who acted', 'private.feature_settings.changed_by': 'who acted', 'private.invitation_email_sends.requested_by': 'who acted',
  'private.member_removals.removed_by': 'who acted', 'private.notification_events.actor_id': 'who acted', 'private.registration_policy_audit.changed_by': 'who acted; the name is taken away', 'private.show_imports.created_by': 'who acted',
  'public.rsvp_guests.user_id': 'goes with the answer to the show', 'public.show_attendance_entries.user_id': 'goes with the artists they saw',
}
// Shared, or addresses for the store: the check writes its mark there, a real one says nothing about a person.
const SHARED = /^(public\.music_references|private\.unused_pictures): /

export async function accountDeletionChecks(db, ok) {
  const { q, one, signIn, call, server, failure, storesAgree } = accountSessions(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const every = (facts) => facts.every(Boolean) || { failed: facts.map((fact, i) => (fact ? null : i)).filter((i) => i !== null) }
  const { ADA, BEN, CAL, NIGHT, DAY } = await seedFullMembers(db)
  await q('update auth.users set email_confirmed_at = now()')
  await q(`insert into auth.identities (provider, provider_id, user_id, identity_data) values ('google', 'ben-google', $1, '{"email": "benmark-other@example.test", "email_verified": true}')`, [BEN])
  const ada = await signIn(ADA), ben = await signIn(BEN)
  await q(`update public.profiles set avatar_url = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/' || $2 || '/me.webp' where id = $1`, [BEN, sha(BEN)])
  await call(ben, 'set_my_username', 'benmark_one'); await call(ben, 'set_my_username', 'benmark_two')
  await q(`update private.account_functions set is_on = true where name = 'deletion'`)
  await storesAgree()

  /** Every column that refers to an account: by a foreign key, or by its name. */
  const columns = await q(`select distinct n.nspname || '.' || c.relname as t, a.attname as c from pg_attribute a join pg_class c on c.oid = a.attrelid and c.relkind = 'r' join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private', 'auth') and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype
      and (a.attname ~ '(user_id|member_id|_by|actor_id|requester|author)$' or exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and a.attnum = any (k.conkey) and k.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)))
    order by 1, 2`)
  const held = async (user) => { const found = []; for (const { t, c } of columns) if ((await one(`select exists (select 1 from ${t} where ${c} = $1) e`, [user])).e) found.push(`${t}.${c}`); return found }
  /** Every row of every table that says one of these texts anywhere. */
  const tables = (await q(`select n.nspname || '.' || c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname in ('public', 'private', 'auth') order by 1`)).map((r) => r.t)
  const rowsWith = async (...texts) => { const found = []; for (const t of tables) for (const { r } of await q(`select x::text as r from ${t} x where x::text ilike any ($1)`, [texts.map((text) => `%${text}%`)])) found.push(`${t}: ${r}`); return found }
  const shared = async () => JSON.stringify(await one(`select (select jsonb_agg(to_jsonb(s) - 'updated_at' order by s.id) from public.shows s) shows, (select jsonb_agg(a.id order by a.id) from public.artists a) artists,
    (select jsonb_agg(v.id order by v.id) from public.venues v) venues, (select jsonb_agg(l order by l.id) from public.show_lineup l) lineup, (select jsonb_agg(r order by r.id) from public.shows r where false) x`))

  await step('the plan comes first: nothing is deleted before its day, and nothing before the plan is copied outside the database', async () => {
    await server('request_deletion_code', BEN, ben.session, sha('1')); await server('plan_own_deletion', BEN, ben.session, sha('1'), 'BENMARK was too busy')
    const early = await server('delete_due_account')
    await q(`update private.account_deletions set planned_at = now() - interval '14 days', due_at = now() - interval '1 second'`)
    const uncopied = await server('delete_due_account')
    const [record] = await q('select * from public.account_records_to_write(10)')
    const rows = await q('select user_sha256, state from private.deletion_records where written_at is null')
    await server('account_record_written', record.name.replace(/\d{12}\.json$/, '000000000000.json'))
    const stale = await server('delete_due_account')
    await server('account_record_written', record.name)
    return every([early.status === 'none', uncopied.status === 'none', record.record.state === 'planned', rows.length === 1 && rows[0].user_sha256 === sha(BEN) && rows[0].state === 'planned', stale.status === 'none', (await q('select 1 from private.deletion_records where written_at is null')).length === 0])
  })
  await q(`insert into private.account_suspensions (user_id, suspended_by, reason) values ($1, $2, 'BENMARK reason')`, [BEN, ADA])
  const appeal = (await one(`insert into private.account_appeals (user_id, about, decision_id, message) values ($1, 'suspension', gen_random_uuid(), 'BENMARK appeal') returning id`, [BEN])).id
  await q('select private.tell_administrators($1, $2)', [appeal, `appeal:${appeal}`])
  const calBefore = (await rowsWith(CAL, 'calmark', 'pe-cal')).filter((r) => !/audit_|"?updated_at/.test(r)), sharedBefore = await shared(), dump = await db.dumpDataDir('none')
  await step('a full administrator is never deleted, whatever a row says', async () => {
    await q('alter table public.app_admins disable trigger app_admins_open_account'); await q('insert into public.app_admins (user_id) values ($1)', [BEN])
    const none = await server('delete_due_account'); await q('delete from public.app_admins where user_id = $1', [BEN]); await q('alter table public.app_admins enable trigger app_admins_open_account')
    return none.status === 'none'
  })
  await step('an open appeal holds it, whichever decision it is about', async () => {
    const none = await server('delete_due_account'); await q(`update private.account_appeals set state = 'declined', answer = 'BENMARK no', answered_at = now() where user_id = $1`, [BEN])
    // Suspended after the member's own plan: it waits for an administrator too, who has reviewed it here. account-records-database.mjs looks at that itself.
    const held = await server('delete_due_account'); await q('update private.account_deletions set reviewed_at = clock_timestamp(), reviewed_by = $2 where user_id = $1', [BEN, ADA])
    return none.status === 'none' && held.status === 'none'
  })
  const ZOE = 'fe000000-0000-4000-8000-0000000000ab'
  await step('one that cannot be deleted does not stop the next: it stays whole, is noted without a word about the person, administrators are told, and it is tried again a day later', async () => {
    await q(`insert into public.invitations (email, token_hash, expires_at) values ('zoe@example.test', encode(extensions.digest('zoe', 'sha256'), 'hex'), now() + interval '7 days')`)
    await q(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'zoe@example.test', '{"provider":"email"}', '{"invite_token":"zoe","display_name":"Zoe"}')`, [ZOE])
    await q(`insert into private.account_deletions (user_id, by_member, planned_at, due_at) values ($1, true, now() - interval '15 days', now() - interval '1 day')`, [ZOE])
    await q(`select private.note_deletion($1, 'planned', true, now())`, [ZOE]); await q('update private.deletion_records set written_at = now()')
    await q('create table private.forgotten (user_id uuid references auth.users (id))'); await q('insert into private.forgotten values ($1)', [ZOE])
    await db.exec('begin'); const first = await server('delete_due_account'); await db.exec('rollback')
    // Without the other one, so that this says what happens to the one that fails.
    await q(`update private.account_deletions set failed_at = now(), failure = 'x' where user_id = $1`, [BEN])
    const alone = await server('delete_due_account'), row = await one('select failure, failed_at from private.account_deletions where user_id = $1', [ZOE]), whole = await held(ZOE)
    const soon = await server('delete_due_account'), told = await q(`select user_id, title, body from public.notifications where kind = 'account.deletion_failed'`), seen = (await one('select private.account_condition($1) c', [ZOE])).c
    // One that takes longer than a call may is the same.
    await db.exec('create function private.too_long() returns trigger language plpgsql as $$ begin raise query_canceled; end $$; create trigger too_long before delete on private.forgotten for each row execute function private.too_long()')
    await q('alter table private.forgotten drop constraint forgotten_user_id_fkey, add constraint forgotten_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade'); await q(`update private.account_deletions set failed_at = failed_at - interval '25 hours' where user_id = $1`, [ZOE])
    const slow = await server('delete_due_account'), slowWhy = (await one('select failure from private.account_deletions where user_id = $1', [ZOE])).failure
    await q('drop table private.forgotten'); await q('drop function private.too_long()'); await q(`update private.account_deletions set failed_at = failed_at - interval '25 hours' where user_id = $1`, [ZOE])
    const later = await server('delete_due_account'); await q('update private.account_deletions set failed_at = null, failure = null where user_id = $1', [BEN])
    return every([first.status === 'deleted' && first.failed === 1 && first.email === 'pe-ben@example.test', alone.status === 'none' && alone.failed === 1, row.failure === '23503 forgotten', whole.length > 1, soon.failed === 0, told.length === 1 && told[0].user_id === ADA && !/Zoe/.test(JSON.stringify(told)),
      seen.deletion.failed === true, slow.failed === 1 && slowWhy === '57014', later.status === 'deleted' && later.email === 'zoe@example.test'])
  })
  await step('the job deletes one account whose day has come and returns the address for one last email', async () => {
    const done = await server('delete_due_account'), next = await server('delete_due_account')
    return (done.status === 'deleted' && done.email === 'pe-ben@example.test' && next.status === 'none') || { done, next }
  })
  await step('nothing anywhere leads to the person: not their number, name, address, notes or pictures', async () => {
    const left = await rowsWith(BEN, 'benmark', 'pe-ben', 'Ben <b>')
    const others = left.filter((r) => !/^private\.(deletion_feedback|audit_events|audit_changes): /.test(r) && !SHARED.test(r))
    // The audit log keeps the number of an event's author, which belongs to nobody now, and no name.
    const log = left.filter((r) => /^private\.audit_/.test(r) && /benmark|pe-ben|Ben </i.test(r))
    return (others.length === 0 && log.length === 0) || { others: others.map((r) => r.slice(0, 260)), log: log.map((r) => r.slice(0, 400)) }
  })
  await step('every column that names an account lets go of it: by its foreign key, or it is listed above with the reason', async () => {
    const free = new Set((await q(`select n.nspname || '.' || c.relname || '.' || a.attname as x from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and k.conkey = array[a.attnum]
      where k.contype = 'f' and k.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)`)).map((r) => r.x))
    const open = columns.map(({ t, c }) => `${t}.${c}`).filter((name) => !free.has(name) && !WITHOUT_KEY[name])
    return open.length === 0 || open
  })
  await step('what the member said on leaving is kept without who or when, and shown only together with two others', async () => {
    const rows = await q('select to_jsonb(f) r from private.deletion_feedback f'), alone = await call(ada, 'admin_deletion_feedback')
    await q(`insert into private.deletion_feedback (feedback) values ('One'), ('Two')`); await db.exec('begin'); await q('select private.erase_account($1, true)', [CAL]); const three = await call(ada, 'admin_deletion_feedback').catch((e) => e.message); await db.exec('rollback')
    await q(`delete from private.deletion_feedback where feedback in ('One', 'Two')`)
    return every([rows.length === 1, Object.keys(rows[0].r).sort().join() === 'feedback,id,shown', alone.length === 0, Array.isArray(three)])
  })
  await step('shared records and the other member’s are exactly as before', async () => {
    const calAfter = (await rowsWith(CAL, 'calmark', 'pe-cal')).filter((r) => !/audit_|"?updated_at/.test(r))
    const lost = calBefore.filter((r) => !calAfter.includes(r)), added = calAfter.filter((r) => !calBefore.includes(r))
    return (lost.length === 0 && added.length === 0 && (await shared()) === sharedBefore) || { lost: lost.map((r) => r.slice(0, 300)), added: added.map((r) => r.slice(0, 300)), shared: (await shared()) === sharedBefore }
  })
  await step('the profile picture is listed for the store at once; merchandise pictures only once that is turned on, and never one in use', async () => {
    const take = () => db.query('select url, kind from public.take_unused_pictures(50)').then((r) => r.rows)
    const first = await take(), again = await take()
    await q(`update private.unused_pictures set taken_at = null, listed_at = now() - interval '2 days'`)
    const off = await take()
    await q(`update private.account_functions set is_on = true where name = 'picture_cleanup'`)
    await q(`update private.unused_pictures set taken_at = null`)
    // Only an address of the upload form is listed: a member can write any other there.
    const OURS = 'https://example.test/merch/2026/12/1798600000000-benmark1.jpg'
    const item = (await one('select id from public.merch_items where user_id = $1', [CAL])).id
    await q(`insert into public.merch_item_images (merch_item_id, image_url, display_order) values ($1, $2, 3)`, [item, OURS])
    const used = await take()
    await q('delete from public.merch_item_images where image_url = $1', [OURS]); await q(`update private.unused_pictures set taken_at = null, listed_at = now() - interval '2 days'`)
    const on = await take()
    await server('finish_unused_pictures', on.map((p) => p.url))
    return every([first.length === 1 && first[0].kind === 'avatar', again.length === 0, off.every((p) => p.kind === 'avatar'), !used.some((p) => p.kind === 'merch'), on.length === 2 && on.some((p) => p.url === OURS) && on.some((p) => p.kind === 'avatar'), (await q('select 1 from private.unused_pictures')).length === 0])
  })
  await step('the same address can be invited and join again as a new account, with nothing of before', async () => {
    const again = 'fe000000-0000-4000-8000-0000000000aa'
    await q(`insert into public.invitations (email, token_hash, expires_at) values ('pe-ben@example.test', encode(extensions.digest('again', 'sha256'), 'hex'), now() + interval '7 days')`)
    await q(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'pe-ben@example.test', '{"provider":"email"}', '{"invite_token":"again","display_name":"Ben"}')`, [again])
    const me = await signIn(again)
    const name = (await one('select username from public.profiles where id = $1', [again])).username
    await call(me, 'set_my_username', 'benmark_one'); await call(await signIn(CAL), 'set_my_username', 'benmark_two') // their old names are free, for them and for anybody
    const names = (await q("select user_id from public.member_usernames where username like 'benmark%' order by username")).map((row) => row.user_id).join()
    return every([(await q('select 1 from public.rsvps where user_id = $1', [again])).length === 0, (await call(me, 'my_account_status')).deletion === null, name === null || typeof name === 'string', names === [again, CAL].join(), (await held(again)).every((c) => /profiles|users|invitations|audit|usernames|sessions|preferences|introduc/.test(c)) || (await held(again))])
  })
  await step('an administrator can no longer remove a member at once', async () => {
    const plan = await call(ada, 'admin_member_removal_preview', CAL)
    return (await failure(() => call(ada, 'admin_remove_member', CAL, plan.confirm_with, plan.digest)))?.hint === 'planned_only'
  })

  await step('while deletion is off, a member who has appealed is not removed before the answer; removing one leaves a record', async () => {
    await db.exec('begin'); await q(`update private.account_functions set is_on = false where name = 'deletion'`)
    await q(`insert into private.account_appeals (user_id, about, decision_id, message) values ($1, 'suspension', gen_random_uuid(), 'Wait')`, [CAL])
    await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [ADA, JSON.stringify({ sub: ADA, role: 'authenticated', session_id: ada.session })])
    await db.exec('savepoint s')
    const remove = async () => { const { r } = await one('select public.admin_member_removal_preview($1) r', [CAL]); return q('select public.admin_remove_member($1, $2, $3)', [CAL, r.confirm_with, r.digest]) }
    const held = await remove().then(() => 'removed', (e) => e.hint); await db.exec('rollback to savepoint s')
    await q(`update private.account_appeals set state = 'declined', answer = 'No', answered_at = now() where user_id = $1`, [CAL])
    const then = await remove().then(() => 'removed', (e) => e.message)
    const record = then !== 'removed' ? null : await one('select state from private.deletion_records where user_sha256 = $1', [sha(CAL)]); await db.exec('rollback')
    return (held === 'appeal_open' && then === 'removed' && record?.state === 'done') || { held, then, record }
  })
  await step('while deletion is off, a member whose deletion is on hold is not removed before the review, whatever holds it; with no hold a member is removed as before', async () => {
    const as = (user, session) => db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [user, JSON.stringify({ sub: user, role: 'authenticated', session_id: session })])
    const remove = async () => { const { r } = await one('select public.admin_member_removal_preview($1) r', [CAL]); return q('select public.admin_remove_member($1, $2, $3)', [CAL, r.confirm_with, r.digest]) }
    const there = async () => (await q('select 1 from auth.users u join public.profiles p on p.id = u.id where u.id = $1', [CAL])).length === 1
    const plan = (byMember = true) => q(`insert into private.account_deletions (user_id, by_member, planned_at, due_at, reason) values ($1, $2, now() - interval '2 days', now() + interval '12 days', $3)`, [CAL, byMember, byMember ? null : 'x'])
    const suspend = () => q('select public.admin_suspend_account($1, $2)', [CAL, 'x'])
    const outcomes = {}
    // Each case on its own: what is true of the account, and what the removal answers.
    for (const [name, prepare] of Object.entries({
      suspended: async () => { await plan(); await suspend() },
      restored: async () => { await plan(); await q('update private.account_deletions set restored_at = now() where user_id = $1', [CAL]) },
      'planned by an administrator, then suspended': async () => { await plan(false); await suspend() },
      reviewed: async () => { await plan(); await suspend(); await q('select public.admin_release_deletion($1)', [CAL]) },
      'suspension lifted': async () => { await plan(); await suspend(); await q('select public.admin_lift_suspension($1)', [CAL]) },
      'planned, no hold': plan, 'suspended, no deletion planned': suspend, 'neither': async () => {},
    })) {
      await db.exec('begin'); await q(`update private.account_functions set is_on = false where name = 'deletion'`); await as(ADA, ada.session)
      await prepare(); await db.exec('savepoint s')
      const answer = await remove().then(() => 'removed', (e) => `${e.code} ${e.hint}`); if (answer !== 'removed') await db.exec('rollback to savepoint s')
      outcomes[name] = `${answer}, ${await there() ? 'still here' : 'gone'}`; await db.exec('rollback')
    }
    const held = '23503 deletion_held, still here', gone = 'removed, gone'
    return JSON.stringify(Object.values(outcomes)) === JSON.stringify([held, held, held, gone, gone, gone, gone, gone]) || outcomes
  })
  await step('removing a member at once leaves no name either: not in what was written about a suspension and an appeal, nor in what administrators were told (A-01)', async () => {
    await db.exec('begin'); await q(`update private.account_functions set is_on = false where name = 'deletion'`)
    const acts = async (user, sql, args) => { await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [user, JSON.stringify({ sub: user, role: 'authenticated', session_id: ada.session })]); return one(sql, args) }
    await acts(ADA, 'select public.admin_suspend_account($1, $2)', [CAL, 'Calmark was rude'])
    const appeal = (await one(`insert into private.account_appeals (user_id, about, decision_id, message) select $1, 'suspension', s.id, 'Calmark is sorry' from private.account_suspensions s where s.user_id = $1 returning id`, [CAL])).id
    await q('select private.tell_administrators($1, $2)', [appeal, `appeal:${appeal}`]); await acts(ADA, `select public.admin_answer_appeal($1, 'declined', 'No, Calmark')`, [appeal])
    // Shows and timetables are shared; the made-up ones carry the mark in their titles.
    const mine = (rows) => rows.filter((r) => /^(private\.audit_|public\.notifications)/.test(r) && !/^private\.audit_changes: \([^)]*?,(show|timetable),/.test(r)), before = mine(await rowsWith('calmark')).length
    const { r } = await acts(ADA, 'select public.admin_member_removal_preview($1) r', [CAL]); await acts(ADA, 'select public.admin_remove_member($1, $2, $3)', [CAL, r.confirm_with, r.digest])
    const after = mine(await rowsWith('calmark')); await db.exec('rollback')
    return (before >= 3 && after.length === 0) || { before, after: after.map((x) => x.slice(0, 300)) }
  })
  await step('a joined duplicate that goes is noted as kept, so that a backup from before the joining keeps the person’s history; it goes for good with the account itself', async () => {
    const twin = 'fe000000-0000-4000-8000-0000000000ac', state = async () => (await one('select state from private.deletion_records where user_sha256 = $1', [sha(twin)]))?.state
    await db.exec('begin'); await q(`insert into private.account_consolidations (canonical_user_id, secondary_sha256, ownership_basis, counts) values ($1, $2, 'signed_in_to_both', '{}')`, [CAL, sha(twin)])
    await q(`select private.note_deletion($1, 'done', false, null)`, [twin]); const joined = await state()
    await q('select private.erase_account($1, true)', [CAL]); const after = await state(); await db.exec('rollback')
    return (joined === 'stopped' && after === 'done') || { joined, after }
  })

  // ---- A backup from before the deletion is restored
  const { PGlite } = await import('@electric-sql/pglite'); const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto'); const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp'); const { unaccent } = await import('@electric-sql/pglite/contrib/unaccent')
  const records = (await q('select kind, user_sha256, state, by_member, due_at, noted_at from private.account_records()'))
  const old = new PGlite({ loadDataDir: dump, extensions: { pgcrypto, uuid_ossp, unaccent } })
  await step('a restored backup holds the account again, until the copied records are applied; then it is gone, and who waited waits', async () => {
    const back = (await old.query('select 1 from auth.users where id = $1', [BEN])).rows.length
    const withCal = [...records, { kind: 'deletion', user_sha256: sha(CAL), state: 'planned', by_member: false, due_at: new Date(Date.now() + 9 * 864e5), noted_at: new Date() }, { kind: 'deletion', user_sha256: sha('nobody'), state: 'done', by_member: true, due_at: null, noted_at: new Date() }]
    const result = (await old.query('select private.reapply_account_records($1) r', [JSON.stringify(withCal)])).rows[0].r
    const twice = (await old.query('select private.reapply_account_records($1) r', [JSON.stringify(withCal)])).rows[0].r
    const mark = (await old.query('select raw_app_meta_data ->> \'account\' m from auth.users where id = $1', [CAL])).rows[0].m
    return (back === 1 && result.deleted === 1 && result.planned_again === 1 && twice.deleted === 0 && twice.planned_again === 0 && mark === 'leaving'
      && (await old.query('select 1 from auth.users where id = $1', [BEN])).rows.length === 0) || { back, result, twice, mark }
  })
  await step('a restored backup: who had kept the account since then keeps it, a plan whose day has passed waits for a review, an older record changes nothing, and every record is copied again', async () => {
    const plan = async (id) => (await old.query('select due_at from private.account_deletions where user_id = $1', [id])).rows[0]?.due_at, soon = new Date(Date.now() + 60_000), before = await plan(CAL)
    const apply = async (record) => (await old.query('select private.reapply_account_records($1) r', [JSON.stringify([{ kind: 'deletion', user_sha256: sha(CAL), by_member: false, due_at: null, ...record }])])).rows[0].r
    const older = await apply({ state: 'stopped', noted_at: new Date(Date.now() - 864e5) }), still = await plan(CAL)
    const late = await apply({ state: 'planned', due_at: new Date(Date.now() - 864e5), noted_at: soon }), hold = (await old.query('select private.deletion_held($1) h', [CAL])).rows[0].h
    const stayed = await apply({ state: 'stopped', noted_at: new Date(+soon + 1000) }), gone = await plan(CAL), mark = (await old.query("select raw_app_meta_data ? 'account' m from auth.users where id = $1", [CAL])).rows[0].m
    // The store beside the restored database may be new and empty.
    await old.query('update private.deletion_records set written_at = now()'); await old.query("select private.reapply_account_records('[]')")
    const copied = (await old.query('select count(*)::int n from private.deletion_records where written_at is not null')).rows[0].n
    return (copied === 0 && older.kept === 0 && String(still) === String(before) && late.planned_again === 1 && late.on_hold === 1 && late.deleted === 0 && hold === 'restored' && stayed.kept === 1 && gone === undefined && mark === false) || { copied, older, late, hold, stayed, gone, mark }
  })
  await old.close()
  void NIGHT; void DAY
}
