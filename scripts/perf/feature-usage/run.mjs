// The Feature Usage benchmark (FT-0412): counting when the page opens, the same kept for a while, totals kept with every change, and the hybrid.
//
//   node scripts/perf/feature-usage/run.mjs [--scales 1,10,100] [--quick] [--out <folder>]
//
// Real migrations, made-up records, a throwaway local PostgreSQL. README.md says what each figure means and what it cannot say.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCENARIOS, access, importShows, joinAccounts, lockAccount, scenario, surprise } from './check.mjs'
import { startCluster } from './cluster.mjs'
import { ACTIONS, SCHEMA } from './sources.mjs'
import { change, mean, median, spread } from './stats.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url)), ROOT = path.resolve(HERE, '../../..')
const option = (name, otherwise) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? otherwise : process.argv[at + 1] }
const QUICK = process.argv.includes('--quick')
const SCALES = option('scales', '1,10,100').split(',').map(Number)
const OUT = path.resolve(option('out', path.join(ROOT, '.local', 'feature-usage')))
const FORMS = ['none', 'totals', 'split', 'members']
const read = (file) => readFileSync(path.join(HERE, file), 'utf8')
const git = (...args) => { try { return execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim() } catch { return null } }
const say = (...words) => console.log(new Date().toISOString().slice(11, 19), ...words)

const cluster = startCluster()
process.on('exit', () => cluster.stop())
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))
/** The server and pgbench are waited for in one piece; between two of them the computer may tell us to stop. */
const breathe = () => new Promise(setImmediate)

const migrations = path.join(ROOT, 'supabase/migrations')
const files = readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()
cluster.sql('postgres', 'create database empty;')
cluster.sql('empty', read('stubs.sql'))
for (const file of files) cluster.sql('empty', readFileSync(path.join(migrations, file), 'utf8'))
say(`${files.length} migrations applied`)

// -- What a request looks like: PostgREST opens a transaction, takes the role and the session, and asks once.
const as = (who) => `begin;\nset local role authenticated;\nselect set_config('request.jwt.claim.sub', ${who}, true);\n`
const ADMIN = "md5('member1')::uuid::text"
const page = (call) => `${as(ADMIN)}select ${call};\ncommit;\n`
const OPEN = {
  'on demand': page('bench.open_now()'),
  'cached, kept': page("bench.open_cached('1 day')"),
  'cached, counted anew': page("bench.open_cached('0 seconds')"),
  'kept totals': page('bench.open_totals()'),
  'kept totals, split': page('bench.open_split()'),
  'kept numbers for each member': page('bench.open_members()'),
  hybrid: page('bench.open_hybrid()'),
}

