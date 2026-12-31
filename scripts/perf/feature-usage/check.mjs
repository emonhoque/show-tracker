// Are the figures right? Every option is compared with a count made here, in JavaScript, from the plain rows: nothing of the SQL under test is used for it.
// Each scenario runs in a transaction that is taken back, with all three kept forms switched on, so that they meet exactly the same change.
import { createHash } from 'node:crypto'
import { KEPT, SOURCES } from './sources.mjs'

const id = (word) => { const h = createHash('md5').update(word).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` }
const member = (k) => `'${id(`member${k}`)}'::uuid`
const act = (body) => `do $do$ begin ${body} end $do$;`
const signIn = (k) => act(`perform set_config('request.jwt.claim.sub', '${id(`member${k}`)}', true);`)
const condition = (part) => part.where?.match(/^(\w+) = '(\w+)'$/)

const PARTS = SOURCES.flatMap((source) => source.parts.map((part) => ({ source, part })))
const PLAIN = [
  `select json_build_array('member', p.id, extract(epoch from u.banned_until), m.feature_visibility) from public.profiles p join auth.users u on u.id = p.id left join public.member_preferences m on m.user_id = p.id`,
  `select json_build_array('out', user_id) from private.account_suspensions union all select json_build_array('out', user_id) from private.account_deletions`,
  `select json_build_array('joined', secondary_sha256) from private.account_consolidations`,
  `select json_build_array('show', id, extract(epoch from date_time), recycled_at is not null) from public.shows`,
  `select json_build_array('now', extract(epoch from now()))`,
  `select json_build_array('given', feature, user_id) from private.feature_access`,
  ...PARTS.map(({ part }, index) => `select json_build_array(${index}, t.${part.user}, ${part.at ? `extract(epoch from t.${part.at})` : 'null'}, ${part.show ? `t.${part.show}` : 'null'}, ${condition(part) ? `t.${condition(part)[1]}` : 'null'}, ${part.raw ?? 'null'}) from ${part.table} t`),
].join(';\n') + ';'

/** The expected figures from the plain rows. */
export function expected(rows) {
  const members = new Map(), out = new Set(), joined = new Set(), shows = new Map(), given = new Map(), plain = []
  let now = 0
  for (const [kind, ...row] of rows) {
    if (kind === 'member') members.set(row[0], { banned: row[1], hides: row[2] ?? {} })
    else if (kind === 'out') out.add(row[0])
    else if (kind === 'joined') joined.add(row[0])
    else if (kind === 'show') shows.set(row[0], { at: row[1], bin: row[2] })
    else if (kind === 'given') given.set(row[0], (given.get(row[0]) ?? new Set()).add(row[1]))
    else if (kind === 'now') now = row[0]
    else if (typeof kind === 'number') plain.push([kind, ...row])
  }
  const active = new Set([...members].filter(([user, { banned }]) => !(banned > now) && !out.has(user) && !(joined.size && joined.has(createHash('sha256').update(user).digest('hex')))).map(([user]) => user))
  const figures = Object.fromEntries(SOURCES.map(({ key }) => [key, { users: new Set(), records: 0, months: {}, recent: { 30: [new Set(), 0], 90: [new Set(), 0], 365: [new Set(), 0] } }]))
  for (const [index, user, at, show, value, raw] of plain) {
    const { source, part } = PARTS[index]
    if (!active.has(user) || (condition(part) && condition(part)[2] !== value)) continue
    const its = show && shows.get(show)
    if (its?.bin || (part.past && !(its.at < now))) continue
    const n = part.count ? part.count(raw) : 1
    if (!n) continue
    const figure = figures[source.key]
    figure.users.add(user); figure.records += n
    if (at === null) continue
    const month = new Date(at * 1000).toISOString().slice(0, 7)
    figure.months[month] = (figure.months[month] ?? 0) + n
    for (const [days, recent] of Object.entries(figure.recent)) if (at >= now - days * 86400) { recent[0].add(user); recent[1] += n }
  }
  const hidden = {}
  for (const user of active) for (const [feature, shown] of Object.entries(members.get(user).hides)) if (shown === false) hidden[feature] = (hidden[feature] ?? 0) + 1
  return {
    audience: { members: active.size, hidden, dreams: [...(given.get('dream_festivals') ?? [])].filter((user) => active.has(user)).length },
    figures: Object.fromEntries(SOURCES.map(({ key, dated }) => { const f = figures[key]; return [key, { members: f.users.size, records: f.records, months: f.months, recent: dated === 'none' ? null : Object.fromEntries(Object.entries(f.recent).map(([days, [users, n]]) => [days, [users.size, n]])) }] })),
  }
}
const sorted = (value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value
export const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

/** What each option answers. `parts` are the pieces of a figure the option can tell at all. */
const OPTIONS = {
  now: { read: 'bench.open_now()', parts: ['members', 'records', 'months', 'recent'], keys: SOURCES },
  cached: { read: "bench.open_cached('0 seconds')", parts: ['members', 'records', 'months', 'recent'], keys: SOURCES },
  hybrid: { read: 'bench.open_hybrid()', parts: ['members', 'records', 'months', 'recent'], keys: SOURCES },
  totals: { read: 'bench.open_totals()', parts: ['members', 'records', 'months'], keys: KEPT },
  split: { read: 'bench.open_split()', parts: ['members', 'records', 'months'], keys: KEPT },
  members: { read: 'bench.open_members()', parts: ['members', 'records'], keys: KEPT },
}
/** The names of the figures an option answers wrongly. */
export function wrong(option, answer, want) {
  const { parts, keys } = OPTIONS[option]
  const list = keys.filter(({ key }) => parts.some((part) => !same(answer.figures[key]?.[part] ?? null, want.figures[key][part]))).map(({ key }) => key)
  const { members, hidden, features } = answer.audience
  if (members !== want.audience.members || !same(hidden, want.audience.hidden) || features.dream_festivals.may !== want.audience.dreams) list.push('audience')
  return list
}

// Batches for the application's own import (public.run_show_package), which takes 100 shows at a time.
export const importShows = (first, sets = 1) => Array.from({ length: sets }, (_, set) => {
  const op = `md5('import${first}-${set}')::uuid`, digest = `repeat(md5('import${first}-${set}'), 2)`
  return `perform public.begin_show_import(${op}, ${digest}, 100, '{}'); perform public.run_show_package(${op}, ${digest}, jsonb_build_object('venues', (select jsonb_build_array(jsonb_build_object('key', 'hall', 'id', v.id)) from public.venues v where v.name = 'Synthetic Hall 1'),
    'artists', '[]'::jsonb, 'groups', '[]'::jsonb, 'updates', '[]'::jsonb, 'shows', (select jsonb_agg(jsonb_build_object('import_id', 'i' || g, 'date', to_char(d, 'YYYY-MM-DD'), 'zone', null, 'venue', 'hall', 'group', null, 'poster', null, 'lineup', '[]'::jsonb, 'separate', '[]'::jsonb,
      'show', jsonb_build_object('title', 'Imported Night ${first}-${set}-' || g, 'date_time', to_char(d, 'YYYY-MM-DD') || 'T23:30:00Z', 'time_local', '18:30', 'venue', v.name, 'city', v.city, 'ticket_url', null, 'ticket_provider', null, 'google_photos_url', null, 'notes', null)))
      from (select g, current_date + 400 + ${set} * 100 + g as d from generate_series(1, 100) g) x cross join public.venues v where v.name = 'Synthetic Hall 1')));`
}).join('\n  ')
export const lockAccount = (retire) => `update auth.users set banned_until = now() + interval '10 years' where id = ${member(retire)};`
export const joinAccounts = (keep, retire) => `perform private.consolidate_accounts(${member(keep)}, ${member(retire)}, ${member(1)}, 'signed_in_to_both', encode(sha256(convert_to(p.plan::text, 'UTF8')), 'hex'), p.plan ->> 'confirm_with') from (select private.consolidation_plan(${member(keep)}, ${member(retire)}, false, false) as plan) p;`
const FREE = "(select b.id from bench.shows b where b.free order by b.k limit 1)"

/** `drifts`: the options that are known to be wrong after it, which is a result of this evaluation and not a fault of the test. */
export const SCENARIOS = [
  { name: 'at the start' },
  { name: 'the first, a second and the last record of a member', sql: `${signIn(2)} delete from public.merch_items where user_id = ${member(2)}; insert into public.merch_items (user_id, artist_name, name, category, quantity, currency) values (${member(2)}, 'A', 'One', 'shirt', 1, 'USD');
     insert into public.merch_items (user_id, artist_name, name, category, quantity, currency) values (${member(2)}, 'A', 'Two', 'shirt', 1, 'USD'); delete from public.member_goals where user_id = ${member(2)}; delete from public.artist_bucket_list where user_id = ${member(3)};` },
  { name: 'an answer given, changed and taken back; Not going', sql: `${signIn(2)} ${act(`perform public.set_my_rsvp(${FREE}, 'going'); perform public.set_my_rsvp(${FREE}, 'not_going');`)} delete from public.rsvps where user_id = ${member(2)} and show_id = ${FREE}; ${act(`perform public.set_my_rsvp(${FREE}, 'maybe');`)}` },
  { name: 'the same request twice', sql: `${signIn(2)} ${act(`perform public.set_my_rsvp(${FREE}, 'going'); perform public.set_my_rsvp(${FREE}, 'going');`)} insert into public.artist_bucket_list (user_id, artist_id) select ${member(2)}, id from public.artists order by id limit 1 on conflict do nothing; insert into public.artist_bucket_list (user_id, artist_id) select ${member(2)}, id from public.artists order by id limit 1 on conflict do nothing;` },
  { name: 'a save that fails', sql: `savepoint before; insert into public.member_goals (user_id, kind, target, period_kind) values (${member(4)}, 'cities', 7, 'lifetime'); rollback to savepoint before;` },
  { name: 'choices changed in place (Top Picks, Help me choose, Passport)', sql: `update public.member_preferences set hall_of_fame = '{"concerts":[{"show":"${id('show1')}"}]}', showdown = '{}', passport_stamped = array['venue:a', 'venue:b'] where user_id in (${member(2)}, ${member(3)}, ${member(4)});` },
  { name: '500 records in one statement', sql: `insert into public.rsvps (show_id, user_id, status, updated_at) select s.id, m.id, 'going', now() - s.k * interval '1 day' from bench.shows s cross join bench.members m where s.free and m.k <= 10 on conflict do nothing;` },
  { name: '500 shows through the import', sql: `${signIn(1)} ${act(importShows(1, 5))}` },
  { name: 'an account deleted for good', mayDrift: ['totals', 'split'], why: 'a record of a show in the recycling bin is taken off although it did not count; the made-up members have one at 10x and none at 1x and 100x', sql: act(`perform private.erase_account(${member(2)}, true); perform private.erase_account(${member(8)}, true);`) },
  { name: 'two accounts joined', sql: `${lockAccount(5)} ${act(joinAccounts(4, 5))}` },
  { name: 'suspended and lifted; deletion planned and stopped', sql: `insert into private.account_suspensions (user_id, id, reason) values (${member(3)}, gen_random_uuid(), 'Synthetic'); insert into private.account_deletions (user_id, id, by_member, due_at) values (${member(3)}, gen_random_uuid(), true, now() + interval '14 days'), (${member(4)}, gen_random_uuid(), true, now() + interval '14 days');
     insert into public.member_goals (user_id, kind, target, period_kind) values (${member(4)}, 'cities', 7, 'lifetime'); delete from private.account_suspensions where user_id in (${member(3)}, ${member(7)}); delete from private.account_deletions where user_id = ${member(4)};` },
  { name: 'a show put into the recycling bin', drifts: ['totals', 'split', 'members'], why: 'the records stay and only stop counting; it would need a rule of its own on shows', sql: `${signIn(1)} ${act(`perform public.recycle_shows(array(select b.id from bench.shows b join public.shows s using (id) where b.k <= 40 and s.recycled_at is null), null);`)}` },
  { name: 'shows deleted for good, with everybody\'s records', sql: `${signIn(1)} ${act(`perform public.recycle_shows(array(select b.id from bench.shows b join public.shows s using (id) where b.k <= 40 and s.recycled_at is null), null);`)} ${act('perform public.purge_recycled_shows(array(select b.id from bench.shows b where b.k <= 40));')}` },
  { name: 'a lock that ends by itself', drifts: ['totals', 'split'], why: 'only time passes, nothing is written', sql: `alter table auth.users disable trigger user; update auth.users set banned_until = now() - interval '1 second' where id = ${member(9)};` },
  { name: 'a restore that loads records while triggers rest', drifts: ['totals', 'split', 'members'], why: 'the totals of the backup, or none, stand beside other records', sql: `set local session_replication_role = replica; insert into public.member_goals (user_id, kind, target, period_kind) select id, 'cities', 7, 'lifetime' from bench.members where k between 2 and 5; set local session_replication_role = origin;` },
  { name: 'the same, then the totals written again', sql: `set local session_replication_role = replica; insert into public.member_goals (user_id, kind, target, period_kind) select id, 'cities', 7, 'lifetime' from bench.members where k between 2 and 5; set local session_replication_role = origin; ${act('perform bench.rebuild();')}` },
]

/** What did not go as described above: a figure that is wrong where it should be right, or a known drift that is gone. `mayDrift` depends on the made-up data. */
export const surprise = ({ name, drifts = [], mayDrift = [] }, wrongs) => Object.entries(wrongs).filter(([option, list]) => (list.length > 0) !== drifts.includes(option) && !mayDrift.includes(option))
  .map(([option, list]) => `${name}: ${option} ${list.length ? `is wrong in ${list.join(', ')}` : 'was expected to drift and did not'}`)

/** Runs one scenario, asks each of `reads` as a full administrator, and counts the same state here. Everything is taken back. */
export async function answersAfter(db, { sql = '' }, reads) {
  const rows = await db.json(`begin;\n${sql}\n${PLAIN}\n${signIn(1)}\nset local role authenticated;\n${Object.entries(reads).map(([option, read]) => `select json_build_array('answer', '${option}', ${read});`).join('\n')}\nrollback;`)
  return { want: expected(rows), answers: Object.fromEntries(rows.filter(([kind]) => kind === 'answer').map(([, option, answer]) => [option, answer])) }
}

/** Runs one scenario and answers, for each option, which figures are wrong. */
export async function scenario(db, each) {
  const { want, answers } = await answersAfter(db, each, Object.fromEntries(Object.entries(OPTIONS).map(([option, { read }]) => [option, read])))
  return { want, wrong: Object.fromEntries(Object.entries(answers).map(([option, answer]) => [option, wrong(option, answer, want)])) }
}

/** Nobody but a full administrator gets an answer, and no answer names anybody. */
export async function access(db) {
  const every = Object.entries({ ...OPTIONS, cached: { read: "bench.open_cached('1 hour')" } })
  const tryAll = (role, sub) => `begin; insert into private.admin_permissions (user_id, permission) select ${member(2)}, x from unnest(private.grantable_permissions()) x on conflict do nothing; ${sub ? signIn(sub) : ''} set local role ${role};
    do $do$ declare v text; begin ${every.map(([option, { read }]) => `begin perform ${read}; v := concat_ws(',', v, '${option}'); exception when insufficient_privilege then null; end;`).join(' ')} perform set_config('bench.got', coalesce(v, ''), true); end $do$; select to_json(current_setting('bench.got')); rollback;`
  const got = {}
  for (const [who, role, sub] of [['a member', 'authenticated', 3], ['a delegated administrator with every permission', 'authenticated', 2], ['a visitor', 'anon', null], ['no session', 'authenticated', null]]) got[who] = (await db.json(tryAll(role, sub))).at(-1)
  const answers = await db.json(`begin; ${signIn(1)} set local role authenticated; ${every.map(([, { read }]) => `select to_json(${read}::text);`).join(' ')} rollback;`)
  return { got, names: answers.some((text) => /[0-9a-f]{8}-[0-9a-f]{4}-|@|Synthetic|Member \d/i.test(text)) }
}
