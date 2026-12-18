import { createHash } from 'node:crypto'
import { dbSession } from '../../helpers/database/db-session.mjs'
// MIG-064 (FT-0021, DR-353): an operator consolidates a duplicate account into the kept one. Preview, refusals, the conflict
// rules, reconciliation, recovery evidence, audit and privileges. Synthetic data only. PGlite is one session: real concurrent
// sessions and Auth's handling of a frozen account are covered by `npm run test:auth`.

const id = (n) => `64000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad), KEPT = id(1), DUP = id(2), OTHER = id(3)
const sha = (s) => createHash('sha256').update(s).digest('hex')
const PHOTO = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/duplicate.webp'

export async function accountConsolidationChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }

  // What the hosted auth schema has and the stubs lack.
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)

  await db.query("update private.registration_policy set mode = 'open'")
  const register = (user, name) => db.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
    [user, `${name.toLowerCase().replace(/ /g, '.')}@example.test`, JSON.stringify({ display_name: name })])
  await register(ADMIN, 'Ada Admin')
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADMIN])
  await register(KEPT, 'Kay Kept')
  await register(DUP, 'Dee Duplicate')
  await register(OTHER, 'Otto Other')
  for (const [user, username] of [[KEPT, 'kept_name'], [DUP, 'dup_name']]) {
    await member(user, () => one('select public.set_my_username($1)', [username]))
  }
  await db.query("update public.profiles set bio = 'Kept biography' where id = $1", [KEPT])
  await db.query("update public.profiles set bio = 'Duplicate biography', avatar_url = $2 where id = $1", [DUP, PHOTO])

  const show = async (title, days) => (await one(`insert into public.shows (title, date_time, venue, time_local) values ($1, now() + make_interval(days => $2), 'Venue', '20:00') returning id`, [title, days])).id
  const [newerDup, newerKept, tie, onlyDup, goneDup] = [await show('Newer duplicate', 10), await show('Newer kept', 11), await show('Tie', 12), await show('Only duplicate', 13), await show('Duplicate says no', 14)]
  const rsvp = (user, showId, status, age, name = null) => db.query(
    `insert into public.rsvps (show_id, user_id, status, updated_at, name) values ($1, $2, $3, date_trunc('day', now()) - make_interval(days => $4), $5)`, [showId, user, status, age, name])
  await rsvp(KEPT, newerDup, 'maybe', 5); await rsvp(DUP, newerDup, 'going', 1)
  await rsvp(KEPT, newerKept, 'going', 1); await rsvp(DUP, newerKept, 'maybe', 5, 'Old Dee')
  await rsvp(KEPT, tie, 'going', 3); await rsvp(DUP, tie, 'maybe', 3)
  await rsvp(DUP, onlyDup, 'going', 2)
  await rsvp(KEPT, goneDup, 'going', 9); await rsvp(DUP, goneDup, 'not_going', 1)

  const ticket = async (user, showId, status, provider, age) => {
    if (status) await db.query('insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, $3)', [showId, user, status])
    await db.query(`insert into public.show_ticket_private (show_id, user_id, question_state, provider_override, updated_at) values ($1, $2, 'answered', $3, now() - make_interval(days => $4))`, [showId, user, provider, age])
  }
  await ticket(KEPT, newerDup, 'not_yet', 'axs', 1); await ticket(DUP, newerDup, 'secured', 'dice', 9)
  await ticket(KEPT, newerKept, 'secured', 'tixr', 9); await ticket(DUP, newerKept, 'not_yet', 'posh', 1)
  await ticket(KEPT, goneDup, 'secured', 'eventim', 9)
  await ticket(DUP, onlyDup, 'secured', 'seetickets', 2)

  const artist = async (name, spotify) => (await one('insert into public.artists (artist_name, spotify_id) values ($1, $2) returning id', [name, spotify])).id
  const [shared, extra] = [await artist('Shared Artist', 'spSharedAAAAAAAAAAAAAA'), await artist('Extra Artist', 'spExtraAAAAAAAAAAAAAAA')]
  await db.query(`insert into public.user_artists (user_id, artist_id, added_at) values ($1, $2, now() - interval '1 day'), ($3, $2, now() - interval '50 days'), ($3, $4, now())`, [KEPT, shared, DUP, extra])
  await db.query(`insert into public.user_badges (user_id, badge_key, unlocked_at) values ($1, 'first_show', now() - interval '1 day'), ($2, 'first_show', now() - interval '40 days'), ($2, 'ten_shows', now())`, [KEPT, DUP])

  // Attendance choices: both chose on the show the duplicate wins and on the one the kept account wins; one only on the duplicate.
  const lineup = async (showId) => (await one(`insert into public.show_lineup (show_id, slot, billed_name) values ($1, 1, 'Opener') returning id`, [showId])).id
  const choose = async (user, showId, entry) => {
    await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, $3)', [user, showId, user === KEPT ? 1 : 2])
    if (entry) await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [user, showId, entry])
  }
  const entries = { newerDup: await lineup(newerDup), newerKept: await lineup(newerKept), onlyDup: await lineup(onlyDup) }
  await choose(KEPT, newerDup, null); await choose(DUP, newerDup, entries.newerDup)
  await choose(KEPT, newerKept, entries.newerKept); await choose(DUP, newerKept, null)
  await choose(DUP, onlyDup, entries.onlyDup)

  const cost = (user, showId, amount, note) => db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor, note) values ($1, $2, 'ticket', $3, $4)`, [showId, user, amount, note])
  await cost(KEPT, newerDup, 7777, 'row one'); await cost(DUP, newerDup, 7777, 'row one'); await cost(DUP, newerDup, 8888, 'another')
  const item = (await one(`insert into public.merch_items (user_id, artist_name, name, purchase_price_minor) values ($1, 'Shared Artist', 'Hoodie', 6500) returning id`, [DUP])).id
  await db.query(`insert into public.merch_item_images (merch_item_id, image_url) values ($1, 'https://example.test/hoodie.webp')`, [item])
  const identity = (await one(`insert into public.legacy_identities (legacy_name, user_id, claimed_at) values ('Old Dee', $1, now()) returning id`, [DUP])).id
  await db.query('insert into private.legacy_reconciliations (user_id, legacy_identity_id) values ($1, $2)', [DUP, identity])
  await db.query(`insert into auth.sessions (user_id) values ($1)`, [DUP])
  // FT-0305: only the duplicate keeps its name out of what is shared outside the application.
  await db.query('insert into public.member_preferences (user_id, share_attendance_names) values ($1, false) on conflict (user_id) do update set share_attendance_names = false', [DUP])
  const shares = async (user) => (await one('select share_attendance_names s from public.member_preferences where user_id = $1', [user]))?.s

  // DR-404 (MIG-068): Event Companion data on both accounts. Both planned the headliner; only the duplicate planned the
  // opener. Both hold the built-in "transport" item (ticked only on the duplicate) and a reminder with the same words in
  // different case (ticked only on the duplicate); each has items of its own. On a second show the two accounts together
  // hold more than the 20 reminders a member may add.
  const setAt = (showId, label, hours) => one(`insert into public.show_schedule_items (show_id, kind, label, starts_at)
    select $1, 'set', $2, s.date_time + make_interval(hours => $3) from public.shows s where s.id = $1 returning id`, [showId, label, hours]).then((r) => r.id)
  const sets = { headliner: await setAt(newerDup, 'Headliner', 2), opener: await setAt(newerDup, 'Opener', 0) }
  await db.query('insert into public.companion_set_picks (user_id, item_id) values ($1, $3), ($2, $3), ($2, $4)', [KEPT, DUP, sets.headliner, sets.opener])
  const remind = (user, showId, builtin, label, done) => db.query('insert into public.companion_checklist_items (user_id, show_id, builtin, label, done) values ($1, $2, $3, $4, $5)', [user, showId, builtin, label, done])
  await remind(KEPT, newerDup, 'transport', null, false); await remind(DUP, newerDup, 'transport', null, true); await remind(DUP, newerDup, 'policies', null, false)
  await remind(KEPT, newerDup, null, 'Earplugs', false); await remind(DUP, newerDup, null, 'earplugs', true); await remind(DUP, newerDup, null, 'Charger', false)
  for (let n = 1; n <= 19; n += 1) await remind(KEPT, newerKept, null, `Kept reminder ${n}`, false)
  for (let n = 1; n <= 3; n += 1) await remind(DUP, newerKept, null, `Duplicate reminder ${n}`, n === 1)

  // V2.1 Task 6 (MIG-076): post-show review answers on both accounts. Both answered one show each way (confirmed beats
  // dismissed), both dismissed another, and one show was reviewed on the duplicate only.
  const review = (user, showId, status) => db.query('insert into public.attendance_reviews (user_id, show_id, status) values ($1, $2, $3)', [user, showId, status])
  await review(KEPT, newerDup, 'dismissed'); await review(DUP, newerDup, 'confirmed')
  await review(KEPT, newerKept, 'confirmed'); await review(DUP, newerKept, 'dismissed')
  await review(KEPT, tie, 'dismissed'); await review(DUP, tie, 'dismissed')
  await review(DUP, onlyDup, 'confirmed')
  // V2.1 Task 7: two of these shows are in the recycling bin when the accounts are consolidated. Their rows still move (the
  // consolidation re-creates the retired account's selections, entries and guest counts, which the bin's insert guard otherwise refuses).
  await db.query('update public.shows set recycled_at = now() where id = any($1)', [[onlyDup, newerDup]])

  const preview = async (kept = KEPT, dup = DUP, photo = false, bio = false) =>
    (await one('select private.preview_consolidation($1, $2, $3, $4) r', [kept, dup, photo, bio])).r
  const run = (over = {}) => {
    const a = { kept: KEPT, dup: DUP, admin: ADMIN, basis: 'signed_in_to_both', confirm: 'keep kept_name retire dup_name', photo: true, bio: false, ...over }
    return db.query('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, $7, $8) r', [a.kept, a.dup, a.admin, a.basis, a.digest, a.confirm, a.photo, a.bio]).then((r) => r.rows[0].r)
  }
  const rows = async (user) => one(`select
      (select count(*) from public.rsvps where user_id = $1)::int rsvps, (select count(*) from public.show_costs where user_id = $1)::int costs,
      (select count(*) from public.merch_items where user_id = $1)::int merch, (select count(*) from public.user_badges where user_id = $1)::int badges,
      (select count(*) from public.user_artists where user_id = $1)::int artists, (select count(*) from public.show_ticket_status where user_id = $1)::int tickets,
      (select count(*) from public.show_ticket_private where user_id = $1)::int details, (select count(*) from public.show_attendance_selections where user_id = $1)::int choices,
      (select count(*) from public.legacy_identities where user_id = $1)::int identities,
      (select count(*) from public.companion_set_picks where user_id = $1)::int picks, (select count(*) from public.companion_checklist_items where user_id = $1)::int checklist`, [user])
  const everything = async () => JSON.stringify([await rows(KEPT), await rows(DUP), await q('select id, user_id, status, name from public.rsvps order by id'),
    await q('select id, username, bio, avatar_url from public.profiles order by id'), (await one('select count(*)::int n from private.account_consolidations')).n])

  await step('MIG-064: nothing about consolidation is reachable through the API: no role may run the functions or read the tables', async () => {
    const open = await q(`select r.rolname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r
      where n.nspname = 'private' and p.proname in ('consolidation_fingerprint', 'consolidation_plan', 'preview_consolidation', 'consolidate_accounts')
        and r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.oid, p.oid, 'execute')`)
    const tables = await q(`select r.rolname, t.name from (values ('private.account_consolidations'), ('private.consolidation_archive')) t(name)
      cross join pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role') and has_table_privilege(r.oid, t.name, 'select,insert,update,delete')`)
    const denied = await failure(() => member(ADMIN, () => one('select private.preview_consolidation($1, $2)', [KEPT, DUP])))
    return (open.length === 0 && tables.length === 0 && denied?.code === '42501') || JSON.stringify({ open, tables, denied: denied?.code })
  })

  await step('MIG-064: a preview refuses the same account twice, an administrator as the duplicate, an unfrozen duplicate and a recent session', async () => {
    const same = await preview(KEPT, KEPT)
    const admin = await preview(KEPT, ADMIN)
    const unfrozen = await preview()
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [DUP])
    const fresh = await preview()
    await db.query("update auth.sessions set created_at = now() - interval '2 hours', updated_at = now() - interval '2 hours', refreshed_at = (now() - interval '2 hours') at time zone 'UTC' where user_id = $1", [DUP])
    const ready = await preview()
    await db.query('update auth.users set email_confirmed_at = null where id = $1', [OTHER])
    const unverified = await preview(KEPT, OTHER)
    return (same.status === 'same_account' && admin.blocked === 'secondary_is_administrator' && unfrozen.blocked === 'secondary_not_frozen'
      && fresh.blocked === 'recent_session' && ready.blocked === null && unverified.blocked === 'email_not_verified') || JSON.stringify({ same, admin, unfrozen, fresh, ready, unverified })
  })

  await step('MIG-064: the preview gives counts and the conflicts, and no amount, note or ticket detail', async () => {
    const p = await preview(KEPT, DUP, true)
    // The digest is random hexadecimal and would match a short number by chance.
    const text = JSON.stringify({ ...p, digest: undefined })
    const counted = p.rsvps.both_answered === 4 && p.rsvps.secondary_wins === 2 && p.tickets.both === 2 && p.expenses.secondary === 2 && p.expenses.possible_duplicates === 1
      && p.merchandise.images === 1 && p.artists.both === 1 && p.achievements.both === 1 && p.historical_identities === 1 && p.usernames_retired === 1
      && p.offer.photo === true && p.offer.bio === false && p.confirm_with === 'keep kept_name retire dup_name'
    const leaked = ['7777', '8888', '6500', 'row one', 'another', 'dice', 'seetickets', 'Hoodie', 'biography'].filter((value) => text.includes(value))
    return (counted && leaked.length === 0 && /^[0-9a-f]{64}$/.test(p.digest)) || JSON.stringify({ p, leaked })
  })

  await step('MIG-064: a biography or photo can only be taken over where the kept account has none', async () => {
    const bio = await preview(KEPT, DUP, false, true)
    return bio.blocked === 'nothing_to_adopt' || JSON.stringify(bio)
  })

  await step('MIG-064: it is refused without a named administrator, a stated ownership check, a current preview and the typed confirmation, and changes nothing', async () => {
    const before = await everything()
    const { digest } = await preview(KEPT, DUP, true)
    const codes = []
    for (const over of [{ admin: null }, { admin: KEPT }, { admin: OTHER }, { basis: 'same_name' }, { digest: '0'.repeat(64) }, { confirm: 'keep dup_name retire kept_name' }]) {
      codes.push((await failure(() => run({ digest, ...over })))?.code)
    }
    await db.query(`update public.rsvps set status = 'maybe' where user_id = $1 and show_id = $2`, [KEPT, newerKept])
    codes.push((await failure(() => run({ digest })))?.code)
    await db.query(`update public.rsvps set status = 'going' where user_id = $1 and show_id = $2`, [KEPT, newerKept])
    return (codes.join() === '42501,42501,42501,22023,PT409,22023,PT409' && (await everything()) === before) || codes.join()
  })

  await step('MIG-064: a failure part way through leaves both accounts exactly as they were', async () => {
    const before = await everything()
    await db.exec(`create function private.interrupt_consolidation() returns trigger language plpgsql as $$ begin raise exception 'interrupted'; end; $$;
      create trigger interrupt_consolidation before update on public.merch_items for each row execute function private.interrupt_consolidation();`)
    const { digest } = await preview(KEPT, DUP, true)
    const stopped = await failure(() => run({ digest }))
    await db.exec('drop trigger interrupt_consolidation on public.merch_items; drop function private.interrupt_consolidation();')
    const archived = (await one('select count(*)::int n from private.consolidation_archive')).n
    return (/interrupted/.test(stopped?.message) && (await everything()) === before && archived === 0) || JSON.stringify({ stopped: stopped?.message, archived })
  })

  const auditBefore = JSON.stringify(await q('select id, actor_kind, actor_id, actor_name from private.audit_events order by id'))
  let done
  await step('FT-0305: an opt-out from name sharing on the kept account survives a duplicate that shared', async () => {
    await db.exec('begin')
    try {
      await db.query('update public.member_preferences set share_attendance_names = true where user_id = $1', [DUP])
      await db.query('insert into public.member_preferences (user_id, share_attendance_names) values ($1, false) on conflict (user_id) do update set share_attendance_names = false', [KEPT])
      const { digest } = await preview(KEPT, DUP, true)
      await run({ digest })
      return (await shares(KEPT)) === false
    } finally {
      await db.exec('rollback')
    }
  })

  await step('MIG-064: consolidating moves everything to the kept account and leaves the duplicate holding nothing', async () => {
    const { digest } = await preview(KEPT, DUP, true)
    done = await run({ digest })
    const kept = await rows(KEPT), dup = await rows(DUP)
    return (done.status === 'consolidated' && Object.values(dup).every((n) => n === 0) && kept.rsvps === 5 && kept.costs === 3 && kept.merch === 1
      && kept.badges === 2 && kept.artists === 2 && kept.identities === 1 && kept.picks === 2 && kept.checklist === 26) || JSON.stringify({ done, kept, dup })
  })

  await step('FT-0305: an opt-out from name sharing set only on the duplicate carries to the kept account', async () => (await shares(KEPT)) === false)

  const answer = (showId) => one('select status, name from public.rsvps where user_id = $1 and show_id = $2', [KEPT, showId])
  await step('MIG-064: the most recently updated answer wins, the kept account on a tie; a losing historical answer stays as history', async () => {
    const got = [(await answer(newerDup)).status, (await answer(newerKept)).status, (await answer(tie)).status, (await answer(onlyDup)).status, (await answer(goneDup)).status]
    const history = await one(`select user_id, status from public.rsvps where name = 'Old Dee'`)
    return (got.join() === 'going,going,going,going,not_going' && history.user_id === null && history.status === 'maybe') || JSON.stringify({ got, history })
  })

  await step('MIG-064: secured beats not yet with its details; a winning Not going clears the ticket status and reopens the question', async () => {
    const ticketOf = async (showId) => one(`select (select status from public.show_ticket_status where user_id = $1 and show_id = $2) status, provider_override provider, question_state state
      from public.show_ticket_private where user_id = $1 and show_id = $2`, [KEPT, showId])
    const [a, b, c, d] = [await ticketOf(newerDup), await ticketOf(newerKept), await ticketOf(goneDup), await ticketOf(onlyDup)]
    return (a.status === 'secured' && a.provider === 'dice' && b.status === 'secured' && b.provider === 'tixr' && c.status === null && c.state === 'reopened' && c.provider === 'eventim'
      && d.status === 'secured' && d.provider === 'seetickets') || JSON.stringify({ a, b, c, d })
  })

  await step('MIG-064: attendance choices follow the winning answer, and a choice made on one side only is kept', async () => {
    const choice = async (showId) => one(`select s.reviewed_revision revision, (select count(*)::int from public.show_attendance_entries e where e.user_id = s.user_id and e.show_id = s.show_id) entries
      from public.show_attendance_selections s where s.user_id = $1 and s.show_id = $2`, [KEPT, showId])
    const [a, b, c] = [await choice(newerDup), await choice(newerKept), await choice(onlyDup)]
    return (a.revision === 2 && a.entries === 1 && b.revision === 1 && b.entries === 1 && c.revision === 2 && c.entries === 1) || JSON.stringify({ a, b, c })
  })

  await step('MIG-064: every expense and piece of merchandise is kept with its images, and a likely double entry is noted rather than removed', async () => {
    const amounts = (await q('select amount_minor from public.show_costs where user_id = $1 order by 1', [KEPT])).map((r) => r.amount_minor)
    const images = (await one('select count(*)::int n from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = $1', [KEPT])).n
    const noted = (await one(`select count(*)::int n from private.consolidation_archive where reason = 'possible_duplicate'`)).n
    return (amounts.join() === '7777,7777,8888' && images === 1 && noted === 1) || JSON.stringify({ amounts, images, noted })
  })

  await step('MIG-064: followed artists and awards are unioned with the earlier date; reconciliation is set to run again', async () => {
    const follow = await one(`select added_at < now() - interval '40 days' earlier from public.user_artists where user_id = $1 and artist_id = $2`, [KEPT, shared])
    const badge = await one(`select unlocked_at < now() - interval '30 days' earlier from public.user_badges where user_id = $1 and badge_key = 'first_show'`, [KEPT])
    const pending = (await one('select public.pending_legacy_reconciliation($1) r', [KEPT])).r
    return (follow.earlier && badge.earlier && pending.length === 1) || JSON.stringify({ follow, badge, pending })
  })

  await step('DR-404: planned sets and checklists move to the kept account; a set or item both held stays once, ticked if either was; nothing is lost past the reminder limit', async () => {
    const picks = (await q('select item_id from public.companion_set_picks where user_id = $1 order by item_id', [KEPT])).map((r) => r.item_id)
    const list = await q(`select coalesce(builtin, label) what, done from public.companion_checklist_items where user_id = $1 and show_id = $2 order by 1`, [KEPT, newerDup])
    const second = await q('select label, done from public.companion_checklist_items where user_id = $1 and show_id = $2', [KEPT, newerKept])
    const archived = await q(`select source, reason, count(*)::int n from private.consolidation_archive where source like 'companion%' group by 1, 2 order by 1, 2`)
    const limit = await failure(() => member(KEPT, () => q(`insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'One more')`, [KEPT, newerKept])))
    return (picks.join() === [sets.headliner, sets.opener].sort().join()
      && list.map((r) => `${r.what}:${r.done}`).join() === 'Charger:false,Earplugs:true,policies:false,transport:true'
      && second.length === 22 && second.filter((r) => r.done).length === 1 && limit?.code === '22023'
      && archived.map((r) => `${r.source}/${r.reason}:${r.n}`).join() === 'companion_checklist_items/moved:5,companion_checklist_items/superseded:2,companion_set_picks/moved:1,companion_set_picks/superseded:1')
      || JSON.stringify({ picks, sets, list, second: second.length, limit: limit?.code, archived })
  })

  await step('MIG-076: review answers follow the person: a show either account answered stays answered once, the stronger answer wins, none is lost, and no attendance, answer or statistic is touched', async () => {
    const mine = await q('select show_id, status from public.attendance_reviews where user_id = $1 order by show_id', [KEPT])
    const byShow = Object.fromEntries(mine.map((r) => [r.show_id, r.status]))
    const left = (await one('select count(*)::int n from public.attendance_reviews where user_id = $1', [DUP])).n
    const archived = await q(`select reason, count(*)::int n from private.consolidation_archive where source = 'attendance_reviews' group by 1 order by 1`)
    const kept = await q('select count(*)::int n from public.rsvps where user_id = $1', [KEPT])
    return (mine.length === 4 && byShow[newerDup] === 'confirmed' && byShow[newerKept] === 'confirmed' && byShow[tie] === 'dismissed' && byShow[onlyDup] === 'confirmed' && left === 0
      && archived.map((r) => `${r.reason}:${r.n}`).join() === 'moved:2,superseded:3' && kept[0].n >= 1) || JSON.stringify({ byShow, left, archived })
  })

  await step('MIG-064: the kept profile wins, the photo moves off the duplicate, and the retired username cannot be taken again', async () => {
    const kept = await one('select username, display_name, bio, avatar_url from public.profiles where id = $1', [KEPT])
    const dup = await one('select username, avatar_url from public.profiles where id = $1', [DUP])
    const retired = await one(`select user_id, retired_at is not null retired from public.member_usernames where username = 'dup_name'`)
    const taken = await failure(() => member(OTHER, () => one(`select public.set_my_username('dup_name')`)))
    return (kept.username === 'kept_name' && kept.display_name === 'Kay Kept' && kept.bio === 'Kept biography' && kept.avatar_url === PHOTO
      && dup.username === null && dup.avatar_url === null && retired.user_id === null && retired.retired && taken !== null) || JSON.stringify({ kept, dup, retired, taken: taken?.code })
  })

  await step('MIG-064: what lost is kept privately as whole rows, tied to the kept account', async () => {
    const lost = await q(`select source, count(*)::int n from private.consolidation_archive where reason = 'superseded' group by source order by source`)
    const record = await one('select canonical_user_id, secondary_sha256, performed_by, ownership_basis from private.account_consolidations')
    return (record.canonical_user_id === KEPT && record.secondary_sha256 === sha(DUP) && record.performed_by === ADMIN && record.ownership_basis === 'signed_in_to_both'
      && lost.map((r) => `${r.source}:${r.n}`).join() === 'attendance_reviews:3,companion_checklist_items:2,companion_set_picks:1,profiles:1,rsvps:4,show_attendance_selections:2,show_ticket_private:2,show_ticket_status:3,user_artists:1,user_badges:1') || JSON.stringify({ lost, record })
  })

  await step('MIG-064: the consolidation is its own audit event by the administrator, naming neither account; earlier events are untouched', async () => {
    const event = await one(`select e.actor_id, e.actor_kind, c.entity_label, c.changes, c::text raw from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'account_consolidation'`)
    const earlier = JSON.stringify(await q('select id, actor_kind, actor_id, actor_name from private.audit_events order by id'))
    return (event.actor_id === ADMIN && event.actor_kind === 'member' && !event.raw.includes(KEPT) && !event.raw.includes(DUP) && !/Dee|Kay/.test(event.raw)
      && earlier.startsWith(auditBefore.slice(0, -1))) || JSON.stringify(event)
  })

  await step('MIG-064: running it again reports what was done and changes nothing', async () => {
    const before = await everything()
    const again = await run({ digest: '0'.repeat(64), confirm: '' })
    const p = await preview()
    return (again.status === 'already_consolidated' && again.consolidation_id === done.consolidation_id && p.status === 'already_consolidated' && (await everything()) === before) || JSON.stringify(again)
  })

  await step('MIG-064: the emptied duplicate can then be removed, and removing the kept account later removes its recovery copies with it', async () => {
    const remove = async (user) => {
      const plan = (await one('select private.member_removal_plan($1) p', [user])).p
      const digest = (await one('select private.member_removal_digest($1) d', [JSON.stringify(plan)])).d
      await db.exec('begin')
      await db.query('select private.remove_member_data($1, $2, $3, $4)', [user, ADMIN, plan.confirm_with, digest])
      await db.query(`select set_config('show_tracker.member_removal', $1, true)`, [user])
      await db.query('delete from auth.users where id = $1', [user])
      await db.exec('commit')
    }
    const before = await rows(KEPT)
    await remove(DUP)
    const intact = JSON.stringify(await rows(KEPT)) === JSON.stringify(before)
    await remove(KEPT)
    const left = await one('select (select count(*) from private.account_consolidations)::int records, (select count(*) from private.consolidation_archive)::int copies')
    return (intact && left.records === 0 && left.copies === 0) || JSON.stringify({ intact, left })
  })

  // V2.1 Task 3 (FT-0315, FT-0018): guest counts and the checklist dismissal on a second pair of accounts. A guest count belongs to a
  // Going answer and is never attendance: it follows the answer that stands, two counts are never added, and every count not
  // kept is archived. One Going answer per show stays one Going answer: no guest account, identity or RSVP row is ever created.
  const KEPT2 = id(4), DUP2 = id(5)
  await register(KEPT2, 'Gus Kept')
  await register(DUP2, 'Gail Duplicate')
  await member(KEPT2, () => one('select public.set_my_username($1)', ['guest_kept']))
  await member(DUP2, () => one('select public.set_my_username($1)', ['guest_dup']))
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [DUP2])
  const [bothDupNewer, bothKeptNewer, carry, onlyDup2, dupSaysNo, keptOnly, dupMaybe] =
    [await show('Both going, duplicate newer', 20), await show('Both going, kept newer', 21), await show('Kept has none', 22), await show('Only duplicate', 23),
     await show('Duplicate says no', 24), await show('Only kept', 25), await show('Duplicate maybe', 26)]
  const going = (user, showId, status, age, guests) => rsvp(user, showId, status, age).then(() => guests
    ? db.query('insert into public.rsvp_guests (show_id, user_id, guests) values ($1, $2, $3)', [showId, user, guests]) : null)
  await going(KEPT2, bothDupNewer, 'going', 5, 4); await going(DUP2, bothDupNewer, 'going', 1, 2)
  await going(KEPT2, bothKeptNewer, 'going', 1, 1); await going(DUP2, bothKeptNewer, 'going', 5, 5)
  await going(KEPT2, carry, 'going', 1, null); await going(DUP2, carry, 'going', 5, 3)
  await going(DUP2, onlyDup2, 'going', 2, 2)
  await going(KEPT2, dupSaysNo, 'going', 9, 4); await going(DUP2, dupSaysNo, 'not_going', 1, null)
  await going(KEPT2, keptOnly, 'going', 3, 1)
  await going(KEPT2, dupMaybe, 'going', 9, 2); await going(DUP2, dupMaybe, 'maybe', 1, null)
  const guestsOf = async (user) => Object.fromEntries((await q('select show_id, guests from public.rsvp_guests where user_id = $1', [user])).map((r) => [r.show_id, r.guests]))
  const run2 = (over = {}) => run({ kept: KEPT2, dup: DUP2, confirm: 'keep guest_kept retire guest_dup', photo: false, ...over })

  await step('FT-0018: a checklist hidden on either account stays hidden on the kept account; the kept account keeps its own time', async () => {
    const prefs = async () => (await one('select account_checklist_dismissed_at at from public.member_preferences where user_id = $1', [KEPT2]))?.at
    const stamp = (user, when) => db.query(
      `insert into public.member_preferences (user_id, account_checklist_dismissed_at) values ($1, $2) on conflict (user_id) do update set account_checklist_dismissed_at = excluded.account_checklist_dismissed_at`, [user, when])
    const outcome = []
    for (const [kept, dup] of [[null, '2026-03-02T10:00:00Z'], ['2026-03-01T10:00:00Z', '2026-03-02T10:00:00Z'], [null, null]]) {
      await db.exec('begin')
      try {
        await stamp(KEPT2, kept); await stamp(DUP2, dup)
        await run2({ digest: (await preview(KEPT2, DUP2)).digest })
        const got = await prefs()
        outcome.push(got ? new Date(got).toISOString().slice(0, 10) : null)
      } finally {
        await db.exec('rollback')
      }
    }
    return outcome.join() === '2026-03-02,2026-03-01,' || JSON.stringify(outcome)
  })

  await step('FT-0053: consolidating revokes the retired duplicate\'s calendar link and leaves the kept account\'s link as it was', async () => {
    const digests = async () => Object.fromEntries((await q('select user_id, token_hash from private.calendar_feed_credentials where user_id in ($1, $2)', [KEPT2, DUP2])).map((r) => [r.user_id, r.token_hash]))
    await db.exec('begin')
    try {
      await db.query('insert into private.calendar_feed_credentials (user_id, token_hash) values ($1, $3), ($2, $4)', [KEPT2, DUP2, 'a'.repeat(64), 'b'.repeat(64)])
      const before = await digests()
      await run2({ digest: (await preview(KEPT2, DUP2)).digest })
      const after = await digests()
      return (Object.keys(before).length === 2 && Object.keys(after).length === 1 && after[KEPT2] === 'a'.repeat(64) && after[DUP2] === undefined) || JSON.stringify({ before: Object.keys(before).length, after })
    } finally {
      await db.exec('rollback')
    }
  })

  let guestRun
  const guestRowsBefore = (await one('select count(*)::int n from public.rsvp_guests where user_id in ($1, $2)', [KEPT2, DUP2])).n
  await step('FT-0315: consolidating keeps one count per show, following the answer that stands, and never adds two counts together', async () => {
    guestRun = await run2({ digest: (await preview(KEPT2, DUP2)).digest })
    const got = await guestsOf(KEPT2)
    const expected = { [bothDupNewer]: 2, [bothKeptNewer]: 1, [carry]: 3, [onlyDup2]: 2, [keptOnly]: 1 }
    const rsvps = (await one('select count(*)::int n from public.rsvps where user_id = $1', [KEPT2])).n
    const left = (await one('select count(*)::int n from public.rsvp_guests where user_id = $1', [DUP2])).n
    return (guestRun.status === 'consolidated' && JSON.stringify(got, Object.keys(got).sort()) === JSON.stringify(expected, Object.keys(expected).sort()) && rsvps === 7 && left === 0)
      || JSON.stringify({ guestRun, got, expected, rsvps, left })
  })

  await step('FT-0315: a count survives only on a Going answer, and is never counted as attendance or added to the answers', async () => {
    const stale = await q(`select g.show_id from public.rsvp_guests g left join public.rsvps r on r.show_id = g.show_id and r.user_id = g.user_id where r.status is distinct from 'going'`)
    const none = await guestsOf(KEPT2)
    const answers = (await q('select status from public.rsvps where user_id = $1 and show_id in ($2, $3)', [KEPT2, dupSaysNo, dupMaybe])).map((r) => r.status).sort()
    const summary = await q('select count(*)::int n from public.rsvps where user_id = $1 and status = $2', [KEPT2, 'going'])
    return (stale.length === 0 && none[dupSaysNo] === undefined && none[dupMaybe] === undefined && answers.join() === 'maybe,not_going' && summary[0].n === 5) || JSON.stringify({ stale, none, answers, summary })
  })

  await step('FT-0315: every count that is not kept is archived whole, the ones carried over are recorded, and the rows add up', async () => {
    const archived = await q(`select reason, count(*)::int n from private.consolidation_archive where source = 'rsvp_guests' group by reason order by reason`)
    const dropped = await q(`select row_data ->> 'guests' g from private.consolidation_archive where source = 'rsvp_guests' and reason = 'superseded' order by 1`)
    const kept = Object.keys(await guestsOf(KEPT2)).length
    return (archived.map((r) => `${r.reason}:${r.n}`).join() === 'moved:3,superseded:4' && dropped.map((r) => r.g).join() === '2,4,4,5'
      && guestRun.superseded_rows.rsvp_guests === 4 && guestRowsBefore === 9 && kept + 4 === guestRowsBefore) || JSON.stringify({ archived, dropped, guestRun: guestRun.superseded_rows, guestRowsBefore, kept })
  })
  // V2.1 Task 8: pronouns. The kept account's own always stand; a value only the duplicate has moves across; two values are never
  // combined. Each case is its own rolled-back consolidation of a third pair, and the duplicate's whole profile row (pronouns included)
  // is archived either way.
  const KEPT3 = id(6), DUP3 = id(7)
  await register(KEPT3, 'Pat Kept')
  await register(DUP3, 'Pia Duplicate')
  await member(KEPT3, () => one('select public.set_my_username($1)', ['pronoun_kept']))
  await member(DUP3, () => one('select public.set_my_username($1)', ['pronoun_dup']))
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [DUP3])
  const run3 = (over = {}) => run({ kept: KEPT3, dup: DUP3, confirm: 'keep pronoun_kept retire pronoun_dup', photo: false, ...over })
  const pronounCase = async (kept, dup, over = {}) => {
    await db.exec('begin')
    try {
      await db.query('update public.profiles set pronouns = $2 where id = $1', [KEPT3, kept])
      await db.query('update public.profiles set pronouns = $2 where id = $1', [DUP3, dup])
      if (over.bio) await db.query("update public.profiles set bio = 'Duplicate biography' where id = $1", [DUP3])
      const result = await run3({ digest: (await preview(KEPT3, DUP3, false, Boolean(over.bio))).digest, ...over })
      const keptNow = (await one('select pronouns from public.profiles where id = $1', [KEPT3])).pronouns
      const archived = await q(`select row_data ->> 'pronouns' p from private.consolidation_archive where consolidation_id = $1 and source = 'profiles' and reason = 'superseded'`, [result.consolidation_id])
      return { status: result.status, kept: keptNow, archived: archived.map((r) => r.p) }
    } finally {
      await db.exec('rollback')
    }
  }

  await step('V2.1 Task 8: pronouns on neither account stay empty', async () => {
    const r = await pronounCase(null, null)
    return (r.status === 'consolidated' && r.kept === null && r.archived.length === 1 && r.archived[0] === null) || JSON.stringify(r)
  })
  await step('V2.1 Task 8: pronouns only the duplicate has move to the kept account, as typed', async () => {
    const r = await pronounCase(null, 'She/They ✦')
    return (r.status === 'consolidated' && r.kept === 'She/They ✦' && r.archived.join() === 'She/They ✦') || JSON.stringify(r)
  })
  await step('V2.1 Task 8: pronouns only the kept account has stay', async () => {
    const r = await pronounCase('they/them/theirs', null)
    return (r.status === 'consolidated' && r.kept === 'they/them/theirs' && r.archived.length === 1 && r.archived[0] === null) || JSON.stringify(r)
  })
  await step('V2.1 Task 8: matching pronouns stay as one value', async () => {
    const r = await pronounCase('he/him', 'he/him')
    return (r.status === 'consolidated' && r.kept === 'he/him' && r.archived.join() === 'he/him') || JSON.stringify(r)
  })
  await step("V2.1 Task 8: conflicting pronouns keep the kept account's own and are never combined; the duplicate's are archived", async () => {
    const r = await pronounCase('they/them', 'she/her')
    return (r.status === 'consolidated' && r.kept === 'they/them' && r.archived.join() === 'she/her') || JSON.stringify(r)
  })
  await step("V2.1 Task 8: taking over the duplicate's bio does not change pronouns, and a value only the duplicate has still moves", async () => {
    const both = await pronounCase('they/them', 'she/her', { bio: true })
    const only = await pronounCase(null, 'she/her', { bio: false })
    return (both.status === 'consolidated' && both.kept === 'they/them' && only.kept === 'she/her') || JSON.stringify({ both, only })
  })
}
