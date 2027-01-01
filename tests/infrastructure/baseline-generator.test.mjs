// The baseline generator (DR-150 stage 1; scripts/lib/baseline-generator.mjs, supabase/diagnostics/baseline-catalog.sql). The proof is the round
// trip: the database that holds the current revision plus its incrementals is read into a catalog, the three files of a next revision are
// generated from it, and those files install a database whose catalog is the same one. PGlite stands in for PostgreSQL here; the files that
// are committed at a checkpoint are generated from a PostgreSQL 17 target (supabase/README.md), and the same round trip is repeated there.
// Nothing is written to supabase/ or kept: the files exist in memory and in a temporary database only.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { GeneratorError, authoredChecksOf, authoredNotesOf, extensionsOf, initializationAfter, initializationOf, renderBaseline, revisionVersions } from '../../scripts/lib/baseline-generator.mjs'
import { baselinesOf, loadLineages, newestBaseline, verifyArchive } from '../../scripts/lib/migration-lineage.mjs'
import { ACTIVE_DIR } from '../helpers/database/migration-source.mjs'
import { buildV2Target, emptyPlatform } from '../helpers/database/v2-target.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const CATALOG_SQL = readFileSync(join(ROOT, 'supabase/diagnostics/baseline-catalog.sql'), 'utf8')
const lineages = loadLineages()
const [previousLineage, previous] = newestBaseline(lineages)
const schemaText = readFileSync(join(ACTIVE_DIR, previous.files[0]), 'utf8')
const active = readdirSync(ACTIVE_DIR).filter((f) => f.endsWith('.sql')).sort().map((name) => ({ name, text: readFileSync(join(ACTIVE_DIR, name), 'utf8') }))
const initialization = [...initializationOf(schemaText), ...initializationAfter(active.map((f) => f.text))]
const authoredNotes = authoredNotesOf(active)
const previousNumber = Number(previousLineage.replace('baseline-r', ''))
const OPTIONS = { revision: 'r9', version: '20270301100000', previousRevision: `r${previousNumber}`, previousLineage, initialization, extensions: extensionsOf(schemaText), authoredChecks: authoredChecksOf(active.map((f) => f.text)), authoredNotes }

// The catalog query empties search_path for its session (as psql would for one run); the test session gets its own back.
const catalogOf = async (db) => { const [, result] = await db.exec(CATALOG_SQL); await db.exec('reset search_path'); return result.rows[0].catalog }
const generate = (catalog, options = OPTIONS) => renderBaseline(catalog, options)

// Views, which the current schema may or may not hold: two that depend on each other, one over an application function, and a language sql
// function that reads a view, so their creation order, options and privileges are part of the round trip.
const VIEWS = `
  create view public.synthetic_shows with (security_invoker = true) as select id, title from public.shows where (select private.is_member());
  create view public.synthetic_shows_again with (security_invoker = false) as select id, title from public.synthetic_shows;
  comment on view public.synthetic_shows_again is 'synthetic';
  comment on column public.synthetic_shows_again.title is 'synthetic column';
  create function public.a_synthetic_reader() returns bigint language sql stable set search_path = '' as $$ select count(*) from public.synthetic_shows_again $$;
  revoke all on table public.synthetic_shows, public.synthetic_shows_again from public, anon, authenticated, service_role;
  grant select on table public.synthetic_shows to authenticated;
  grant select (title) on table public.synthetic_shows_again to service_role;
  revoke all on function public.a_synthetic_reader() from public, anon, authenticated, service_role;
  grant execute on function public.a_synthetic_reader() to service_role;`

// One round trip, shared by the tests below.
const source = await buildV2Target()
await source.exec(VIEWS)
const sourceCatalog = await catalogOf(source)
const generated = generate(sourceCatalog)
const installed = await emptyPlatform('hosted')
for (const f of generated.files) await installed.exec(f.text)
const installedCatalog = await catalogOf(installed)

