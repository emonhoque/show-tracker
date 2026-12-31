// V2.3.7 (MIG-173): suspended accounts, planned deletions, codes and appeals. Real grants and RLS, synthetic people. A step passes only when it
// returns exactly true. What Supabase Auth itself does with a suspended account is proved on a real one (tests/local-auth).
import { createHash, randomUUID } from 'node:crypto'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (family, n) => `ac${String(family).padStart(2, '0')}0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0, 1), ABE = id(0, 2), BEN = id(0, 3), CAL = id(0, 4), DEV = id(0, 5), EVE = id(0, 6)
const SHOW = id(1, 1), PAST = id(1, 2), ARTIST = id(2, 1)
export const sha = (text) => createHash('sha256').update(text).digest('hex')

/** Sessions as Supabase Auth keeps them, and requests that carry a token of one. */
export function accountSessions(db) {
  const s = dbSession(db)
  const signIn = async (user) => { const session = randomUUID(); await s.q('insert into auth.sessions (id, user_id) values ($1, $2)', [session, user]); return { user, session } }
  const as = async ({ user, session }, fn, headers) => {
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false), set_config('request.headers', $3, false)",
      [user, JSON.stringify({ sub: user, role: 'authenticated', session_id: session }), headers ? JSON.stringify(headers) : ''])
    try { return await fn() } finally {
      await db.exec('rollback').catch(() => {}); await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false), set_config('request.headers', '', false)")
    }
  }
  const run = async (name, args) => (await s.one(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join()}) r`, args)).r
  const call = (who, name, ...args) => as(who, () => run(name, args))
  const server = (name, ...args) => s.server(() => run(name, args))
  /** The comparison with the two stores outside the database (MIG-178) that has to come before each deletion. account-records-database.mjs looks at it itself. */
  const storesAgree = async () => {
    await s.q('update private.account_record_check set agreed = true, compared_at = now()')
    // The comparison that agrees is also what seals a database (MIG-188).
    await s.q('select private.seal_database()')
  }
  return { ...s, signIn, as, call, server, storesAgree }
}

