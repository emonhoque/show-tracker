// Safety of installing and upgrading by lineage (docs: supabase/README.md, "Applying migrations").
//
// Local PGlite databases with the Supabase role and auth stubs (tests/helpers/database/v2-target.mjs), under both sets of default
// privileges the platform has (local stack, hosted). Synthetic data only; the synthetic incremental migration lives in this file and is
// never a file of supabase/migrations.
//
//   1. an incomplete baseline installation exposes nothing: after file 1 and after file 2 no API role can call a function or touch a table;
//   2. each file is one transaction: a failure leaves nothing of the file behind and the file can be applied again;
//   3. files out of order, repeated, or run against a database that is not empty refuse and change nothing;
//   4. the read-only probe and the planner (scripts/check-migration-history.mjs) accept exactly the histories the procedure supports;
//   5. one incremental migration applies to both lineages (the 41-file chain and the baseline) and behaves the same on both.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadLineages, planApplication } from '../../scripts/lib/migration-lineage.mjs'
import { baselineDir, chainDir } from '../helpers/database/migration-source.mjs'
import { emptyPlatform } from '../helpers/database/v2-target.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const lineages = loadLineages()
const chain = lineages.lineages['chain-001']
const base = lineages.lineages['baseline-r1']
const PROBE = readFileSync(join(ROOT, 'supabase/diagnostics/migration-state.sql'), 'utf8')
const baselineSql = base.files.map((f) => readFileSync(join(baselineDir(), f), 'utf8'))
const API = ['anon', 'authenticated']

/** Applies a script as a migration tool does (one session). On failure the open transaction is rolled back, as ending a psql session would. */
async function attempt(db, sql) {
  try { await db.exec(sql); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e }
}
async function apply(db, sql, label) {
  const e = await attempt(db, sql)
  assert.equal(e, null, `${label}: ${e?.message}`)
}
/** A fingerprint of everything the application schema owns: relations (kind, row-level security, privileges), functions (privileges, body),
 * policies, triggers, schemas. Two equal fingerprints mean nothing was added, removed or re-granted. */
async function fingerprint(db) {
  const { rows } = await db.query(`select md5(string_agg(x, E'\\n' order by x)) as d, count(*)::int as n from (
    select 'rel|' || n.nspname || '.' || c.relname || '|' || c.relkind::text || '|' || c.relrowsecurity::text || '|' || coalesce(c.relacl::text, '') as x
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private')
    union all select 'fn|' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|' || coalesce(p.proacl::text, '') || '|' || md5(p.prosrc)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
    union all select 'pol|' || polrelid::regclass::text || '|' || polname from pg_policy
    union all select 'trg|' || tgrelid::regclass::text || '|' || tgname from pg_trigger where not tgisinternal
    union all select 'sch|' || nspname from pg_namespace where nspname not like 'pg\\_%' and nspname <> 'information_schema'
    union all select 'col|' || attrelid::regclass::text || '|' || attname from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private') and c.relkind = 'r' and attnum > 0 and not attisdropped
  ) s`)
  return rows[0]
}
/** What the API roles can reach in the application schemas. */
async function reach(db) {
  const q = async (sql) => (await db.query(sql)).rows
  const tables = await q(`select c.oid, n.nspname || '.' || c.relname as t, c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f')`)
  const out = { rlsOff: tables.filter((t) => !t.rls).map((t) => t.t), tables: {}, functions: {}, privateUsage: {} }
  for (const role of API) {
    const dml = []
    for (const t of tables) {
      const r = (await q(`select has_table_privilege('${role}', ${t.oid}, 'select,insert,update,delete') as p`))[0].p
      if (r && (!t.rls || t.policies > 0)) dml.push(t.t)
    }
    out.tables[role] = dml
    out.functions[role] = (await q(`select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('${role}', p.oid, 'execute')`)).map((r) => r.f)
    out.privateUsage[role] = (await q(`select has_schema_privilege('${role}', 'private', 'usage') as u`))[0].u
  }
  out.publicExecute = (await q(`select count(*)::int as n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proacl is null`))[0].n
  return out
}
const registered = async (db, versions) => {
  await db.exec('create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, name text)')
  for (const v of versions) await db.query('insert into supabase_migrations.schema_migrations (version) values ($1)', [v])
}
async function probe(db) {
  const [state, versions] = await db.exec(PROBE)
  return { state: state.rows[0].case, versions: versions.rows.map((r) => r.v) }
}