/** What a database holds that a baseline can express, with the differences that are intentional or irrelevant removed. */
const INVENTORY = `
  select 'constraint' k, conrelid::regclass::text || '.' || conname || ':' || replace(pg_get_constraintdef(oid), ' NOT VALID', '') x from pg_constraint where contype not in ('n', 't') and connamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select 'index', schemaname || '.' || indexname || ':' || indexdef from pg_indexes where schemaname in ('public', 'private')
  union all select 'function', p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(p.proconfig::text, '') || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(obj_description(p.oid, 'pg_proc'), '')
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select 'function_acl', p.oid::regprocedure::text || ':' || coalesce((select string_agg(coalesce(a.grantee::regrole::text, 'public') || a.privilege_type, ',' order by a.grantee, a.privilege_type) from aclexplode(p.proacl) a), 'DEFAULT')
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select 'relation', relnamespace::regnamespace::text || '.' || relname || ':' || relkind::text || ':' || relrowsecurity::text || ':' || relforcerowsecurity::text || ':' || coalesce(reloptions::text, '') || ':' || coalesce(obj_description(oid, 'pg_class'), '')
    from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('r', 'v', 'm', 'S', 'p')
  union all select 'relation_acl', c.relnamespace::regnamespace::text || '.' || c.relname || ':' || coalesce((select string_agg(coalesce(a.grantee::regrole::text, 'public') || a.privilege_type, ',' order by a.grantee, a.privilege_type) from aclexplode(c.relacl) a where a.grantee <> c.relowner), '')
    from pg_class c where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'v', 'S')
  union all select 'view', schemaname || '.' || viewname || ':' || definition from pg_views where schemaname in ('public', 'private')
  union all select 'column', c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') || ':' || a.attidentity::text || ':' || coalesce(col_description(c.oid, a.attnum), '')
    from pg_attribute a join pg_class c on c.oid = a.attrelid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'v') and a.attnum > 0 and not a.attisdropped
  union all select 'column_acl', c.relname || '.' || a.attname || ':' || (select string_agg(coalesce(x.grantee::regrole::text, 'public') || x.privilege_type, ',' order by x.grantee, x.privilege_type) from aclexplode(a.attacl) x where x.grantee <> c.relowner)
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and a.attnum > 0 and not a.attisdropped and a.attacl is not null
  union all select 'policy', schemaname || '.' || tablename || '.' || policyname || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname in ('public', 'private')
  union all select 'trigger', tgrelid::regclass::text || '.' || tgname || ':' || pg_get_triggerdef(oid) || ':' || tgenabled::text from pg_trigger where not tgisinternal
  union all select 'type', n.nspname || '.' || t.typname || ':' || (select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid) from pg_type t join pg_namespace n on n.oid = t.typnamespace where t.typtype = 'e' and n.nspname in ('public', 'private')
  union all select 'sequence', sequencename || ':' || increment_by::text || ':' || start_value::text from pg_sequences where schemaname in ('public', 'private')
  union all select 'schema_acl', 'private:' || (select string_agg(coalesce(a.grantee::regrole::text, 'public') || a.privilege_type, ',' order by a.grantee, a.privilege_type) from aclexplode(n.nspacl) a where a.grantee <> n.nspowner) from pg_namespace n where n.nspname = 'private'
  union all select 'seed', 'registration_policy:' || mode || ':' || revision::text from private.registration_policy
  union all select 'seed', 'badge_input_epoch:' || singleton::text || ':' || epoch::text from private.badge_input_epoch
  union all select 'seed', 'feature_settings:' || (to_jsonb(f)::text) from private.feature_settings f
  union all select 'seed', 'apple_music_release_matching:' || id::text || ':' || enabled::text from private.apple_music_release_matching`
const inventory = async (db) => new Set((await db.query(INVENTORY)).rows.map((r) => `${r.k}|${r.x}`))

test('the generated revision installs a database with the same application schema, privileges, policies, functions and initialization rows', async () => {
  const a = await inventory(source), b = await inventory(installed)
  assert.deepEqual([...a].filter((x) => !b.has(x)), [], 'in the source only')
  assert.deepEqual([...b].filter((x) => !a.has(x)), [], 'in the generated installation only')
  assert.ok(a.size > 1000, `the inventory is not trivially small (${a.size})`)
})

test('the catalog of the generated installation is the catalog it was generated from (a fixed point), so a revision can be folded again', () => {
  const shape = (c) => JSON.parse(JSON.stringify(c, (key, value) => (key === 'validated' || key === 'unsupported' ? undefined : value)))
  assert.deepEqual(shape(installedCatalog), shape(sourceCatalog))
  const again = generate(installedCatalog)
  assert.deepEqual(again.files.map((f) => f.text), generated.files.map((f) => f.text), 'generating from the installation reproduces the files byte for byte')
})