// -- Ordinary saves, each given and taken back, so that the data stays the same: an answer (the application's own function), an expense, an artist on the bucket list.
const pair = (scale, first, second, more = '') => `\\set m random(2, ${10 * scale})\n\\set s random(1, ${13 * scale})\n\\set x random(1, 1000000000)\n${more}${as("(select id::text from bench.savers where n = 1 + :m % (select count(*) from bench.savers))")}${first}\ncommit;\n${as("(select id::text from bench.savers where n = 1 + :m % (select count(*) from bench.savers))")}${second}\ncommit;\n`
const free = '(select id from bench.free_shows where n = :s)'
const SAVES = (scale) => ({
  answer: pair(scale, `select public.set_my_rsvp(${free}, 'going');`, `delete from public.rsvps where user_id = auth.uid() and show_id = ${free};`),
  expense: pair(scale, `insert into public.show_costs (show_id, user_id, category, amount_minor, currency) values (${free}, auth.uid(), 'travel', :x, 'USD');`, `delete from public.show_costs where user_id = auth.uid() and show_id = ${free} and amount_minor = :x;`),
  bucket: pair(scale, "insert into public.artist_bucket_list (artist_id) select id from bench.free_artists where n = 1 + :x % 40 on conflict do nothing;", 'delete from public.artist_bucket_list where user_id = auth.uid() and artist_id = (select id from bench.free_artists where n = 1 + :x % 40);'),
})
const EXTRA = (scale) => `
create table bench.savers as select row_number() over (order by k)::int as n, id from bench.members m where private.account_is_active(m.id) and k > 1; alter table bench.savers add primary key (n);
create table bench.free_shows as select row_number() over (order by k)::int as n, id from bench.shows where free; alter table bench.free_shows add primary key (n);
create table bench.free_artists as select g as n, md5('artist' || (${313 * scale} + g))::uuid as id from generate_series(1, 40) g; alter table bench.free_artists add primary key (n);
create table bench.few as select n, id from bench.savers where n <= 3; -- members without a list yet, whose first and last records are made at the same moment
set session_replication_role = replica; delete from public.artist_bucket_list where user_id in (select id from bench.few); set session_replication_role = origin;
grant select on bench.savers, bench.free_shows, bench.free_artists, bench.few to authenticated;
insert into bench.usage_daily select current_date - d, a.k, 'actions', 1 + floor(bench.roll(a.k || d) * 4 * ${scale}) from bench.usage_actions a cross join generate_series(1, 364) d;
insert into bench.usage_daily select date_trunc('week', now() - w * interval '1 week')::date, t.k, x.figure, case x.figure when 'members' then t.members else t.records end from bench.totals t cross join generate_series(1, 52) w cross join (values ('members'), ('records')) x(figure) where t.m = '-infinity' on conflict do nothing;`

/** The time of one piece of work in the database, taken back afterwards. */
const timed = (db, body, before = '') => cluster.json(db, `begin; ${before} do $do$ begin perform set_config('request.jwt.claim.sub', ${ADMIN}, true); end $do$;
do $do$ declare v_start timestamptz := clock_timestamp(); begin ${body} perform set_config('bench.ms', (extract(epoch from clock_timestamp() - v_start) * 1000)::text, true); end $do$; select to_json(current_setting('bench.ms')::numeric); rollback;`)[0]
const switchOn = (db, ...forms) => cluster.sql(db, `select bench.use(${(forms.length ? forms : ['none']).map((form) => `'${form}'`).join(', ')}) is null;`)
const rebuild = (db) => cluster.sql(db, 'do $do$ begin perform bench.rebuild(); end $do$; vacuum analyze bench.totals; vacuum analyze bench.changes; vacuum analyze bench.member_counts;')
/** A load with the number of deadlocks the server ended meanwhile. */
const crowd = (db, ...load) => { const before = cluster.deadlocks(db), got = cluster.load(db, ...load); return { ...got, deadlocks: cluster.deadlocks(db) - before } }
/** Every form after the other, again and again in another order, so that a slow moment of the computer meets all of them. */
async function rounds(count, names, work) {
  const got = Object.fromEntries(names.map((name) => [name, []]))
  for (let round = 0; round < count; round++) for (let i = 0; i < names.length; i++) { const name = names[(i + round) % names.length]; got[name].push(work(name, round)); await breathe() }
  return got
}