for (const profile of ['hosted', 'local']) {
  test(`${profile} defaults: an incomplete baseline installation exposes no table, no function and no private schema to an API role`, async () => {
    const db = await emptyPlatform(profile)
    const stages = []
    for (let i = 0; i < 3; i++) {
      await apply(db, baselineSql[i], `file ${i + 1}`)
      stages.push(await reach(db))
    }
    for (const [i, s] of stages.slice(0, 2).entries()) {
      assert.deepEqual(s.rlsOff, [], `after file ${i + 1}: row-level security is on for every table`)
      for (const role of API) {
        assert.deepEqual(s.tables[role], [], `after file ${i + 1}: ${role} reaches no table (no policy exists before the security file)`)
        assert.deepEqual(s.functions[role], [], `after file ${i + 1}: ${role} can execute no function of public`)
        assert.equal(s.privateUsage[role], false, `after file ${i + 1}: ${role} has no access to the private schema`)
      }
      assert.equal(s.publicExecute, 0, `after file ${i + 1}: no function of public keeps the built-in PUBLIC execute`)
    }
    // The finished installation is what the security file defines: members reach their tables, anon only the registration mode.
    const done = stages[2]
    assert.deepEqual(done.rlsOff, [])
    assert.deepEqual(done.functions.anon, ['public.get_registration_mode'])
    assert.deepEqual(done.tables.anon, [])
    assert.ok(done.tables.authenticated.length > 0 && done.functions.authenticated.length > 1)
  })
}

test('each file is one transaction: a failure leaves nothing behind, and the same file then applies', async () => {
  const db = await emptyPlatform('hosted')
  let before = await fingerprint(db)
  for (let i = 0; i < 3; i++) {
    const text = baselineSql[i]
    const cut = text.lastIndexOf('\ncommit;')
    assert.ok(cut > 0)
    // The failure comes after every statement of the file ran, the worst case for leftovers.
    const e = await attempt(db, `${text.slice(0, cut)}\nselect 1 / 0;\ncommit;\n`)
    assert.match(e?.message ?? '', /division by zero/, `file ${i + 1} fails at the injected statement`)
    assert.deepEqual(await fingerprint(db), before, `after the failed file ${i + 1} nothing of it remains`)
    await apply(db, text, `file ${i + 1} again`)
    assert.notDeepEqual(await fingerprint(db), before, `file ${i + 1} applied`)
    before = await fingerprint(db)
  }
})

test('files out of order, repeated or against a database that is not empty refuse and change nothing', async () => {
  const db = await emptyPlatform('hosted')
  const refuses = async (sql, why, re) => {
    const before = await fingerprint(db)
    const e = await attempt(db, sql)
    assert.ok(e, `${why}: refused`)
    if (re) assert.match(e.message, re, why)
    assert.deepEqual(await fingerprint(db), before, `${why}: nothing changed`)
  }
  await refuses(baselineSql[1], 'file 2 before file 1')
  await refuses(baselineSql[2], 'file 3 before file 1')
  await apply(db, baselineSql[0], 'file 1')
  await refuses(baselineSql[0], 'file 1 again', /already holds the Show Tracker schema/)
  await refuses(baselineSql[2], 'file 3 before file 2')
  await apply(db, baselineSql[1], 'file 2')
  await refuses(baselineSql[0], 'file 1 after file 2', /already holds the Show Tracker schema/)
  await refuses(baselineSql[1], 'file 2 again', /already installed/)
  await apply(db, baselineSql[2], 'file 3')
  for (const [i, why] of ['file 1', 'file 2', 'file 3'].entries()) await refuses(baselineSql[i], `${why} after a complete installation`)
})