test('every privilege list is stored in the order of the source, so two databases can also be compared by their stored text', async () => {
  const lists = async (db) => (await db.query(`
    select c.oid::regclass::text || ' ' || c.relacl::text x from pg_class c where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relacl is not null
    union all select a.attrelid::regclass::text || '.' || a.attname || ' ' || a.attacl::text from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and a.attnum > 0 and not a.attisdropped and a.attacl is not null
    union all select p.oid::regprocedure::text || ' ' || p.proacl::text from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proacl is not null
    order by 1`)).rows.map((r) => r.x)
  assert.deepEqual(await lists(installed), await lists(source))
})

test('three files, named by revision and version, each one transaction with LF endings, in the form revision r1 has', () => {
  assert.deepEqual(generated.files.map((f) => f.name), ['20270301100000_baseline_r9_schema.sql', '20270301100100_baseline_r9_logic.sql', '20270301100200_baseline_r9_security.sql'])
  for (const f of generated.files) {
    assert.ok(!f.text.includes('\r'), f.name)
    assert.match(f.text, /^begin;$/m, f.name)
    assert.match(f.text.trimEnd(), /\ncommit;$/, f.name)
    assert.ok(!/create or replace/i.test(f.text.replace(/^--.*$/gm, '')), `${f.name} creates, never replaces`)
  }
  assert.match(generated.files[0].text, /This database already holds the Show Tracker schema/, 'file 1 refuses a database that is not empty')
  assert.match(generated.files[1].text, /The baseline functions are already installed/, 'file 2 refuses a repeat')
  assert.deepEqual(generated.files[0].text.split('\n').filter((l) => /^insert into /i.test(l)), initialization, 'exactly the initialization rows of the previous revision and the migrations after it')
  assert.deepEqual(revisionVersions('20271231235900'), ['20271231235900', '20280101000000', '20280101000100'], 'one and two minutes later, across a year end')
})

test('every function body in the files is the database\'s own text, byte for byte', () => {
  const logic = generated.files[1].text + generated.files[0].text
  for (const f of sourceCatalog.functions) {
    const body = f.definition.slice(f.definition.indexOf('$function$'))
    assert.ok(logic.includes(body.trimEnd()), `${f.schema}.${f.name}`)
  }
})

test('the notes authors wrote above a definition stand above the same definition, and a second folding keeps every one', () => {
  const all = generated.files.map((f) => f.text).join('\n')
  for (const [name, rule] of [['lock_member_for_removal', /LOCKING ORDER\. Every transaction that can change what a removal would do/], ['claim_badge_notifications', /The epoch lock waits for award writers in flight/]]) {
    const above = all.slice(0, all.search(new RegExp(`create function (public|private)\\.${name}\\(`))).trimEnd().split('\n')
    const start = above.findLastIndex((l) => !l.startsWith('--'))
    assert.match(above.slice(start + 1).join('\n'), rule, `${name}: the locking rule is directly above it`)
  }
  assert.ok(authoredNotes.size > 200, `${authoredNotes.size} objects have a note`)
  assert.deepEqual(generated.notices, [], 'every note belongs to an object the schema still holds')
  const sorted = (notes) => [...notes].sort(([a], [b]) => (a < b ? -1 : 1))
  assert.deepEqual(sorted(authoredNotesOf(generated.files)), sorted(authoredNotes), 'the notes read from the generated files are the notes they were generated with')
})

