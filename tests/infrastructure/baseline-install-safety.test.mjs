// Safety of installing and upgrading by lineage (docs: supabase/README.md, "Applying migrations").
//
// Local PGlite databases with the Supabase role and auth stubs (tests/helpers/database/v2-target.mjs), under both sets of default
// privileges the platform has (local stack, hosted). Synthetic data only; the synthetic incremental migration lives in this file and is
// never a file of supabase/migrations.
//
//   1. an incomplete baseline installation exposes nothing: after file 1 and after file 2 no API role (and no PUBLIC grant) holds any privilege on
//      a table, sequence or function of the application or on the private schema, under three sets of default privileges;
//   2. each file is one transaction: a failure leaves nothing of the file behind and the file can be applied again;
//   3. files out of order, repeated, or run against a database that is not empty refuse and change nothing;
//   4. the read-only probe and the planner (scripts/check-migration-history.mjs) accept exactly the histories the procedure supports;
//   5. one incremental migration applies to every lineage (the 41-file chain and revision r1, each with the folded migrations, and the newest
//      revision) and behaves the same on all.
// The newest revision is what a new database installs. The first check also covers every superseded one: a restore builds it again.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { baselinesOf, loadLineages, newestBaseline, parseProbeOutput, planApplication } from '../../scripts/lib/migration-lineage.mjs'
import { ACTIVE_DIR, chainDir, revisionDir } from '../helpers/database/migration-source.mjs'
import { exposure } from '../helpers/database/exposure.mjs'
import { emptyPlatform } from '../helpers/database/v2-target.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const lineages = loadLineages()
const chain = lineages.lineages['chain-001']
const [newest, base] = newestBaseline(lineages)
const r1 = lineages.lineages['baseline-r1'], folded = r1.folded.versions
const PROBE = readFileSync(join(ROOT, 'supabase/diagnostics/migration-state.sql'), 'utf8')
const revisionSql = (id) => lineages.lineages[id].files.map((f) => readFileSync(join(revisionDir(id), f), 'utf8'))
const baselineSql = revisionSql(newest)
// The repository's own incremental migrations after the baseline (MIG-109 onward), as scripts/check-migration-history.mjs reads them.
const repoIncremental = readdirSync(ACTIVE_DIR).filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) > base.versions.at(-1)).sort()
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
    union all select 'sch|' || nspname || '|' || coalesce(nspacl::text, '') from pg_namespace where nspname not like 'pg\\_%' and nspname <> 'information_schema'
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
/** The probe's text exactly as psql -At prints it, and what the planner reads out of it. */
const probeText = async (db) => (await db.query(PROBE)).rows.map((r) => `${r.line}\n`).join('')
async function probe(db) {
  const r = parseProbeOutput(await probeText(db))
  assert.equal(r.ok, true, r.reason)
  return { state: r.state, versions: r.versions }
}

// What a visitor without an account may call, per revision (MIG-108 added the second).
const ANON_FUNCTIONS = { 'baseline-r1': ['public.get_registration_mode'], 'baseline-r2': ['public.get_registration_mode', 'public.invitation_preview'] }
// The views of a revision, by name: a view has no row-level security of its own (it reads tables that have it), so it is listed here, and nothing else may be.
const VIEWS = { 'baseline-r1': [], 'baseline-r2': ['public.show_attendance_public_summary'] }
for (const [id] of baselinesOf(lineages)) for (const profile of ['hosted', 'local', 'global']) {
  test(`${id}, ${profile} defaults: an incomplete baseline installation grants an API role no privilege at all, then the finished one grants what it must`, async () => {
    const db = await emptyPlatform(profile)
    const stages = []
    for (let i = 0; i < 3; i++) {
      await apply(db, revisionSql(id)[i], `file ${i + 1}`)
      stages.push({ reach: await reach(db), held: await exposure(db) })
    }
    // After file 1 and after file 2: not one privilege, of any kind, on any application object, for anon, authenticated, service_role or PUBLIC.
    // Row-level security is not part of the argument: it does not restrict TRUNCATE, REFERENCES, TRIGGER or MAINTAIN and service_role bypasses it.
    for (const [i, s] of stages.slice(0, 2).entries()) {
      assert.deepEqual(s.held, [], `after file ${i + 1}: no effective privilege (table, column, sequence, function, private schema) for an API role or PUBLIC`)
      assert.deepEqual(s.reach.rlsOff, i ? VIEWS[id] : [], `after file ${i + 1}: row-level security is on for every table (defence in depth, not the argument)`)
    }
    // The finished installation is what the security file defines, whatever the platform defaults were.
    const done = stages[2]
    assert.deepEqual(done.reach.rlsOff, VIEWS[id])
    for (const v of VIEWS[id]) for (const role of ['anon', 'authenticated', 'PUBLIC']) assert.ok(!done.held.some((l) => l.startsWith(`${role}|table|${v}|`) || l.startsWith(`${role}|column|${v}|`)), `${v} is out of reach for ${role}`)
    assert.deepEqual(done.reach.functions.anon.sort(), ANON_FUNCTIONS[id])
    assert.deepEqual(done.reach.tables.anon, [])
    assert.ok(done.reach.tables.authenticated.length > 0 && done.reach.functions.authenticated.length > 1)
    assert.ok(done.held.includes('authenticated|schema|private|usage') && done.held.includes('service_role|schema|private|usage'), 'file 3 grants the private schema')
    assert.ok(!done.held.some((l) => /^(anon|PUBLIC)\|schema\|private/.test(l)) && !done.held.some((l) => /\|schema\|private\|create$/.test(l)), 'nobody else, and nobody may create in it')
    assert.ok(!done.held.some((l) => /^(anon|authenticated|service_role|PUBLIC)\|table\|[^|]+\|(truncate|trigger|maintain)$/.test(l)), 'no API role holds TRUNCATE, TRIGGER or MAINTAIN on any table once finished')
    assert.ok(!done.held.some((l) => /^PUBLIC\|/.test(l)), 'PUBLIC holds nothing once finished')
  })
}