test('the baseline refuses a database that already holds application objects, and ignores a platform function in public', async () => {
  const cases = {
    'a table in public': 'create table public.unrelated (id int)',
    'a V1-shaped database (public.shows)': 'create table public.shows (id uuid primary key)',
    'a view in public': 'create view public.v as select 1 as one',
    'a sequence in public': 'create sequence public.s',
    'the private schema': 'create schema private',
  }
  for (const [name, setup] of Object.entries(cases)) {
    const db = await emptyPlatform('hosted')
    await db.exec(setup)
    const before = await fingerprint(db)
    const e = await attempt(db, baselineSql[0])
    assert.match(e?.message ?? '', /already holds the Show Tracker schema/, name)
    assert.deepEqual(await fingerprint(db), before, `${name}: nothing was installed`)
    assert.equal((await probe(db)).state, 'state:populated', `${name}: the probe reports a populated database`)
  }
  // A hosted project ships platform functions in public (an automatic-RLS helper): they do not make a database "populated", and the baseline never touches their privileges.
  const db = await emptyPlatform('hosted')
  await db.exec(`create function public.rls_auto_enable() returns void language sql as 'select 1'`)
  assert.equal((await probe(db)).state, 'state:empty')
  const platformAcl = async () => (await db.query(`select proacl::text as a from pg_proc where proname = 'rls_auto_enable'`)).rows[0].a
  const acl = await platformAcl()
  for (const [i, sql] of baselineSql.entries()) await apply(db, sql, `file ${i + 1} beside a platform function`)
  assert.equal(await platformAcl(), acl, 'the platform function keeps its privileges')
})

test('probe and planner: a supported history is planned, every other history is refused with its reason', async () => {
  const inc = '20270101000000'
  const plan = (versions, state, incremental = []) => planApplication(versions, state, lineages, incremental)
  // An empty database installs the baseline, then the incremental migrations.
  const empty = await emptyPlatform('hosted')
  assert.deepEqual(await probe(empty), { state: 'state:empty', versions: [] })
  assert.deepEqual(plan([], 'empty', [inc]), { ok: true, action: 'install-baseline', lineage: 'baseline-r1', apply: [...base.versions, inc] })
  // After each baseline file the database is a partial installation: the planner refuses to continue it in place.
  const db = await emptyPlatform('hosted')
  const done = []
  for (let i = 0; i < 3; i++) {
    await apply(db, baselineSql[i], `file ${i + 1}`)
    done.push(base.versions[i])
    await registered(db, [base.versions[i]])
    const p = await probe(db)
    assert.equal(p.state, 'state:populated')
    assert.deepEqual(p.versions, done)
    const r = plan(p.versions, 'populated')
    if (i < 2) assert.match(r.reason ?? '', /partial installation of baseline-r1/, `after file ${i + 1}`)
    else assert.deepEqual(r, { ok: true, action: 'up-to-date', lineage: 'baseline-r1', apply: [] })
  }
  // Behind by one incremental migration: only that one is planned.
  assert.deepEqual(plan(base.versions, 'populated', [inc]), { ok: true, action: 'apply-incremental', lineage: 'baseline-r1', apply: [inc] })
  assert.deepEqual(plan(chain.versions, 'populated', [inc]), { ok: true, action: 'apply-incremental', lineage: 'chain-001', apply: [inc] })
  const refused = (r, re, why) => { assert.equal(r.ok, false, why); assert.match(r.reason, re, why) }
  refused(plan([], 'populated'), /never applied to a populated one/, 'a baseline against a populated database with no history')
  refused(plan(base.versions, 'empty'), /do not belong together/, 'a history without a schema')
  refused(plan([], undefined), /schema state of the database is unknown/, 'no schema state')
  refused(plan([...chain.versions, ...base.versions], 'populated'), /no known lineage/, 'two lineages mixed')
  refused(plan([...base.versions, ...chain.versions.slice(0, 3)], 'populated'), /no known lineage/, 'a baseline with part of the chain')
  refused(plan(chain.versions.slice(0, 30), 'populated'), /partial installation of chain-001/, 'a partial chain')
  refused(plan(chain.versions.filter((v) => v !== chain.versions[10]), 'populated'), /no known lineage/, 'one chain migration missing')
  refused(plan([...base.versions, '20261231000000'], 'populated'), /no known lineage/, 'a version this checkout does not have')
  refused(plan([...base.versions, '20270102000000'], 'populated', [inc, '20270102000000']), /no known lineage/, 'an incremental migration skipped (out of order)')
  refused(plan([...base.versions, 'x'], 'populated'), /14-digit/, 'not a version')
  // The CLI says the same and exits 1.
  const cli = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/check-migration-history.mjs'), ...args], { encoding: 'utf8' })
  const ok = cli('--state', 'empty')
  assert.equal(ok.status, 0)
  assert.deepEqual(JSON.parse(ok.stdout).apply, base.files)
  assert.equal(cli('--state', 'populated', base.versions[0]).status, 1)
  assert.equal(cli('--state', 'populated').status, 1, 'a populated database without history')
})