test('authoredNotesOf: what counts as a note, whose it is, and which file it came from', () => {
  const notes = authoredNotesOf([
    { name: '20260101000000_baseline_r1_logic.sql', text: ['-- ' + '='.repeat(40), '-- A heading', '-- ' + '='.repeat(40), '-- Takes lock A,', '--   then lock B.', 'create function private.a() returns void language sql as $$', '  -- inside a body', '$$;',
      '-- A note that a blank line ends.', '', 'create function private.b() returns void language sql as $$ select 1 $$;', '-- Gone with its function.', 'create function private.c() returns void language sql as $$ select 1 $$;',
      '-- About the table.', 'create table public.t (', '  id bigint primary key,', '  -- Never shown.', '  secret text,', '  -- One rule.', '  constraint t_check check (id > 0)', ');'].join('\n') },
    { name: '20260202000000_change.sql', text: ['-- Lock B is no longer needed.', 'create or replace function private.a() returns void language sql as $$ select 1 $$;', 'drop function private.c();', '-- The new one.', 'drop function if exists private.d(text, integer);', 'create function private.d() returns void language sql as $$ select 1 $$;',
      '-- Name order matters.', 'create trigger z_last before insert or update of id', '  on public.t for each row execute function private.a();', '-- Own rows only.', 'create policy t_own on public.t for select using (true);', '-- The policies call it.', 'grant execute on function private.b() to authenticated;',
      '-- Reads the place.', 'grant select (id, secret) on table public.t to service_role;', '-- About two functions at once.', 'grant execute on function private.a(), private.b() to authenticated;'].join('\r\n') },
  ])
  assert.deepEqual(Object.fromEntries(notes), {
    'function private.a': ['-- Takes lock A,', '--   then lock B.', '-- 20260202000000: Lock B is no longer needed.'],
    'table public.t': ['-- About the table.', '-- secret: Never shown.', '-- t_check: One rule.', '-- 20260202000000: Reads the place.'],
    'function private.d': ['-- 20260202000000: The new one.'],
    'trigger z_last on public.t': ['-- 20260202000000: Name order matters.'],
    'policy t_own on public.t': ['-- 20260202000000: Own rows only.'],
    'function private.b': ['-- 20260202000000: The policies call it.'],
  })
  const { notices } = generate(sourceCatalog, { ...OPTIONS, authoredNotes: new Map([['function private.no_such_function', ['-- lost']]]) })
  assert.match(notices.join('\n'), /a note is about function private\.no_such_function, which the source does not hold/)
})

test('a second installation attempt is refused by each file and leaves the database as it was', async () => {
  for (const f of generated.files.slice(0, 2)) { await assert.rejects(installed.exec(f.text), /already holds|already installed/); await installed.exec('rollback') }
  assert.equal((await inventory(installed)).size, (await inventory(source)).size)
})

test('the files install one at a time on a database with the hosted default privileges, and stop where a file is refused', async () => {
  const partial = await emptyPlatform('global')
  await partial.exec(generated.files[0].text)
  const acl = (await partial.query(`select count(*)::int c from information_schema.role_table_grants where grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') and table_schema in ('public', 'private')`)).rows[0].c
  assert.equal(acl, 0, 'after file 1 no API role holds any privilege on any table')
  await partial.exec(generated.files[1].text); await partial.exec(generated.files[2].text)
  assert.deepEqual([...await inventory(partial)].filter((x) => x.startsWith('relation_acl|') || x.startsWith('function_acl|')).sort(), [...await inventory(source)].filter((x) => x.startsWith('relation_acl|') || x.startsWith('function_acl|')).sort(), 'the hostile defaults leave no extra privilege behind')
})

test('views are created after what they read, closed until the security file, and granted as they were', () => {
  const [, logic, security] = generated.files.map((f) => f.text)
  const at = (needle) => { const i = logic.indexOf(needle); assert.ok(i >= 0, needle); return i }
  assert.ok(at('create view public.synthetic_shows with (security_invoker = true)') < at('create view public.synthetic_shows_again with (security_invoker = false)'))
  assert.ok(at('create view public.synthetic_shows_again') < at('create function public.a_synthetic_reader()'))
  // One statement closes every view; the schema may hold other views too (the attendance summary view is one), so the list is matched, not the whole statement.
  assert.match(logic, /revoke all on table (?:public\.\w+,\n {2})*public\.synthetic_shows,\n {2}public\.synthetic_shows_again\n {2}from public, anon, authenticated, service_role;/)
  assert.match(logic, /create view public\.show_attendance_public_summary with \(security_invoker = false\) as/, 'the owner-rights attendance view of the chain is written as it is')
  assert.match(security, /grant select \(title\)\n {2}on table public\.synthetic_shows_again to service_role;/)
})

const edit = (change) => { const c = structuredClone(sourceCatalog); change(c); return c }