test('the finished installation does not depend on the platform default privileges (file 3 establishes them all)', async () => {
  const finals = {}
  for (const profile of ['hosted', 'local', 'global']) {
    const db = await emptyPlatform(profile)
    for (const [i, sql] of baselineSql.entries()) await apply(db, sql, `${profile}: file ${i + 1}`)
    finals[profile] = { fingerprint: await fingerprint(db), held: await exposure(db) }
  }
  assert.deepEqual(finals.local, finals.hosted, 'local defaults: the same privileges, grant for grant')
  assert.deepEqual(finals.global, finals.hosted, 'hostile defaults: the same privileges, grant for grant')
})

test('the exposure check detects each kind of leftover privilege (it is not vacuous)', async () => {
  const db = await emptyPlatform('hosted')
  await apply(db, baselineSql[0], 'file 1')
  assert.deepEqual(await exposure(db), [])
  const leaks = {
    'TRUNCATE on a table for anon': ['grant truncate on public.shows to anon', 'anon|table|public.shows|truncate'],
    'REFERENCES on a private table for service_role': ['grant usage on schema private to service_role; grant references on private.audit_events to service_role', 'service_role|table|private.audit_events|references'],
    'a column privilege for authenticated': ['grant select (title) on public.shows to authenticated', 'authenticated|column|public.shows|select'],
    'a sequence privilege for authenticated': ['grant usage on sequence private.audit_events_id_seq to authenticated', 'authenticated|sequence|private.audit_events_id_seq|usage'],
    'a PUBLIC table grant (inherited by every role)': ['grant select on public.shows to public', 'anon|table|public.shows|select'],
    'execute on a function through PUBLIC': ['grant execute on function private.is_reserved_username(text) to public', 'anon|function|private.is_reserved_username(text)|execute'],
    'usage on the private schema': ['grant usage on schema private to anon', 'anon|schema|private|usage'],
  }
  for (const [what, [sql, expected]] of Object.entries(leaks)) {
    await db.exec('begin')
    await db.exec(sql)
    const held = await exposure(db)
    await db.exec('rollback')
    assert.ok(held.includes(expected), `${what}: reported as ${expected} (got ${held.join(', ')})`)
  }
  assert.deepEqual(await exposure(db), [], 'the rollbacks left the database as it was')
})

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
    assert.equal((await probe(db)).state, 'populated', `${name}: the probe reports a populated database`)
  }
  // A hosted project ships platform functions in public (an automatic-RLS helper): they do not make a database "populated", and the baseline never touches their privileges.
  const db = await emptyPlatform('hosted')
  await db.exec(`create function public.rls_auto_enable() returns void language sql as 'select 1'`)
  assert.equal((await probe(db)).state, 'empty')
  const platformAcl = async () => (await db.query(`select proacl::text as a from pg_proc where proname = 'rls_auto_enable'`)).rows[0].a
  const acl = await platformAcl()
  for (const [i, sql] of baselineSql.entries()) await apply(db, sql, `file ${i + 1} beside a platform function`)
  assert.equal(await platformAcl(), acl, 'the platform function keeps its privileges')
})