// A representative incremental migration, following the project's rules for a new object: a table with row-level security and a policy gated on
// membership, privileges revoked then granted, a SECURITY DEFINER function with a fixed search_path and an internal authorization check,
// a column and an index on an existing table. Synthetic; it exists only inside this test.
const SYNTHETIC_VERSION = '20270101000000'
const SYNTHETIC = `begin;
create table public.synthetic_notes (
  id bigint generated always as identity primary key,
  show_id uuid not null references public.shows (id) on delete cascade,
  author uuid not null references auth.users (id),
  body text not null check (char_length(body) between 1 and 200)
);
alter table public.synthetic_notes enable row level security;
revoke all on table public.synthetic_notes from public, anon, authenticated, service_role;
grant select on table public.synthetic_notes to authenticated;
create policy synthetic_notes_select on public.synthetic_notes for select to authenticated using (private.is_member());
alter table public.shows add column synthetic_flag boolean not null default false;
create index synthetic_notes_show_idx on public.synthetic_notes (show_id);
create function public.synthetic_note_count(p_show uuid) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'not a member'; end if;
  return (select count(*)::int from public.synthetic_notes where show_id = p_show);
end $$;
revoke all on function public.synthetic_note_count(uuid) from public, anon, authenticated, service_role;
grant execute on function public.synthetic_note_count(uuid) to authenticated;
commit;
`