test('the security file states its rules truthfully: an accepted file never changes, and a rule the catalog does not bear out is left out', () => {
  const security = (catalog) => generate(catalog).files[2].text.split('begin;')[0]
  const [anon, members] = [/^-- - anon holds nothing except what is listed under Function privileges\.$/m, /^-- - Every permissive policy requires private\.is_member\(\) or private\.is_admin\(\)/m]
  const now = security(sourceCatalog)
  assert.match(now, /An accepted file never changes\. A new object comes in a migration of its own/)
  assert.doesNotMatch(now, /its policies here/)
  assert.match(now, anon)
  assert.match(now, members)
  const open = security(edit((c) => {
    c.relations.find((r) => r.name === 'artists').acl.push({ grantee: 'anon', privilege: 'SELECT', grantor: 'postgres', grantable: false })
    c.policies.find((p) => p.permissive && p.table === 'public.artists').using = 'true'
    c.policies.find((p) => p.permissive && p.using === 'true').check = null
  }))
  assert.doesNotMatch(open, anon)
  assert.doesNotMatch(open, members)
})

test('what the generator cannot write is refused with every reason, never left out', () => {
  const refusal = (catalog, options = OPTIONS) => { try { generate(catalog, options) } catch (e) { assert.ok(e instanceof GeneratorError); return e.reasons.join('\n') } return '' }
  assert.match(refusal(edit((c) => { c.unsupported.push('type public.d') })), /unsupported object: type public\.d/)
  assert.match(refusal(edit((c) => { c.relations[0].kind = 'm' })), /relation of kind m/)
  assert.match(refusal(edit((c) => { c.functions[0].acl = null })), /default privileges/)
  assert.match(refusal(edit((c) => { c.functions[0].acl.push({ grantee: 'anon', privilege: 'EXECUTE', grantor: 'postgres', grantable: true }) })), /grant option/)
  assert.match(refusal(edit((c) => { c.relations.find((r) => r.kind === 'r').columns[0].generated = 'v' })), /generated column that is not stored/)
  assert.match(refusal(edit((c) => { c.relations.find((r) => r.name === 'registration_policy').rows = 2 })), /registration_policy holds 2 rows/)
  assert.match(refusal(edit((c) => { c.relations.push({ ...c.relations.find((r) => r.kind === 'S'), name: 'stray_seq' }) })), /sequence that no identity column owns/)
  assert.match(refusal(sourceCatalog, { ...OPTIONS, initialization: [...initialization, 'insert into public.profiles (id) values (1);'] }), /initialization statement writes public\.profiles|profiles holds 0 rows/)
  assert.match(refusal(sourceCatalog, { ...OPTIONS, revision: 'two' }), /not r<number>/)
  assert.match(refusal(sourceCatalog, { ...OPTIONS, version: '2027' }), /not 14 digits/)
})