test('probe and planner: a supported history is planned, every other history is refused with its reason', async () => {
  const inc = '20280101000000', inc2 = '20280102000000'
  const plan = (versions, state, incremental = []) => planApplication(versions, state, lineages, incremental)
  // An empty database installs the baseline, then the incremental migrations.
  const empty = await emptyPlatform('hosted')
  assert.deepEqual(await probe(empty), { state: 'empty', versions: [] })
  assert.deepEqual(plan([], 'empty', [inc]), { ok: true, action: 'install-baseline', lineage: newest, apply: [...base.versions, inc] })
  // After each baseline file the database is a partial installation: the planner refuses to continue it in place.
  const db = await emptyPlatform('hosted')
  const done = []
  for (let i = 0; i < 3; i++) {
    await apply(db, baselineSql[i], `file ${i + 1}`)
    done.push(base.versions[i])
    await registered(db, [base.versions[i]])
    const p = await probe(db)
    assert.equal(p.state, 'populated')
    assert.deepEqual(p.versions, done)
    const r = plan(p.versions, 'populated')
    if (i < 2) assert.match(r.reason ?? '', new RegExp(`partial installation of ${newest}`), `after file ${i + 1}`)
    else assert.deepEqual(r, { ok: true, action: 'up-to-date', lineage: newest, apply: [] })
  }
  // Behind by one incremental migration: only that one is planned.
  assert.deepEqual(plan(base.versions, 'populated', [inc]), { ok: true, action: 'apply-incremental', lineage: newest, apply: [inc] })
  // An older lineage first needs what the newest revision folded: revision r1 with none, 37 (40 versions), and all 55 (58 versions, production), and the chain.
  assert.deepEqual(plan(chain.versions, 'populated', [inc]), { ok: true, action: 'apply-incremental', lineage: 'chain-001', apply: [...folded, inc] })
  for (const n of [0, 37, 55]) assert.deepEqual(plan([...r1.versions, ...folded.slice(0, n)], 'populated', [inc]), { ok: true, action: 'apply-incremental', lineage: 'baseline-r1', apply: [...folded.slice(n), inc] })
  assert.deepEqual(plan([...r1.versions, ...folded], 'populated'), { ok: true, action: 'up-to-date', lineage: 'baseline-r1', apply: [] })
  const refused = (r, re, why) => { assert.equal(r.ok, false, why); assert.match(r.reason, re, why) }
  refused(plan([], 'populated'), /never applied to a populated one/, 'a baseline against a populated database with no history')
  refused(plan(base.versions, 'empty'), /do not belong together/, 'a history without a schema')
  refused(plan([], undefined), /schema state of the database is unknown/, 'no schema state')
  refused(plan([...chain.versions, ...base.versions], 'populated'), /no known lineage/, 'two lineages mixed')
  refused(plan([...base.versions, ...chain.versions.slice(0, 3)], 'populated'), /no known lineage/, 'a baseline with part of the chain')
  refused(plan(chain.versions.slice(0, 30), 'populated'), /partial installation of chain-001/, 'a partial chain')
  refused(plan(chain.versions.filter((v) => v !== chain.versions[10]), 'populated'), /no known lineage/, 'one chain migration missing')
  refused(plan([...r1.versions, ...folded, ...base.versions], 'populated'), /no known lineage/, 'the newest revision registered on a database that has revision r1 and all it folded')
  refused(plan([...r1.versions, ...base.versions], 'populated'), /no known lineage/, 'two revisions mixed')
  refused(plan([...r1.versions, ...folded.slice(1)], 'populated'), /no known lineage/, 'a folded migration skipped')
  refused(plan([...base.versions, ...folded], 'populated'), /no known lineage/, 'folded migrations on a database that already holds them')
  refused(plan([...base.versions, '20271231000000'], 'populated'), /no known lineage/, 'a version this checkout does not have')
  refused(plan([...base.versions, inc2], 'populated', [inc, inc2]), /no known lineage/, 'an incremental migration skipped (out of order)')
  refused(plan([...base.versions, 'x'], 'populated'), /14-digit/, 'not a version')
  // The CLI says the same and exits 1.
  const cli = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/check-migration-history.mjs'), ...args], { encoding: 'utf8' })
  const ok = cli('--state', 'empty')
  assert.equal(ok.status, 0)
  assert.deepEqual(JSON.parse(ok.stdout).apply, [...base.files, ...repoIncremental], 'the baseline, then every incremental migration of the repository')
  assert.equal(cli('--state', 'populated', base.versions[0]).status, 1)
  assert.equal(cli('--state', 'populated').status, 1, 'a populated database without history')
})