async function measure(scale) {
  const db = `scale${scale}`, saves = SAVES(scale), out = { scale }
  cluster.sql('postgres', `create database ${db} template empty;`)
  cluster.sql(db, read('seed.sql').replaceAll('__N__', scale))
  cluster.sql(db, SCHEMA)
  cluster.sql(db, `do $do$ begin perform bench.rebuild(); end $do$; ${EXTRA(scale)} do $do$ begin perform bench.rebuild(); end $do$;`)
  cluster.sql(db, 'vacuum analyze; checkpoint;')
  out.rows = Object.fromEntries(cluster.json(db, "select json_build_array(schemaname || '.' || relname, n_live_tup) from pg_stat_user_tables where schemaname in ('public', 'private', 'auth') and n_live_tup > 0 order by n_live_tup desc"))
  out.bytes = cluster.json(db, 'select to_json(pg_database_size(current_database()))')[0]
  say(`scale ${scale}: ${Object.values(out.rows).reduce((a, b) => a + b, 0)} rows`)

  // 1. Right or wrong.
  const direct = { json: async (text) => cluster.json(db, text) }
  switchOn(db, 'totals', 'split', 'members')
  rebuild(db)
  out.correct = []
  for (const each of SCENARIOS) { const { wrong } = await scenario(direct, each); out.correct.push({ name: each.name, wrong, drifts: each.drifts ?? [], why: each.why }) }
  out.access = await access(direct)
  switchOn(db)
  say('  correctness done')

  // 2. Opening the page.
  const names = Object.keys(OPEN), each = QUICK ? 3 : { 1: 60, 10: 30, 100: 12 }[scale] ?? 12
  cluster.sql(db, `do $do$ begin perform set_config('request.jwt.claim.sub', ${ADMIN}, true); perform bench.open_cached('0 seconds'); end $do$;`)
  const opened = await rounds(QUICK ? 2 : 5, names, (name) => cluster.load(db, [OPEN[name]], { each }).times.slice(1)) // the first one of a connection also makes the plan
  out.open = Object.fromEntries(names.map((name) => [name, { ...spread(opened[name].flat()), byRound: opened[name].map(median) }]))
  for (const name of names) {
    const call = OPEN[name].match(/select (bench\..*);/)[1]
    const [facts] = cluster.json(db, `begin; do $do$ begin perform set_config('request.jwt.claim.sub', ${ADMIN}, true); perform ${call}; end $do$; select json_build_object('rows', (select sum(seq_tup_read + coalesce(idx_tup_fetch, 0)) from pg_stat_xact_all_tables where schemaname in ('public', 'private', 'auth', 'bench')),
      'tables', (select count(*) from pg_stat_xact_all_tables where schemaname in ('public', 'private', 'auth', 'bench') and seq_scan + coalesce(idx_scan, 0) > 0), 'bytes', octet_length((${call})::text)); rollback;`)
    const plan = JSON.parse(cluster.sql(db, `begin; do $do$ begin perform set_config('request.jwt.claim.sub', ${ADMIN}, true); perform ${call}; end $do$; explain (analyze, buffers, format json) select ${call}; rollback;`))[0].Plan
    Object.assign(out.open[name], { rowsRead: facts.rows, tables: facts.tables, answerBytes: facts.bytes, pages: plan['Shared Hit Blocks'] + plan['Shared Read Blocks'] })
  }
  out.afterRestart = {}
  for (const name of ['on demand', 'cached, kept', 'kept totals', 'hybrid']) out.afterRestart[name] = spread(Array.from({ length: QUICK ? 1 : 3 }, () => { cluster.restart(); return cluster.load(db, [OPEN[name]], { each: 1 }).times[0] }))
  out.withoutJitOff = timed(db, `perform set_config('jit', 'on', true); perform bench.count_now();`)
  out.repair = spread(Array.from({ length: QUICK ? 1 : 5 }, () => timed(db, 'perform bench.rebuild();')))
  say('  opening done')

  // 3. One save, alone. "none, again" is the same as "none": its difference is what this computer cannot tell apart.
  out.save = {}
  for (const [kind, text] of Object.entries(saves)) {
    const forms = [...FORMS, 'none, again']
    const got = await rounds(QUICK ? 3 : 15, forms, (form) => { switchOn(db, ...(FORMS.indexOf(form) > 0 ? [form] : [])); return mean(cluster.load(db, [text], { each: QUICK ? 40 : 150, durable: false }).times) / 2 })
    out.save[kind] = Object.fromEntries(forms.map((form) => [form, { ...spread(got[form]), ...(form !== 'none' && { change: change(got.none, got[form]) }) }]))
  }
  const durable = await rounds(QUICK ? 2 : 6, FORMS, (form) => { switchOn(db, ...(form === 'none' ? [] : [form])); return mean(cluster.load(db, [saves.expense], { each: 100 }).times) / 2 })
  out.saveDurable = Object.fromEntries(FORMS.map((form) => [form, { ...spread(durable[form]), ...(form !== 'none' && { change: change(durable.none, durable[form]) }) }]))
  // What a save writes does not depend on the computer.
  cluster.sql('postgres', "alter system set full_page_writes = off; select pg_reload_conf();")
  out.written = {}
  for (const form of FORMS) { await breathe();
    switchOn(db, ...(form === 'none' ? [] : [form]))
    out.written[form] = cluster.json(db, `begin; do $do$ begin perform set_config('request.jwt.claim.sub', (select id::text from bench.savers where n = 1), true); perform set_config('bench.at', pg_current_wal_insert_lsn()::text, true);
      insert into public.show_costs (show_id, user_id, category, amount_minor, currency) select (select id from bench.free_shows where n = 1), auth.uid(), 'travel', g, 'USD' from generate_series(1, 1) g; end $do$;
      select json_build_object('rows', (select sum(n_tup_ins + n_tup_upd + n_tup_del) from pg_stat_xact_user_tables)); rollback;`)[0]
    const loop = `do $do$ declare v_at pg_lsn; begin perform set_config('request.jwt.claim.sub', (select id::text from bench.savers where n = 1), true); v_at := pg_current_wal_insert_lsn();
      for i in 1..500 loop insert into public.show_costs (show_id, user_id, category, amount_minor, currency) values ((select id from bench.free_shows where n = 1), auth.uid(), 'travel', i, 'USD'); end loop;
      perform set_config('bench.wal', ((pg_current_wal_insert_lsn() - v_at) / 500)::text, true); end $do$;`
    out.written[form].walBytes = Math.round(cluster.json(db, `begin; ${loop} select to_json(current_setting('bench.wal')::numeric); rollback;`)[0])
  }
  cluster.sql('postgres', "alter system reset full_page_writes; select pg_reload_conf();")
  say('  saves done')

  // 4. Much at once: 500 rows of one member in one statement and in 500, 500 shows through the application's import, deleting the largest account, joining the two next.
  const [big, keep, retire] = cluster.json(db, `select to_json(m.k) from bench.members m where private.account_is_active(m.id) and m.k > 1 order by m.weight desc limit 3`)
  const merch = (which) => `insert into public.merch_items (user_id, artist_name, name, category, quantity, currency, created_at) select md5('member${big}')::uuid, 'Synthetic Artist', 'Shirt ' || g, 'shirt', 1, 'USD', now() - g * interval '1 day' from generate_series(${which}) g;`
  const work = {
    '500 rows, one statement': [merch('1, 500')],
    '500 rows, 500 statements': [`for i in 1..500 loop ${merch('i, i')} end loop;`],
    '500 shows, the import': [importShows(9, 5)],
    'largest account deleted': [`perform private.erase_account(md5('member${big}')::uuid, true);`],
    'two accounts joined': [joinAccounts(keep, retire), lockAccount(retire)],
  }
  out.bulk = {}
  for (const [name, [body, before]] of Object.entries(work)) {
    const got = await rounds(QUICK ? 2 : 7, FORMS, (form) => { switchOn(db, ...(form === 'none' ? [] : [form])); return timed(db, body, before) })
    out.bulk[name] = Object.fromEntries(FORMS.map((form) => [form, { ...spread(got[form]), ...(form !== 'none' && { change: change(got.none, got[form]) }) }]))
  }
  say('  bulk done')

  // 5. Storage: what each way keeps, freshly written.
  rebuild(db)
  // Small rows of changes that nobody has added up yet: what the split form costs to read after 20,000 of them, and to add up.
  cluster.sql(db, "insert into bench.changes select 'answers', '-infinity', 0, case when g % 2 = 0 then 1 else -1 end from generate_series(1, 20000) g; analyze bench.changes;")
  out.unadded = { read: spread(cluster.load(db, [OPEN['kept totals, split']], { each: 10 }).times.slice(1)), addUp: timed(db, 'perform bench.fold();') }
  rebuild(db)
  cluster.sql(db, 'vacuum full bench.totals; vacuum full bench.changes; vacuum full bench.member_counts; vacuum full bench.snapshot; vacuum full bench.usage_daily;')
  out.storage = Object.fromEntries(cluster.json(db, "select json_build_array(relname, json_build_object('bytes', pg_total_relation_size(oid), 'rows', (xpath('/row/c/text()', query_to_xml('select count(*) as c from bench.' || relname, false, true, '')))[1]::text::int)) from pg_class where relnamespace = 'bench'::regnamespace and relname in ('totals', 'changes', 'member_counts', 'snapshot', 'usage_daily')"))
  const functions = cluster.json(db, "select json_build_array(form, n) from (select split_part(tgname, '_', 2) as form, count(*) as n from pg_trigger where tgname like 'bench\\_%' group by 1) t")
  out.triggers = Object.fromEntries(functions)

  // 6. Many at once. Three kinds of saves mixed; members who only have a first and a last record; one request that saves in two features, in either order.
  const seconds = QUICK ? 1 : 5
  out.together = {}
  for (const form of FORMS) { await breathe();
    rebuild(db)
    out.together[form] = {}
    for (const clients of QUICK ? [1, 16] : [1, 4, 16]) {
      switchOn(db, ...(form === 'none' ? [] : [form]))
      const got = crowd(db, Object.values(saves), { clients, seconds, tries: 10 })
      out.together[form][clients] = { savesPerSecond: got.tps * 2, ...spread(got.times.map((ms) => ms / 2)), deadlocks: got.deadlocks }
    }
    if (form !== 'none') out.together[form].wrongAfter = (await scenario(direct, {})).wrong[form]
  }
  const race = `\\set m random(1, 3)\n\\set a random(1, 2)\n${as("(select id::text from bench.few where n = 1 + :m % (select count(*) from bench.few))")}insert into public.artist_bucket_list (artist_id) select id from bench.free_artists where n = :a on conflict do nothing;\ncommit;\n${as("(select id::text from bench.few where n = 1 + :m % (select count(*) from bench.few))")}delete from public.artist_bucket_list where user_id = auth.uid() and artist_id = (select id from bench.free_artists where n = :a);\ncommit;\n`
  out.race = {}
  for (const form of FORMS.slice(1)) { await breathe(); rebuild(db); switchOn(db, form); const got = crowd(db, [race], { clients: 16, seconds, tries: 10 }); out.race[form] = { pairs: got.times.length, wrongAfter: (await scenario(direct, {})).wrong[form], deadlocks: got.deadlocks } }
  const cost = `insert into public.show_costs (show_id, user_id, category, amount_minor, currency) values (${free}, auth.uid(), 'travel', :x, 'USD');\n`
  const goal = "insert into public.artist_bucket_list (artist_id) select id from bench.free_artists where n = 1 + :x % 40 on conflict do nothing;\n"
  const both = (first, second) => `\\set m random(1, ${10 * scale})\n\\set s random(1, ${13 * scale})\n\\set x random(1, 1000000000)\n${as("(select id::text from bench.savers where n = 1 + :m % (select count(*) from bench.savers))")}${first}${second}rollback;\n`
  out.twoFeatures = {}
  for (const form of FORMS) { await breathe(); switchOn(db, ...(form === 'none' ? [] : [form])); const got = crowd(db, [both(cost, goal), both(goal, cost)], { clients: 16, seconds, tries: 10 }); out.twoFeatures[form] = { perSecond: got.tps, ...spread(got.times), deadlocks: got.deadlocks } }
  // The answer is kept: sixteen administrators at the same moment, once with nothing kept and once with an old answer.
  switchOn(db)
  out.crowd = {}
  for (const [name, before] of [['nothing kept yet', 'truncate bench.snapshot;'], ['an old answer kept', "update bench.snapshot set taken_at = now() - interval '2 days';"]]) {
    cluster.sql(db, `${before} select pg_stat_reset() is null;`)
    const got = cluster.load(db, [OPEN['cached, kept']], { clients: 16, each: 1 })
    cluster.sql(db, 'select pg_stat_force_next_flush() is null;')
    const [counted] = cluster.json(db, "select to_json(n_tup_ins + n_tup_upd) from pg_stat_user_tables where relname = 'snapshot'")
    out.crowd[name] = { counted, ...spread(got.times) }
  }
  // A finished action of list B: one more request, one small row for a day.
  const note = (who) => `\\set m random(1, 1000)\n${as(`(select id::text from bench.savers where n = 1 + :m % (select count(*) from bench.savers))`)}select bench.note_action('${who}');\ncommit;\n`
  out.actions = {}
  for (const clients of [1, 16]) {
    const [before] = cluster.json(db, "select to_json(coalesce(sum(n), 0)) from bench.usage_daily where k = 'search_used'")
    const got = cluster.load(db, [note(ACTIONS[4])], { clients, seconds })
    const [after] = cluster.json(db, "select to_json(coalesce(sum(n), 0)) from bench.usage_daily where k = 'search_used'")
    out.actions[clients] = { perSecond: got.tps, ...spread(got.times), sent: got.times.length, counted: after - before }
  }
  say('  many at once done')
  cluster.sql('postgres', `drop database ${db};`)
  return out
}