test('the repository declares exactly the revision this test generates its successor from', () => {
  assert.equal(baselinesOf(lineages).at(-1)[0], previousLineage)
  assert.equal(initializationOf(schemaText).length, 3)
  assert.equal(initialization[3], 'insert into private.journal_settings default values;')
  // The account functions that wait for the owner (V2.3.7): all of them off.
  assert.deepEqual(initialization.slice(-6, -3), ['deletion', 'linking', 'picture_cleanup'].map((name) => `insert into private.account_functions (name) values ('${name}') on conflict (name) do nothing;`))
  assert.equal(initialization.at(-1), 'insert into private.spotify_refresh_settings default values;')
  assert.equal(initialization.at(-2), 'insert into private.usage_limits default values;')
  assert.equal(initialization.at(-3), 'insert into private.account_record_check (id) values (true) on conflict (id) do nothing;')
  const written = initialization.slice(4, -6).map((line) => /^insert into (private\.\w+) \([^)]*\) values \('(\w+)', '(\w+)/.exec(line).slice(1, 4).join(' '))
  const feature = (x) => `private.feature_settings ${x}`
  assert.deepEqual(written, ['explore Explore', 'venue_guides Venue', 'journal Journal', 'studio Studio', 'ticket_stubs Ticket', 'dream_festivals Dream'].concat(
    ['spending Spending', 'merch Merch', 'goals Goals', 'bucket_list Bucket', 'top_picks Top', 'help_me_choose Help', 'set_of_the_night Set', 'recap Recap', 'passport Passport', 'badges Badges', 'profile_card Profile',
      'concert_day Concert', 'festival_mode Festival', 'weather Weather', 'calendar_feed Calendar', 'corrections Corrections']).map(feature), 'the rows of a table that is dropped again are not among them')
})

// The command, run on a catalog file and on the repository's own migrations; it writes only into the new directory it is given.
const hasFiles = (path) => { try { return readdirSync(path).length > 0 } catch { return false } }
const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/generate-baseline.mjs'), ...args], { encoding: 'utf8' })

test('generate: writes the files of the next revision into a new directory, and refuses a used directory, a hosted target and no source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'st-generate-'))
  try {
    const catalog = join(dir, 'catalog.json')
    writeFileSync(catalog, JSON.stringify(sourceCatalog))
    const out = join(dir, 'revision')
    const done = run('generate', '--from', ACTIVE_DIR, '--version', '20270301100000', '--catalog', catalog, '--out', out)
    assert.equal(done.status, 0, done.stderr)
    const expected = generate(sourceCatalog, { ...OPTIONS, revision: `r${previousNumber + 1}` })
    assert.deepEqual(readdirSync(out), expected.files.map((f) => f.name))
    for (const f of expected.files) assert.equal(readFileSync(join(out, f.name), 'utf8'), f.text)
    assert.deepEqual(JSON.parse(done.stdout).files.map((f) => f.name), expected.files.map((f) => f.name))
    assert.equal(run('generate', '--from', ACTIVE_DIR, '--version', '20270301100000', '--catalog', catalog, '--out', out).status, 1, 'a directory that already holds files is refused')
    assert.equal(run('generate', '--from', ACTIVE_DIR, '--version', '20270301100000', '--target', 'docker:supabase_db_production', '--out', join(dir, 'x')).status, 2, 'a container that is not a local scratch one is refused')
    assert.equal(run('generate', '--from', ACTIVE_DIR, '--version', '20270301100000', '--target', 'postgresql://example.invalid/postgres', '--out', join(dir, 'y')).status, 2, 'a connection string is refused')
    assert.equal(run('generate', '--from', ACTIVE_DIR, '--version', '20270301100000', '--out', join(dir, 'z')).status, 2, 'neither a catalog nor a target')
    const stale = join(dir, 'stale.json')
    writeFileSync(stale, JSON.stringify({ ...sourceCatalog, unsupported: ['type public.d'] }))
    const refused = run('generate', '--from', ACTIVE_DIR, '--version', '20270301100000', '--catalog', stale, '--out', join(dir, 'w'))
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /unsupported object: type public\.d/)
    assert.equal(hasFiles(join(dir, 'w')), false, 'a refused generation leaves no output behind')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('archive: the superseded revision and every incremental after it are copied unchanged with records that verify', () => {
  const dir = mkdtempSync(join(tmpdir(), 'st-archive-'))
  try {
    // The newest revision with what follows it in supabase/migrations, and revision r1 with the 55 migrations that were really folded.
    const r1 = lineages.lineages['baseline-r1'], r1Dir = join(ROOT, r1.archive)
    for (const [lineage, declared, from] of [[previousLineage, previous, ACTIVE_DIR], ['baseline-r1', r1, r1Dir]]) {
      const out = join(dir, lineage)
      const done = run('archive', '--lineage', lineage, '--from', from, '--out', out)
      assert.equal(done.status, 0, done.stderr)
      const { folded } = JSON.parse(done.stdout)
      const incrementals = readdirSync(from).filter((f) => f.endsWith('.sql') && f.slice(0, 14) > declared.versions.at(-1))
      assert.deepEqual(folded.files, incrementals)
      assert.deepEqual(folded.versions, incrementals.map((f) => f.slice(0, 14)))
      assert.deepEqual(verifyArchive(out, lineage, [...declared.files, ...folded.files]), [])
      for (const f of [...declared.files, ...folded.files]) assert.equal(readFileSync(join(out, f), 'utf8'), readFileSync(join(from, f), 'utf8'), `${f} is copied unchanged`)
      assert.equal(run('archive', '--lineage', lineage, '--from', from, '--out', out).status, 1, 'an archive directory is never overwritten')
    }
    const lf = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
    assert.match(lf(join(dir, 'baseline-r1/TRACEABILITY.md')), /folded incremental/)
    for (const f of ['MANIFEST.json', 'SHA256SUMS', 'TRACEABILITY.md']) assert.equal(lf(join(dir, 'baseline-r1', f)), lf(join(r1Dir, f)), `${f}: the committed archive of revision r1 is what the command makes`)
    assert.equal(run('archive', '--lineage', 'chain-001', '--from', ACTIVE_DIR, '--out', join(dir, 'c')).status, 2, 'only a baseline lineage is archived this way')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