test('the probe fails closed: a failed connection or query, a cut-off, malformed or contradictory answer is refused, never read as an empty database', async () => {
  const cli = (input, ...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/check-migration-history.mjs'), ...args], { encoding: 'utf8', input })
  const refused = (input, re, why) => {
    const r = parseProbeOutput(input)
    assert.equal(r.ok, false, `${why}: refused`)
    assert.match(r.reason, re, why)
    const run = cli(input, '-')
    assert.equal(run.status, 1, `${why}: the command exits 1`)
    assert.equal(JSON.parse(run.stdout).ok, false, why)
    assert.ok(!/apply/.test(run.stdout.replace(/"reason".*/, '')), `${why}: nothing is planned`)
  }
  // What the real probe prints, on an empty database and on one that holds the whole baseline.
  const empty = await emptyPlatform('hosted')
  assert.equal(await probeText(empty), 'state:empty\nprobe:complete versions=0\n')
  const full = await emptyPlatform('hosted')
  for (const [i, sql] of baselineSql.entries()) await apply(full, sql, `file ${i + 1}`)
  await registered(full, base.versions)
  const good = await probeText(full)
  assert.equal(good, `state:populated\n${base.versions.map((v) => `version:${v}\n`).join('')}probe:complete versions=3\n`)
  assert.deepEqual(parseProbeOutput(good), { ok: true, state: 'populated', versions: base.versions })
  assert.deepEqual(parseProbeOutput(good.replace(/\n/g, '\r\n')), { ok: true, state: 'populated', versions: base.versions }, 'a Windows psql prints CRLF')
  assert.equal(cli(good, '-').status, 0)
  // A database that holds the baseline is up to date, or behind by exactly the repository's incremental migrations.
  const planned = JSON.parse(cli(good, '-').stdout)
  assert.equal(planned.action, repoIncremental.length ? 'apply-incremental' : 'up-to-date')
  assert.deepEqual(planned.apply, repoIncremental)
  assert.equal(JSON.parse(cli(await probeText(empty), '-').stdout).action, 'install-baseline')

  // Connection failure: psql prints nothing on standard output. SQL failure: the probe is one statement, so a failing query prints nothing either.
  refused('', /empty/, 'a connection failure (no output)')
  refused('\n', /empty/, 'only a line break')
  const broken = await emptyPlatform('hosted')
  await broken.exec('create schema supabase_migrations; create table supabase_migrations.schema_migrations (id int); insert into supabase_migrations.schema_migrations values (1)')
  await assert.rejects(() => broken.query(PROBE), /version/, 'the history query fails (here: no version column)')
  refused('', /empty/, 'the output of that failed probe')
  // A history that exists but cannot be read must not look like an empty history: only the empty output exists, and it is refused (above).
  refused('ERROR:  column "version" does not exist\n', /never prints/, 'an error message on standard output')
  refused('psql: error: connection to server failed\nstate:empty\nprobe:complete versions=0\n', /never prints/, 'an error line before an otherwise complete answer')

  // Truncated output: every proper prefix of a complete answer is refused (cut at a line boundary, inside a line, or just before the last line break).
  for (const text of [good, await probeText(empty)]) for (let n = 0; n < text.length; n++) assert.equal(parseProbeOutput(text.slice(0, n)).ok, false, `prefix of ${n} of ${text.length} characters`)
  const chainText = `state:populated\n${chain.versions.map((v) => `version:${v}\n`).join('')}probe:complete versions=${chain.versions.length}\n`
  assert.equal(parseProbeOutput(chainText).ok, true)
  for (let n = 0; n < chainText.length; n++) assert.equal(parseProbeOutput(chainText.slice(0, n)).ok, false, `chain prefix of ${n}`)
  refused(`state:populated\n${base.versions.map((v) => `version:${v}\n`).join('')}`, /no closing line/, 'versions without the closing line')
  refused(`state:populated\nversion:${base.versions[0]}\nversion:${base.versions[1]}\nprobe:complete versions=3\n`, /counts 3 versions but 2/, 'a version line lost')
  refused(`state:populated\nversion:${base.versions[0]}\nprobe:complete versions=1`, /line break/, 'the last line break lost')

  // Malformed or contradictory state information.
  refused('state:empty\nstate:populated\nprobe:complete versions=0\n', /conflicting states/, 'two different states')
  refused('state:empty\nstate:empty\nprobe:complete versions=0\n', /given twice/, 'the state repeated')
  refused('state:maybe\nprobe:complete versions=0\n', /unknown state/, 'an unknown state')
  refused('state:\nprobe:complete versions=0\n', /unknown state/, 'an empty state')
  refused('probe:complete versions=0\n', /no state/, 'no state line')
  refused('state:populated\nprobe:complete versions=0\nstate:populated\n', /follows the closing line|given twice|conflicting|given twice/, 'a state after the closing line')
  refused(`version:${base.versions[0]}\nstate:populated\nprobe:complete versions=1\n`, /before the state/, 'a version before the state')
  refused(`state:populated\nversion:${base.versions[0]}\nversion:${base.versions[0]}\nprobe:complete versions=2\n`, /listed twice/, 'a repeated version')
  refused('state:populated\nversion:2026121115\nprobe:complete versions=1\n', /14 digits/, 'a short version')
  refused('state:populated\nversion:20261211150000x\nprobe:complete versions=1\n', /14 digits/, 'a version with trailing text')
  refused(`state:populated\nprobe:complete versions=0\nversion:${base.versions[0]}\n`, /follows the closing line/, 'a version after the closing line')
  refused('state:empty\n\nprobe:complete versions=0\n', /blank line/, 'a blank line')
  refused('state:empty\nprobe:complete versions=0\nprobe:complete versions=0\n', /follows the closing line|given twice/, 'the closing line twice')
  refused('state:empty\nprobe:complete versions=-1\n', /never prints/, 'a negative count')
  refused(`${base.versions.join('\n')}\n`, /never prints/, 'the old format (bare versions) is not accepted')
  // A probe cannot be combined with other state information.
  for (const args of [['-', '--state', 'empty'], ['-', base.versions[0]], ['--state']]) assert.equal(cli(good, ...args).status, 1, args.join(' '))
  assert.equal(cli('', '--state', 'populated').status, 1, 'a populated database with no history is still refused')
})

// A representative incremental migration, following the project's rules for a new object: a table with row-level security and a policy gated on
// membership, privileges revoked then granted, a SECURITY DEFINER function with a fixed search_path and an internal authorization check,
// a column and an index on an existing table. Synthetic; it exists only inside this test.
const SYNTHETIC_VERSION = '20280101000000'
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

test('one incremental migration applies to a database of every lineage, once, and behaves the same on all', async () => {
  const MEMBER = '00000000-0000-0000-0000-0000000000a1', OUTSIDER = '00000000-0000-0000-0000-0000000000a2', SHOW = '10000000-0000-0000-0000-000000000001'
  const built = {}
  // Chain-001 and baseline-r1: their files and the 55 folded migrations, as production took them. The newest revision: its three files.
  const foldedSql = r1.folded.files.map((f) => readFileSync(join(revisionDir('baseline-r1'), f), 'utf8'))
  const upgrade = async (db) => { for (const [i, sql] of foldedSql.entries()) await apply(db, sql, r1.folded.files[i]); await registered(db, folded) }
  const chainDb = await emptyPlatform('hosted')
  for (const f of chain.files) await apply(chainDb, readFileSync(join(chainDir(), f), 'utf8'), f)
  await registered(chainDb, chain.versions)
  await upgrade(chainDb)
  const r1Db = await emptyPlatform('hosted')
  for (const [i, sql] of revisionSql('baseline-r1').entries()) await apply(r1Db, sql, r1.files[i])
  await registered(r1Db, r1.versions)
  await upgrade(r1Db)
  const baseDb = await emptyPlatform('hosted')
  for (const [i, sql] of baselineSql.entries()) await apply(baseDb, sql, base.files[i])
  await registered(baseDb, base.versions)
  built['chain-001'] = chainDb; built['baseline-r1'] = r1Db; built[newest] = baseDb

  const result = {}
  for (const [lineage, db] of Object.entries(built)) {
    // 1. The planner, reading the real database through the probe, plans exactly the one incremental migration.
    const p = await probe(db)
    const planned = planApplication(p.versions, p.state, lineages, [SYNTHETIC_VERSION])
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
  assert.deepEqual(result[newest].memberReads, { rows: [{ n: 1 }] })
  assert.deepEqual(result[newest].outsiderReads, { rows: [{ n: 0 }] }, 'a non-member sees nothing')
  assert.ok(result[newest].anonReads.error, 'anon has no privilege on the new table')
  assert.deepEqual(result[newest].memberCalls, { rows: [{ n: 1 }] })
  assert.match(result[newest].outsiderCalls.error, /not a member/)
  assert.ok(result[newest].anonCalls.error, 'anon cannot execute the new function')
  assert.ok(result[newest].memberWrites.error, 'a member holds no write privilege on it')
  for (const [lineage, r] of Object.entries(result)) assert.deepEqual(r, result[newest], `the incremental migration behaves identically on ${lineage}`)
})