export async function accountStatesChecks(db, ok) {
  const { q, one, signIn, as, call, server, failure, storesAgree } = accountSessions(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const every = (facts) => facts.every(Boolean) || { failed: facts.map((fact, i) => (fact ? null : i)).filter((i) => i !== null) }
  const refused = async (fn) => (await failure(fn))?.code ?? 'allowed'
  const hint = async (fn) => (await failure(fn))?.hint ?? 'allowed'
  const people = [[ADA, 'ac-ada', 'Ada Admin'], [ABE, 'ac-abe', 'Abe Admin'], [BEN, 'ac-ben', 'Ben'], [CAL, 'ac-cal', 'Cal'], [DEV, 'ac-dev', 'Dev'], [EVE, 'ac-eve', 'Eve']]
  await seedMembers(db, people.map(([user, mail, name]) => ({ id: user, email: `${mail}@example.test`, name })), [ADA, ABE])
  await q('update auth.users set email_confirmed_at = now()')
  await q(`insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'A night', now() + interval '9 days', '20:00', 'Hall', 'Boston')`, [SHOW])
  for (const user of [BEN, CAL, DEV]) await q(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [SHOW, user])
  await q('insert into public.rsvp_guests (show_id, user_id, guests) values ($1, $2, 2)', [SHOW, BEN])
  const ada = await signIn(ADA), abe = await signIn(ABE), cal = await signIn(CAL)
  const row = (user) => one('select banned_until, raw_app_meta_data ->> \'account\' as mark from auth.users where id = $1', [user])
  const sessions = async (user) => (await one('select count(*)::int n from auth.sessions where user_id = $1', [user])).n
  const sees = (who, table, column, user) => as(who, async () => (await one(`select count(*)::int n from public.${table} where ${column} = $1`, [user])).n)
  const names = (who) => as(who, async () => (await q('select display_name d from public.profiles order by 1')).map((r) => r.d).join())
  const conditionOf = async (user) => (await call(ada, 'list_registration_members', 0)).members.find((m) => m.id === user).condition

  await step('every account function starts turned off, and only the database can turn one on', async () => {
    const on = await call(cal, 'account_functions')
    return every([on.deletion === false, on.linking === false, (await q('select 1 from private.account_functions where is_on')).length === 0,
      (await refused(() => as(ada, () => q("update private.account_functions set is_on = true")))) === '42501'])
  })

  // ---- Suspension
  const ben = await signIn(BEN), benPhone = await signIn(BEN)
  await step('only a full administrator suspends: not a member, not a delegated administrator, not themselves, not another full administrator', async () => {
    await call(ada, 'set_admin_permissions', DEV, ['venues.manage'], [])
    const dev = await signIn(DEV)
    return every([(await refused(() => call(cal, 'admin_suspend_account', BEN, 'x'))) === '42501', (await refused(() => call(dev, 'admin_suspend_account', BEN, 'x'))) === '42501',
      (await hint(() => call(ada, 'admin_suspend_account', ADA, 'x'))) === 'self', (await hint(() => call(ada, 'admin_suspend_account', ABE, 'x'))) === 'administrator',
      (await hint(() => call(ada, 'admin_suspend_account', id(0, 99), 'x'))) === 'not_found', (await refused(() => call(ada, 'admin_suspend_account', BEN, '  '))) === '22023', (await sessions(BEN)) === 2])
  })
  await step('a suspension locks out at once: no session is left, and a token issued before reads and writes nothing', async () => {
    const before = await names(ben), result = await call(ada, 'admin_suspend_account', BEN, 'Sold tickets to members')
    const auth = await row(BEN)
    return every([before.includes('Cal'), result.status === 'suspended', auth.banned_until > new Date(Date.now() + 9e10), (await sessions(BEN)) === 0,
      (await names(ben)) === '', (await names(benPhone)) === '', (await sees(ben, 'rsvps', 'user_id', BEN)) === 0,
      (await refused(() => as(ben, () => q(`insert into public.artist_bucket_list (user_id, artist_id) values ($1, $1)`, [BEN])))) !== 'allowed',
      (await refused(() => call(ben, 'my_account_status'))) === '42501', (await refused(() => call(ben, 'keep_my_account'))) === '42501', (await call(ada, 'admin_suspend_account', BEN, 'again')).status === 'already'])
  })
  await step('the suspended member stays visible to others, and an administrator sees the state but the member’s list does not say why', async () =>
    every([(await names(cal)).includes('Ben'), Boolean((await conditionOf(BEN))?.suspended_at), !JSON.stringify(await conditionOf(BEN)).includes('Sold')]))
  await step('no notification and no background job reaches a suspended member', async () => {
    const active = (await one('select private.account_is_active($1) a', [BEN])).a
    return active === false
  })
  await step('the audit log has the suspension with its reason', async () => {
    const changes = (await one(`select c.changes from private.audit_changes c where c.entity_type = 'account' and c.entity_id = $1 order by c.event_id desc limit 1`, [BEN])).changes
    return changes.account_state.to === 'suspended' && changes.reason.to === 'Sold tickets to members' || changes
  })

  // ---- Appeal without a session
  const pass = sha('pass-1'), HERE = randomUUID(), ELSEWHERE = randomUUID(), HOME = sha('home network')
  const askCode = (email, code, asker = HERE, network = HOME) => server('request_appeal_code', email, code, asker, network)
  const enterCode = (email, code, key, asker = HERE) => server('enter_appeal_code', email, code, key, asker)
  await step('a suspended member gets a code by email; an unknown address, an active member and a wrong code get nothing', async () => {
    const sent = await askCode(' AC-Ben@example.test ', sha('111111'))
    return every([sent.status === 'sent' && sent.email === 'ac-ben@example.test', (await askCode('nobody@example.test', sha('1'))).status === 'none',
      (await askCode('ac-cal@example.test', sha('1'))).status === 'none', (await enterCode('ac-ben@example.test', sha('222222'), pass)) === 'wrong',
      (await enterCode('ac-cal@example.test', sha('111111'), pass)) === 'wrong', (await server('appeal_status', pass)) === null])
  })
  await step('nobody else can keep a member from appealing: another browser neither ends the code by asking, nor uses it, nor uses up its attempts', async () => {
    const asked = await askCode('ac-ben@example.test', sha('999999'), ELSEWHERE, sha('another network')), tries = []
    for (let i = 0; i < 6; i += 1) tries.push(await enterCode('ac-ben@example.test', sha(`guess${i}`), sha('x'), ELSEWHERE))
    return every([asked.status === 'sent', tries.every((t) => t === 'wrong'), (await enterCode('ac-ben@example.test', sha('111111'), sha('x'), ELSEWHERE)) === 'wrong',
      (await refused(() => askCode('ac-ben@example.test', sha('1'), null))) === '22023', (await refused(() => askCode('ac-ben@example.test', sha('1'), HERE, 'a plain address'))) === '22023'])
  })
  await step('the right code gives a pass once; the pass shows the state without the reason, and only the server can use any of it', async () => {
    const entered = await enterCode('ac-ben@example.test', sha('111111'), pass), again = await enterCode('ac-ben@example.test', sha('111111'), sha('pass-2'))
    const status = await server('appeal_status', pass)
    return every([entered === 'ok', again === 'wrong', status.suspended === true && status.can_appeal === true && status.deletion === null, !JSON.stringify(status).includes('Sold'),
      (await refused(() => call(cal, 'appeal_status', pass))) === '42501', (await refused(() => call(cal, 'request_appeal_code', 'ac-ben@example.test', sha('1'), HERE, HOME))) === '42501', (await names(ben)) === ''])
  })
  await step('one appeal, one time; both full administrators are told, without the text', async () => {
    const first = await server('appeal_with_pass', pass, ' It was not me. '), second = await server('appeal_with_pass', pass, 'Again')
    const told = await q(`select user_id, title, body, url from public.notifications where kind = 'account.appeal'`)
    return every([first.status === 'sent', second.status === 'not_now', told.length === 2, told.every((n) => n.title === 'Ben appealed a decision' && !n.body.includes('not me')),
      (await server('appeal_status', pass)).appeal.state === 'open', (await refused(() => server('appeal_with_pass', pass, 'x'.repeat(1001)))) === '22023'])
  })
  await step('only full administrators read and answer appeals; the answer changes nothing about the account', async () => {
    const list = await call(ada, 'admin_appeals', 'open', 100), item = list.appeals[0]
    const facts = [list.open === 1, item.message === 'It was not me.' && item.about === 'suspension' && item.decision_reason === 'Sold tickets to members' && item.decided_by === 'Ada Admin',
      (await refused(() => call(cal, 'admin_appeals', 'open', 100))) === '42501', (await refused(() => call(cal, 'admin_answer_appeal', item.id, 'resolved', 'x'))) === '42501',
      (await refused(() => call(ada, 'admin_answer_appeal', item.id, 'declined', ' '))) === '22023']
    const answered = await call(abe, 'admin_answer_appeal', item.id, 'declined', 'We checked it.'), again = await call(ada, 'admin_answer_appeal', item.id, 'resolved', 'No')
    const status = await server('appeal_status', pass)
    const audit = JSON.stringify(await q(`select changes from private.audit_changes where entity_type = 'account_appeal'`))
    return every([...facts, answered.status === 'answered_now' && answered.user_id === BEN && answered.due_at === null, again.status === 'answered' && again.state === 'declined',
      status.appeal.answer === 'We checked it.' && status.suspended === true && status.can_appeal === false, audit.includes('declined') && !audit.includes('checked') && !audit.includes('not me'),
      (await call(ada, 'admin_appeals', 'answered', 100)).appeals.length === 1])
  })
  await step('after 30 days a suspended member may appeal once more', async () => {
    await q(`update private.account_appeals set sent_at = now() - interval '31 days' where user_id = $1`, [BEN])
    return (await server('appeal_status', pass)).can_appeal === true
  })
  await step('five wrong codes use up a code; codes are limited for a network, for an account and for everybody', async () => {
    const answers = [], ask = async (network) => (await askCode('ac-ben@example.test', sha(randomUUID()), HERE, sha(network))).status
    await askCode('ac-ben@example.test', sha('333333'))
    for (let i = 0; i < 5; i += 1) answers.push(await enterCode('ac-ben@example.test', sha(`bad${i}`), sha('p')))
    answers.push(await enterCode('ac-ben@example.test', sha('333333'), sha('p')))
    // Three so far this hour, two of them from here.
    const hour = [await ask('home network'), await ask('home network'), await ask('second'), await ask('third')]
    const earlier = (hours) => q(`update private.account_codes set sent_at = sent_at - make_interval(hours => $1), expires_at = expires_at - make_interval(hours => $1) where pass_sha256 is null`, [hours])
    await earlier(2)
    const day = [await ask('home network'), await ask('home network'), await ask('home network'), await ask('home network'), await ask('fourth'), await ask('fifth'), await ask('sixth')]
    await earlier(2); await q(`delete from private.account_codes where network is distinct from $1`, [HOME]); day.push(await ask('home network'), await ask('home network'), await ask('seventh'))
    await q(`update private.account_codes set sent_at = now() - interval '2 days', expires_at = now() - interval '2 days' where pass_sha256 is null`)
    await q(`insert into private.account_codes (user_id, session_id, action, code_sha256, sent_at, expires_at) select $1, gen_random_uuid(), 'appeal', $2, now() - interval '3 hours', now() - interval '2 hours' from generate_series(1, 30)`, [CAL, sha('many')])
    const all = await ask('eighth'); await q('delete from private.account_codes where user_id = $1', [CAL])
    return (answers.every((a) => a === 'wrong') && hour.join() === 'sent,wait,sent,wait' && day.join() === 'sent,sent,wait,wait,sent,sent,wait,sent,wait,sent' && all === 'wait' && (await ask('eighth')) === 'sent') || { answers, hour, day, all }
  })
  await step('lifting lets the member sign in anew: nothing opened before the suspension or during it comes back', async () => {
    await server('appeal_with_pass', pass, 'Please look again')
    const lifted = await call(ada, 'admin_lift_suspension', BEN), fresh = await signIn(BEN)
    const appeals = await q('select state, answer from private.account_appeals where user_id = $1 order by sent_at desc', [BEN])
    return every([lifted.status === 'lifted', (await row(BEN)).banned_until === null, (await names(ben)) === '', (await names(benPhone)) === '', (await names(fresh)).includes('Cal'),
      (await server('appeal_status', pass)) === null, (await call(ada, 'admin_lift_suspension', BEN)).status === 'already', appeals[0].state === 'resolved', (await conditionOf(BEN)) === null,
      (await sees(fresh, 'rsvps', 'user_id', BEN)) === 1])
  })

  // ---- A member plans the deletion of their own account
  const home = await signIn(BEN), phone = await signIn(BEN)
  // Something of theirs in as many places as others may look.
  await q(`insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'A past night', now() - interval '20 days', '20:00', 'Hall', 'Boston')`, [PAST])
  await q(`insert into public.artists (id, artist_name, is_active) values ($1, 'Past Artist', false)`, [ARTIST])
  await q(`insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values ($1, 0, 'Past Artist', 'Headliner', $2)`, [PAST, ARTIST])
  await q(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [PAST, BEN])
  await q(`insert into public.user_artists (user_id, artist_id) values ($1, $2) on conflict do nothing`, [BEN, ARTIST])
  await q(`insert into public.user_badges (user_id, badge_key, metadata) select $1, r.key, '{"v": "1"}' from private.badge_registry() r where r.status = 'active' order by r.key limit 1`, [BEN])
  const entry = (await one('select id from public.show_lineup where show_id = $1', [PAST])).id
  await as(home, () => q('select public.save_set_of_the_night($1, $2)', [PAST, [entry]]))
  await as(home, () => q("select public.set_my_hall_of_fame($1::jsonb, '{}'::jsonb)", [JSON.stringify({ concerts: [{ show: PAST }] })]))
  /** Every table, and every function that reads one record, asked as another member for anything of Ben. */
  const traces = async () => {
    const tables = (await q("select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and has_any_column_privilege('authenticated', c.oid, 'select') order by 1")).map((r) => r.t)
    const functions = (await q(`select p.proname f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.pronargs - p.pronargdefaults = 1 and p.proargtypes[0] = 'uuid'::regtype and p.provolatile = 's'
      and has_function_privilege('authenticated', p.oid, 'execute') order by 1`)).map((r) => r.f)
    // Only the columns a member may read: a table granted by column refuses `*` (rsvp_guests).
    const columns = async (table) => (await one(`select string_agg(quote_ident(attname), ',' order by attnum) c from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and has_column_privilege('authenticated', attrelid, attnum, 'select')`, [`public.${table}`])).c
    const found = [], ask = (sql, params) => as(cal, () => q(sql, params)).catch(() => [])
    for (const table of tables) if (/"Ben"/.test(JSON.stringify(await ask(`select ${await columns(table)} from public.${table}`)) .replaceAll(BEN, '"Ben"'))) found.push(table)
    for (const f of functions) {
      const [of, nobody] = [await ask(`select to_jsonb(t) r from public.${f}($1) t`, [BEN]), await ask(`select to_jsonb(t) r from public.${f}($1) t`, [id(9, 9)])].map((answer) => JSON.stringify(answer))
      if (of !== nobody) found.push(`${f}, of the member`)
      for (const show of [SHOW, PAST]) if (/"Ben"/.test(JSON.stringify(await ask(`select to_jsonb(t) r from public.${f}($1) t`, [show])).replaceAll(BEN, '"Ben"'))) found.push(`${f}, of a show`)
    }
    return [...new Set(found)]
  }
  await step('while the account is open, others see it where they always did', async () => {
    const found = await traces()
    return ['profiles', 'rsvps', 'rsvp_guests', 'user_artists', 'member_badges, of the member', 'member_hall_of_fame, of the member', 'show_sets_of_the_night, of a show'].every((place) => found.includes(place)) || found
  })
  await step('while the function is off nobody can plan a deletion', async () => every([
    (await server('request_deletion_code', BEN, home.session, sha('1'))).status === 'off', (await server('plan_own_deletion', BEN, home.session, sha('1'), null)).status === 'off',
    (await call(ada, 'admin_plan_deletion', BEN, 'Ben', 'x')).status === 'off', (await server('delete_due_account')).status === 'off']))
  await q(`update private.account_functions set is_on = true where name = 'deletion'`)
  await storesAgree()
  await step('the code belongs to the member, the action and the session that asked; a full administrator cannot leave', async () => {
    const sent = await server('request_deletion_code', BEN, home.session, sha('444444'))
    return every([sent.status === 'sent', (await server('plan_own_deletion', BEN, phone.session, sha('444444'), null)).status === 'expired', (await server('plan_own_deletion', CAL, cal.session, sha('444444'), null)).status === 'expired',
      (await server('plan_own_deletion', BEN, cal.session, sha('444444'), null)).status === 'signed_out', (await server('plan_own_deletion', BEN, home.session, sha('444445'), null)).status === 'wrong',
      (await server('request_deletion_code', ADA, ada.session, sha('1'))).status === 'administrator', (await refused(() => call(home, 'request_deletion_code', BEN, home.session, sha('1')))) === '42501', (await conditionOf(BEN)) === null])
  })
  await step('the right code plans it for 14 days ahead, ends the other sessions, and marks the account', async () => {
    const planned = await server('plan_own_deletion', BEN, home.session, sha('444444'), ' Too many shows ')
    const days = (new Date(planned.due_at) - Date.now()) / 864e5
    return every([planned.status === 'planned' && planned.new === true && planned.email === 'ac-ben@example.test', Math.abs(days - 14) < 0.01, (await sessions(BEN)) === 1, (await row(BEN)).mark === 'leaving',
      (await server('plan_own_deletion', BEN, home.session, sha('444444'), null)).new === undefined])
  })
  await step('a leaving member reads and writes nothing of the application, with the session that stays and with one that ended', async () => every([
    (await names(home)) === '', (await names(phone)) === '', (await sees(home, 'shows', 'id', SHOW)) === 0, (await refused(() => as(home, () => q('select public.show_sets_of_the_night($1)', [SHOW])))) !== '',
    (await refused(() => call(home, 'set_my_guests', SHOW, 1))) === 'P0002',
    (await one('select status from public.rsvps where user_id = $1', [BEN])).status === 'going']))
  await step('others do not see them: not in the directory, not at a show, not in the numbers', async () => {
    const [visible, rsvps, guests, names2, going] = [await sees(cal, 'profiles', 'id', BEN), await sees(cal, 'rsvps', 'user_id', BEN), await sees(cal, 'rsvp_guests', 'user_id', BEN), await sees(cal, 'member_usernames', 'user_id', BEN),
      await one('select * from public.show_attendance_public_summary where show_id = $1', [SHOW])]
    const badges = await as(cal, () => q('select * from public.member_badges($1)', [BEN])).catch((e) => e.code)
    return every([visible === 0, rsvps === 0, guests === 0, names2 === 0, Number(going.going_count) === 2 && !JSON.stringify(going).includes('Ben'), !JSON.stringify(badges).includes(BEN), (await sees(cal, 'rsvps', 'user_id', DEV)) === 1]) === true || { visible, rsvps, guests, names2, going, badges }
  })
  await step('nothing of them is left in any table or list another member can read, nor in what a function says of a member or a show', async () => {
    const found = await traces()
    return found.length === 0 || found
  })
  await step('they still read their own state, and an administrator sees who planned it, without the feedback', async () => {
    const mine = await call(home, 'my_account_status'), seen = await conditionOf(BEN)
    return every([mine.deletion.by_member === true && mine.can_appeal === false && mine.suspended === false && mine.journal_photos === false, (await refused(() => call(phone, 'my_account_status'))) === '42501',
      seen.deletion.by_member === true && !JSON.stringify(seen).includes('Too many'), (await call(ada, 'admin_stop_deletion', BEN)).status === 'by_member'])
  })
  await step('the server’s key opens the member’s own data for the download, and nothing without it, for another session, or later', async () => {
    const opened = await server('open_account_export', BEN, sha('key-1'))
    const own = (who, key) => as(who, async () => (await one('select count(*)::int n from public.rsvps where user_id = $1', [BEN])).n, key ? { 'x-show-tracker-export': key } : undefined)
    const facts = [opened === true, (await own(home, 'key-1')) === 2, (await own(home)) === 0, (await own(home, 'key-2')) === 0, (await own(phone, 'key-1')) === 0,
      (await server('open_account_export', CAL, sha('key-1'))) === false, (await refused(() => call(home, 'open_account_export', BEN, sha('x')))) === '42501']
    await q(`update private.account_deletions set export_until = now() - interval '1 second'`)
    return every([...facts, (await own(home, 'key-1')) === 0])
  })
  await step('keeping the account brings everything back as it was', async () => {
    const kept = await call(home, 'keep_my_account')
    return every([kept.status === 'kept' && kept.email === undefined, (await row(BEN)).mark === null, (await names(home)).includes('Ben'), (await sees(cal, 'rsvps', 'user_id', BEN)) === 2, (await sees(cal, 'rsvp_guests', 'user_id', BEN)) === 1,
      (await conditionOf(BEN)) === null, (await one('select state from private.deletion_records')).state === 'stopped', (await names(phone)) === '', (await call(home, 'keep_my_account')).status === 'kept'])
  })

  // ---- An administrator plans it
  await step('an administrator names the member and a reason; the member cannot stop it, one full administrator can', async () => {
    const bad = await hint(() => call(ada, 'admin_plan_deletion', CAL, 'Ben', 'Spam')), noReason = await hint(() => call(ada, 'admin_plan_deletion', CAL, 'Cal', ''))
    const planned = await call(ada, 'admin_plan_deletion', CAL, ' cal ', 'Spam'), back = await signIn(CAL)
    const status = await call(back, 'my_account_status')
    return every([bad === 'confirmation', noReason === 'reason', planned.status === 'planned', (await sessions(CAL)) === 1, (await names(cal)) === '', (await names(back)) === '', status.deletion.by_member === false && status.can_appeal === true,
      !JSON.stringify(status).includes('Spam'), (await call(back, 'keep_my_account')).status === 'administrator', (await row(CAL)).mark === 'leaving',
      (await hint(() => call(abe, 'admin_plan_deletion', ADA, 'Ada Admin', 'x'))) === 'administrator', (await call(abe, 'admin_plan_deletion', CAL, 'Cal', 'x')).status === 'already'])
  })
  await step('an open appeal stops the clock: nothing is deleted and nobody is reminded; after the answer a week is left', async () => {
    const back = await signIn(CAL), sent = await call(back, 'appeal_my_deletion', 'Why?'), twice = await call(back, 'appeal_my_deletion', 'Why??')
    await q(`update private.account_deletions set planned_at = now() - interval '14 days', due_at = now() - interval '1 minute' where user_id = $1`, [CAL])
    await q('update private.deletion_records set written_at = now()')
    const waits = (await conditionOf(CAL)).deletion.waits, none = await server('delete_due_account')
    const item = (await call(ada, 'admin_appeals', 'open', 100)).appeals[0]
    const answered = await call(ada, 'admin_answer_appeal', item.id, 'declined', 'Because.')
    const left = (new Date(answered.due_at) - Date.now()) / 864e5, status = await call(back, 'my_account_status')
    return every([sent.status === 'sent', twice.status === 'not_now', waits === true, none.status === 'none', Math.abs(left - 7) < 0.01, status.can_appeal === false && status.appeal.state === 'declined', (await server('delete_due_account')).status === 'none',
      (await one('select state, written_at from private.deletion_records where user_sha256 = $1', [sha(CAL)])).written_at === null])
  })
  await step('two days before, each leaving member is reminded once; an appeal nobody answers is brought up again each week', async () => {
    await q(`update private.account_deletions set due_at = now() + interval '40 hours' where user_id = $1`, [CAL])
    const unsent = await server('claim_account_reminders'); await server('account_reminder_failed', unsent[0].id) // its email did not go out
    const first = await server('claim_account_reminders'), second = await server('claim_account_reminders')
    await call(ada, 'admin_suspend_account', EVE, 'x'); await askCode('ac-eve@example.test', sha('5')); await enterCode('ac-eve@example.test', sha('5'), sha('eve')); await server('appeal_with_pass', sha('eve'), 'Hello')
    await q(`update private.account_appeals set sent_at = now() - interval '8 days' where user_id = $1`, [EVE])
    const count = async () => (await one(`select count(*)::int n from public.notifications where kind = 'account.appeal' and title like 'Eve%'`)).n
    const before = await count(); await server('claim_account_reminders'); const after = await count(); await server('claim_account_reminders')
    return every([first.length === 1 && first[0].email === 'ac-cal@example.test', second.length === 0, before === 2, after === 4, (await count()) === 4])
  })
  await step('stopping it brings the member back; a suspension on top of a planned deletion stays its own state', async () => {
    await call(ada, 'admin_suspend_account', CAL, 'Both')
    const both = await conditionOf(CAL), stopped = await call(abe, 'admin_stop_deletion', CAL), then = await conditionOf(CAL)
    const lifted = await call(abe, 'admin_lift_suspension', CAL), back = await signIn(CAL)
    return every([both.suspended_at && both.deletion, stopped.status === 'stopped', then.suspended_at && !then.deletion, lifted.status === 'lifted', (await names(back)).includes('Cal'), (await conditionOf(CAL)) === null, (await call(ada, 'admin_stop_deletion', CAL)).status === 'already'])
  })
  await step('an appeal about the suspension holds a deletion planned later, whoever planned it; the answer leaves a week, and then that decision can be appealed too', async () => {
    const plan = await call(ada, 'admin_plan_deletion', EVE, 'Eve', 'Also this'), status = await server('appeal_status', sha('eve'))
    const due = () => q(`update private.account_deletions set planned_at = now() - interval '14 days', due_at = now() - interval '1 minute' where user_id = $1`, [EVE])
    await due(); await q('update private.deletion_records set written_at = now()')
    const held = await server('delete_due_account'), reminded = await server('claim_account_reminders'), seen = await conditionOf(EVE)
    const item = (await call(ada, 'admin_appeals', 'open', 100)).appeals.find((a) => a.user_id === EVE), answered = await call(ada, 'admin_answer_appeal', item.id, 'declined', 'No.')
    const left = (new Date(answered.due_at) - Date.now()) / 864e5, then = await server('appeal_status', sha('eve')), second = await server('appeal_with_pass', sha('eve'), 'Not deleted either, please')
    await due(); await q('update private.deletion_records set written_at = now()'); const heldAgain = await server('delete_due_account')
    // Lifting closes an appeal about the suspension only; this one is about the deletion and goes on waiting.
    const lifted = await call(ada, 'admin_lift_suspension', EVE), still = await server('delete_due_account')
    await call(ada, 'admin_stop_deletion', EVE); await call(ada, 'admin_suspend_account', EVE, 'x')
    return every([plan.status === 'planned', status.deletion.waits === true && status.can_appeal === false && status.appeal.state === 'open', held.status === 'none', reminded.length === 0, seen.deletion.waits === true,
      Math.abs(left - 7) < 0.01, then.can_appeal === true && then.deletion.waits === false, second.status === 'sent', heldAgain.status === 'none', lifted.status === 'lifted', still.status === 'none'])
  })
  await step('lifting a suspension whose appeal held the member’s own deletion leaves a week as well', async () => {
    const dev = await signIn(DEV), ask = async (code) => { await server('request_deletion_code', DEV, dev.session, sha(code)); return server('plan_own_deletion', DEV, dev.session, sha(code), null) }
    const planned = await ask('777777'); await call(ada, 'admin_suspend_account', DEV, 'x')
    await askCode('ac-dev@example.test', sha('7'), HERE, sha('dev')); await enterCode('ac-dev@example.test', sha('7'), sha('dev-pass')); await server('appeal_with_pass', sha('dev-pass'), 'Hello')
    await q(`update private.account_deletions set planned_at = now() - interval '14 days', due_at = now() - interval '1 minute' where user_id = $1`, [DEV]); await q('update private.deletion_records set written_at = now()')
    const held = await server('delete_due_account'); await call(ada, 'admin_lift_suspension', DEV)
    const left = (new Date((await conditionOf(DEV)).deletion.due_at) - Date.now()) / 864e5, back = await signIn(DEV), kept = await call(back, 'keep_my_account')
    return every([planned.status === 'planned', held.status === 'none', Math.abs(left - 7) < 0.01, kept.status === 'kept'])
  })
  // ---- The member asks an administrator to stop the deletion they planned themselves
  const anon = async (fn) => { await db.exec('set role anon'); try { return await fn() } finally { await db.exec('rollback').catch(() => {}); await db.exec('reset role') } }
  const planOwn = async (user) => { const who = await signIn(user), code = sha(randomUUID()); await server('request_deletion_code', user, who.session, code); return server('plan_own_deletion', user, who.session, code, 'Too many shows') }
  const lock = (user, until = `now() + interval '30 days'`) => q(`update auth.users set banned_until = ${until} where id = $1`, [user]), forMember = (who, user, reason = 'Called me from their number') => call(who, 'admin_stop_deletion_for_member', user, reason)
  const planOf = (user) => one('select due_at, by_member from private.account_deletions where user_id = $1', [user]), recordOf = (user) => one('select state, by_member, written_at from private.deletion_records where user_sha256 = $1', [sha(user)])
  await step('only a full administrator can stop it for them, only while they cannot sign in, and only with a word on how the request was checked', async () => {
    const planned = await planOwn(DEV), free = await forMember(ada, DEV), usual = await call(ada, 'admin_stop_deletion', DEV); await lock(DEV)
    const notes = [await hint(() => forMember(ada, DEV, '  ')), await hint(() => forMember(ada, DEV, null)), await hint(() => forMember(ada, DEV, 'x'.repeat(301)))]
    const others = [await refused(async () => forMember(await signIn(BEN), DEV)), await refused(async () => forMember(await signIn(DEV), DEV)), await refused(() => server('admin_stop_deletion_for_member', DEV, 'x')), await refused(() => anon(() => q(`select public.admin_stop_deletion_for_member('${DEV}', 'x')`)))]
    const nobody = [await hint(() => forMember(ada, ADA)), await hint(() => forMember(ada, ABE)), await hint(() => forMember(ada, id(9, 9)))], none = await forMember(ada, BEN)
    return every([planned.status === 'planned', free.status === 'can_sign_in', usual.status === 'by_member', notes.join() === 'reason,reason,reason', others.join() === '42501,42501,42501,42501', nobody.join() === 'self,administrator,not_found', none.status === 'already',
      (await planOf(DEV)).by_member === true, (await recordOf(DEV)).state === 'planned']) === true || { free, usual, notes, others, nobody, none }
  })
  await step('for a locked member: the deletion is gone, the lock stays to the second, the stores hear of it, and the audit log says who asked and how it was checked', async () => {
    await q('update private.deletion_records set written_at = now()'); const before = await row(DEV), seen = await conditionOf(DEV), r = await forMember(ada, DEV, '  Called me from their number ')
    const after = await row(DEV), record = await recordOf(DEV), entry = await one(`select c.changes, e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'account' and c.entity_id = $1 order by c.id desc limit 1`, [DEV])
    await storesAgree(); const job = await server('delete_due_account'), again = await forMember(abe, DEV), waiting = (await q('select record from public.account_records_to_write(500)')).filter((x) => x.record.user_sha256 === sha(DEV) && x.record.kind === 'deletion')
    return every([seen.deletion.locked === true && seen.deletion.by_member === true && !seen.suspended_at, r.status === 'stopped' && r.suspended === false, before.mark === 'leaving' && after.mark === null, +before.banned_until === +after.banned_until && after.banned_until !== null,
      (await planOf(DEV)) === undefined, (await conditionOf(DEV)) === null, record.state === 'stopped' && record.by_member === true && record.written_at === null, waiting.length === 1 && waiting[0].record.state === 'stopped',
      entry.actor_id === ADA, entry.changes.deletion.from === 'planned by the member' && entry.changes.deletion.to === 'stopped at their request' && entry.changes.reason.to === 'Called me from their number', !JSON.stringify(entry).includes('Too many shows'),
      job.status === 'none', again.status === 'already', (await names(await signIn(CAL))).includes('Dev')])
  })
  await step('for a suspended member: the hold goes with the plan, the suspension, its lock and an open appeal stay; one that an administrator planned is not theirs to ask for', async () => {
    await lock(DEV, 'null'); await planOwn(DEV); await call(ada, 'admin_suspend_account', DEV, 'x'); await q(`insert into private.account_appeals (user_id, about, decision_id, message) select $1, 'suspension', s.id, 'Please' from private.account_suspensions s where s.user_id = $1`, [DEV])
    const before = await row(DEV), seen = await conditionOf(DEV), usual = await call(ada, 'admin_stop_deletion', DEV), r = await forMember(ada, DEV), after = await conditionOf(DEV)
    const still = await one('select reason from private.account_suspensions where user_id = $1', [DEV]), banned = +(await row(DEV)).banned_until === +before.banned_until, open = (await one(`select state from private.account_appeals where user_id = $1 and message = 'Please'`, [DEV])).state
    await call(ada, 'admin_plan_deletion', DEV, 'Dev', 'x'); const theirs = await forMember(ada, DEV), stopped = await call(ada, 'admin_stop_deletion', DEV)
    await call(ada, 'admin_lift_suspension', DEV); const back = await signIn(DEV)
    return every([seen.deletion.held === 'suspension' && seen.deletion.locked === undefined && Boolean(seen.appeal), usual.status === 'by_member', r.status === 'stopped' && r.suspended === true, Boolean(after.suspended_at) && !after.deletion && Boolean(after.appeal), still.reason === 'x', banned, open === 'open',
      theirs.status === 'administrator', stopped.status === 'stopped', (await names(back)).includes('Dev')])
  })
  await step('the reminder and the review say whether the member is suspended, locked, or neither; a lock that is over counts for nothing', async () => {
    await planOwn(DEV); const facts = async () => { await q(`update private.account_deletions set due_at = now() + interval '40 hours', reminded_at = null where user_id = $1`, [DEV]); const r = (await server('claim_account_reminders')).find((x) => x.email === 'ac-dev@example.test'); return `${r.suspended},${r.locked}` }
    const free = await facts(); await lock(DEV); const locked = await facts(); await lock(DEV, `now() - interval '1 minute'`); const over = await facts(), late = await forMember(ada, DEV)
    await lock(DEV); await q('update private.account_deletions set restored_at = now() where user_id = $1', [DEV]); const review = await call(ada, 'admin_release_deletion', DEV)
    await call(ada, 'admin_suspend_account', DEV, 'x'); const both = await call(ada, 'admin_release_deletion', DEV), suspended = await facts(); await call(ada, 'admin_lift_suspension', DEV)
    const again = await forMember(ada, DEV), kept = (await row(DEV)).banned_until; await lock(DEV, 'null')
    return every([free === 'false,false', locked === 'false,true', over === 'false,false', late.status === 'can_sign_in', review.status === 'released' && review.locked === true && review.suspended === false, both.locked === false && both.suspended === true, suspended === 'true,false', again.status === 'stopped', kept !== null]) === true || { free, locked, over, late, review, both, suspended, again }
  })
  await step('an account locked by hand is not opened by lifting a suspension it does not have', async () => {
    await q(`update auth.users set banned_until = now() + interval '1 year' where id = $1`, [DEV])
    const answer = await call(ada, 'admin_lift_suspension', DEV), still = (await row(DEV)).banned_until; await q('update auth.users set banned_until = null where id = $1', [DEV])
    return answer.status === 'already' && still !== null
  })
  await step('the introduction a member has seen stays seen through a suspension and its end', async () => {
    const seen = async () => (await one('select introduction_claimed_at at from public.member_preferences where user_id = $1', [DEV]))?.at
    const dev = await signIn(DEV); const first = await call(dev, 'claim_introduction'), before = await seen(); await call(ada, 'admin_suspend_account', DEV, 'x'); await call(ada, 'admin_lift_suspension', DEV)
    const again = await call(await signIn(DEV), 'claim_introduction'), after = await seen()
    return (Boolean(before) && String(before) === String(after) && JSON.stringify(first) !== JSON.stringify(again)) || { first, again, before, after }
  })
  await step('nobody becomes a full administrator while suspended or leaving', async () => {
    const suspended = await hint(() => q('insert into public.app_admins (user_id) values ($1)', [EVE])); await call(ada, 'admin_plan_deletion', DEV, 'Dev', 'x')
    const leaving = await hint(() => q('insert into public.app_admins (user_id) values ($1)', [DEV])); await call(ada, 'admin_stop_deletion', DEV)
    return suspended === 'account_not_open' && leaving === 'account_not_open'
  })
  await step('two accounts are not joined while one of them is suspended or planned to be deleted', async () => {
    const plan = async (a, b) => JSON.stringify((await one('select private.consolidation_plan($1, $2, false, false) r', [a, b])).r)
    const [suspended, other] = [await plan(BEN, EVE), await plan(EVE, BEN)]; await call(ada, 'admin_plan_deletion', DEV, 'Dev', 'x'); const leaving = await plan(DEV, BEN); await call(ada, 'admin_stop_deletion', DEV)
    return every([suspended.includes('account_is_suspended'), other.includes('account_is_suspended'), leaving.includes('deletion_is_planned'), !(await plan(BEN, DEV)).includes('deletion_is_planned')])
  })
  await step('a password reset email is noted three times a day, never for a suspended member, and returns neither address nor link', async () => {
    const answers = []; for (let i = 0; i < 4; i += 1) answers.push(await call(ada, 'admin_note_password_reset', BEN))
    return (answers.join() === 'ok,ok,ok,wait' && (await call(ada, 'admin_note_password_reset', EVE)) === 'suspended' && (await refused(() => as({ user: CAL, session: randomUUID() }, () => q('select public.admin_note_password_reset($1)', [BEN])))) === '42501') || answers
  })
  await step('the last full administrator stays one, whichever way they would go', async () => {
    await q('delete from public.app_admins where user_id = $1', [ABE])
    const kept = await hint(() => q('delete from public.app_admins where user_id = $1', [ADA])), all = await hint(() => q('delete from public.app_admins'))
    await q('insert into public.app_admins (user_id) values ($1)', [ABE])
    return every([kept === 'last_admin', all === 'last_admin', (await q('select 1 from public.app_admins')).length === 2])
  })
  await step('no API role reads any of the new tables', async () => {
    const open = await q(`select t || ' ' || r as x from unnest(array['account_suspensions','account_deletions','session_cutoffs','account_codes','account_appeals','account_functions','deletion_records']) t, unnest(array['anon','authenticated','service_role']) r
      where has_table_privilege(r, 'private.' || t, 'select, insert, update, delete')`)
    return open.length === 0 || open
  })
}