const facts = {
  at: new Date().toISOString(), commit: git('rev-parse', 'HEAD'), changed: git('status', '--porcelain', '--', 'scripts/perf/feature-usage', 'supabase/migrations'), migrations: { count: files.length, last: files.at(-1) }, quick: QUICK,
  postgres: cluster.sql('postgres', 'select version();').trim(), node: process.version, system: `${os.type()} ${os.release()}`, processor: os.cpus()[0]?.model, cores: os.cpus().length, memoryGb: Math.round(os.totalmem() / 2 ** 30),
  settings: Object.fromEntries(cluster.json('postgres', "select json_build_array(name, current_setting(name)) from pg_settings where name in ('shared_buffers', 'work_mem', 'jit', 'fsync', 'synchronous_commit', 'max_connections', 'random_page_cost')")),
}
mkdirSync(OUT, { recursive: true })
const results = { facts, scales: [] }
for (const scale of SCALES) { results.scales.push(await measure(scale)); writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1)) }
say(`written: ${path.join(OUT, 'results.json')}`)
const surprises = results.scales.flatMap(({ scale, correct, access: { got, names }, race, together }) => [
  ...correct.flatMap((each) => surprise(each, each.wrong)).map((line) => `${scale}x, ${line}`),
  ...Object.entries(got).filter(([, options]) => options).map(([who, options]) => `${scale}x: ${who} can read ${options}`), ...(names ? [`${scale}x: an answer names somebody`] : []),
  ...Object.entries(race).filter(([, { wrongAfter }]) => wrongAfter.length).map(([form, { wrongAfter }]) => `${scale}x, first and last records at once: ${form} is wrong in ${wrongAfter.join(', ')}`),
  ...Object.entries(together).filter(([, value]) => value.wrongAfter?.length).map(([form, { wrongAfter }]) => `${scale}x, many saves at once: ${form} is wrong in ${wrongAfter.join(', ')}`),
])
if (surprises.length) { console.error(`NOT AS EXPECTED:\n  ${surprises.join('\n  ')}`); process.exitCode = 1 } else say('every figure as expected')