test('one incremental migration applies to a database of either lineage, once, and behaves the same on both', async () => {
  const MEMBER = '00000000-0000-0000-0000-0000000000a1', OUTSIDER = '00000000-0000-0000-0000-0000000000a2', SHOW = '10000000-0000-0000-0000-000000000001'
  const built = {}
  // Chain-001: the 41 historical files in order, registered as the hosted database is. Baseline-r1: the three files.
  const chainDb = await emptyPlatform('hosted')
  for (const f of chain.files) await apply(chainDb, readFileSync(join(chainDir(), f), 'utf8'), f)
  await registered(chainDb, chain.versions)
  const baseDb = await emptyPlatform('hosted')
  for (const [i, sql] of baselineSql.entries()) await apply(baseDb, sql, base.files[i])
  await registered(baseDb, base.versions)
  built['chain-001'] = chainDb; built['baseline-r1'] = baseDb

  const result = {}
  for (const [lineage, db] of Object.entries(built)) {
    // 1. The planner, reading the real database through the probe, plans exactly the one incremental migration.
    const p = await probe(db)
    const planned = planApplication(p.versions, p.state.replace('state:', ''), lineages, [SYNTHETIC_VERSION])
    assert.deepEqual(planned, { ok: true, action: 'apply-incremental', lineage, apply: [SYNTHETIC_VERSION] })
    // 2. The baseline is never replayed against a database that has data and history: its first file refuses.
    const before = await fingerprint(db)
    assert.match((await attempt(db, baselineSql[0]))?.message ?? '', /already holds the Show Tracker schema/, `${lineage}: the baseline refuses an installed database`)
    assert.deepEqual(await fingerprint(db), before)
    // 3. The incremental migration applies, is registered, and the database is then up to date.
    await apply(db, SYNTHETIC, `${lineage}: the incremental migration`)
    await registered(db, [SYNTHETIC_VERSION])
    const after = await probe(db)
    assert.deepEqual(planApplication(after.versions, 'populated', lineages, [SYNTHETIC_VERSION]), { ok: true, action: 'up-to-date', lineage, apply: [] })
    // 4. It cannot be applied twice.
    assert.ok(await attempt(db, SYNTHETIC), `${lineage}: applying it again fails`)
    // 5. The new objects behave the same on both lineages: privileges, policy, function, and what a member and an outsider can do.
    // Accounts are written with the registration triggers bypassed (as tests/db/baseline.test.mjs does): this test is about the incremental migration, not registration.
    await db.exec(`set session_replication_role = replica;
      insert into auth.users (id, email, email_confirmed_at) values ('${MEMBER}', 'member@example.test', now()), ('${OUTSIDER}', 'outsider@example.test', now());
      insert into public.profiles (id, display_name) values ('${MEMBER}', 'Member');
      set session_replication_role = origin;
      insert into public.shows (id, title, date_time, venue, time_local) values ('${SHOW}', 'Synthetic', now(), 'Venue', '20:00');
      insert into public.synthetic_notes (show_id, author, body) values ('${SHOW}', '${MEMBER}', 'note')`)
    const as = async (role, sub, sql) => {
      await db.exec(`set role ${role}`)
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub])
      try { return { rows: (await db.query(sql)).rows } } catch (e) { await db.exec('rollback').catch(() => {}); return { error: e.message.replace(/\s+/g, ' ') } } finally { await db.exec('reset role') }
    }
    result[lineage] = {
      memberReads: await as('authenticated', MEMBER, 'select count(*)::int as n from public.synthetic_notes'),
      outsiderReads: await as('authenticated', OUTSIDER, 'select count(*)::int as n from public.synthetic_notes'),
      anonReads: await as('anon', '', 'select count(*)::int as n from public.synthetic_notes'),
      memberCalls: await as('authenticated', MEMBER, `select public.synthetic_note_count('${SHOW}') as n`),
      outsiderCalls: await as('authenticated', OUTSIDER, `select public.synthetic_note_count('${SHOW}') as n`),
      anonCalls: await as('anon', '', `select public.synthetic_note_count('${SHOW}') as n`),
      memberWrites: await as('authenticated', MEMBER, `insert into public.synthetic_notes (show_id, author, body) values ('${SHOW}', '${MEMBER}', 'x')`),
      acl: (await db.query(`select c.relacl::text as t, (select string_agg(p.proacl::text, ',') from pg_proc p where p.proname = 'synthetic_note_count') as f from pg_class c where c.relname = 'synthetic_notes'`)).rows[0],
    }
  }
  assert.deepEqual(result['baseline-r1'].memberReads, { rows: [{ n: 1 }] })
  assert.deepEqual(result['baseline-r1'].outsiderReads, { rows: [{ n: 0 }] }, 'a non-member sees nothing')
  assert.ok(result['baseline-r1'].anonReads.error, 'anon has no privilege on the new table')
  assert.deepEqual(result['baseline-r1'].memberCalls, { rows: [{ n: 1 }] })
  assert.match(result['baseline-r1'].outsiderCalls.error, /not a member/)
  assert.ok(result['baseline-r1'].anonCalls.error, 'anon cannot execute the new function')
  assert.ok(result['baseline-r1'].memberWrites.error, 'a member holds no write privilege on it')
  assert.deepEqual(result['chain-001'], result['baseline-r1'], 'the incremental migration behaves identically on both lineages')
})
