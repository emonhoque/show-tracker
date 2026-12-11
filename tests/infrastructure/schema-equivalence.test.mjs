// Catalog equivalence (Bundle 4, WP-09): the comparison library, its policies and the inventory query, on synthetic data.
//
// The inventory query (supabase/diagnostics/catalog-equivalence.sql) runs against a PGlite build of the repository migrations. The
// point of these tests is what the importer's own schema fingerprint cannot do: it covers table, column and type names only, so a
// changed policy, grant, function, trigger, default or index leaves it unchanged, and only the catalog inventory notices.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fieldValue } from '../../scripts/lib/schema-equivalence/platform.mjs'
import { parseTsv, parseJson, parseSnapshot, fromRows, summarize, snapshotDigest, applicationDigest, applicationScope, SECTIONS, SnapshotError } from '../../scripts/lib/schema-equivalence/snapshot.mjs'
import { compareSnapshots, diffSnapshots, formatReport } from '../../scripts/lib/schema-equivalence/compare.mjs'
import { POLICIES, PLATFORM_RULES } from '../../scripts/lib/schema-equivalence/policies.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { pgliteExecutor } from '../../scripts/lib/v1-import/executors.mjs'
import { preflightTarget } from '../../scripts/lib/v1-import/target.mjs'

const QUERY = readFileSync(fileURLToPath(new URL('../../supabase/diagnostics/catalog-equivalence.sql', import.meta.url)), 'utf8')
const row = (sec, key, payload = 'x') => ({ sec, key, payload })
const snap = (...rows) => fromRows(rows)

test('parsing: tab-separated psql output, the Supabase JSON envelope and a plain array give the same snapshot', () => {
  const rows = [row('relation', 'public.a', 'kind=r'), row('column', 'public.a.id', 'pos=1|type=uuid')]
  const tsv = rows.map((r) => `${r.sec}\t${r.key}\t${r.payload}`).join('\n') + '\n'
  assert.equal(snapshotDigest(parseTsv(tsv)), snapshotDigest(fromRows(rows)))
  assert.equal(snapshotDigest(parseJson(JSON.stringify({ boundary: 'b', rows, warning: 'untrusted' }))), snapshotDigest(fromRows(rows)))
  assert.equal(snapshotDigest(parseJson(JSON.stringify(rows))), snapshotDigest(fromRows(rows)))
  assert.equal(snapshotDigest(parseSnapshot(tsv)), snapshotDigest(parseSnapshot(JSON.stringify(rows))))
})

test('parsing refuses what it cannot be sure of: unknown sections, duplicate objects, short lines, bad JSON', () => {
  assert.throws(() => fromRows([row('nonsense', 'a')]), SnapshotError)
  assert.throws(() => fromRows([row('relation', 'a'), row('relation', 'a')]), /duplicate/)
  assert.throws(() => parseTsv('relation\tonly-two-fields\n'), /line 1/)
  assert.throws(() => parseJson('{not json'), SnapshotError)
  assert.throws(() => parseJson('{"rows": 3}'), /no rows/)
  assert.throws(() => fromRows([{ sec: 'relation', key: 1, payload: 'x' }]), SnapshotError)
  // A payload may contain tabs and the separator character used inside rows.
  assert.equal(parseTsv('function\tpublic.f()\ta\tb|c\n').rows.get('function\u0001public.f()'), 'a\tb|c')
})

test('summaries and digests are independent of row order and change with any object', () => {
  const a = [row('relation', 'public.a'), row('relation', 'public.b'), row('column', 'public.a.id')]
  assert.deepEqual(summarize(snap(...a)), summarize(snap(...[...a].reverse())))
  assert.equal(snapshotDigest(snap(...a)), snapshotDigest(snap(...[...a].reverse())))
  assert.notEqual(snapshotDigest(snap(...a)), snapshotDigest(snap(...a, row('relation', 'public.c'))))
  assert.notEqual(snapshotDigest(snap(...a)), snapshotDigest(snap(row('relation', 'public.a', 'changed'), ...a.slice(1))))
  assert.equal(Object.keys(summarize(snap())).length, SECTIONS.length)
})

test('compare: equal, changed, only-left and only-right are told apart, and unexplained differences fail', () => {
  const left = snap(row('relation', 'public.a'), row('column', 'public.a.id', 'pos=1'), row('index', 'public.a.i1'))
  const right = snap(row('relation', 'public.a'), row('column', 'public.a.id', 'pos=2'), row('index', 'public.a.i2'))
  assert.equal(compareSnapshots(left, left).equivalent, true)
  const r = compareSnapshots(left, right)
  assert.equal(r.equivalent, false)
  assert.deepEqual(r.unexplained.map((d) => `${d.kind} ${d.sec} ${d.key}`).sort(), ['changed column public.a.id', 'only-left index public.a.i1', 'only-right index public.a.i2'])
})

test('rules explain a difference only inside their exact scope, and a stale rule is reported', () => {
  const left = snap(row('relation', 'public.a'))
  const right = snap(row('relation', 'public.a'), row('relation', 'private.calendar_subscriptions'), row('relation', 'public.surprise'))
  const rules = [
    { id: 'calendar', sec: 'relation', key: /^private\.calendar_subscriptions$/, kind: 'only-right', reason: 'archived', ref: 'DEC-225' },
    { id: 'never-matches', sec: 'relation', key: 'public.nothing', reason: 'stale', ref: 'x' },
    { id: 'optional-stale', sec: 'relation', key: 'public.nothing2', reason: 'generic', ref: 'x', optional: true },
  ]
  const r = compareSnapshots(left, right, { rules })
  assert.equal(r.equivalent, false)
  assert.deepEqual(r.unexplained.map((d) => d.key), ['public.surprise'])
  assert.deepEqual(r.explained.map((d) => d.rule), ['calendar'])
  assert.deepEqual(r.unusedRules, ['never-matches'])
  // The same object on the wrong side, or in another section, is not covered.
  assert.equal(compareSnapshots(snap(row('relation', 'private.calendar_subscriptions')), snap(), { rules }).equivalent, false)
  assert.equal(compareSnapshots(snap(), snap(row('column', 'private.calendar_subscriptions')), { rules }).equivalent, false)
})

// A function row as the inventory writes it: header fields, then the body hash and line-ending counts, then the free-text comment.
const fnPayload = ({ owner = 'postgres', secdef = 'true', config = 'search_path=""', acl = 'postgres=X/postgres', md5 = 'a', lf = 10, crlf = 0, cmt = '' } = {}) =>
  `kind=f|owner=${owner}|lang=plpgsql|secdef=${secdef}|volatile=v|strict=false|leakproof=false|parallel=u|cost=100|rows=0|returns=trigger|config=${config}|acl=${acl}|def_md5=${md5}|lf=${lf}|crlf=${crlf}|cmt=${cmt}`
const GUARD = 'private.guard_registration_insert()'
const HOSTED_RULES = POLICIES['fresh-chain-vs-hosted-development']
const LEFT_MD5 = 'd273f5e483bdbe3d7cac079ce8999cfa', RIGHT_MD5 = 'c0a4ec89700c840dab51e2509c49f168'
const compareFn = (left, right, key = GUARD) => compareSnapshots(snap(row('function', key, left)), snap(row('function', key, right)), { rules: HOSTED_RULES })

test('an approved body difference excuses exactly the two pinned hashes and nothing else about the function', () => {
  assert.equal(compareFn(fnPayload({ md5: LEFT_MD5 }), fnPayload({ md5: RIGHT_MD5, lf: 12, crlf: 12 })).equivalent, true, 'the pinned pair, hosted CRLF, different line count')
  // The hash of either side moved: a third body is never excused.
  assert.equal(compareFn(fnPayload({ md5: LEFT_MD5 }), fnPayload({ md5: 'f'.repeat(32) })).equivalent, false, 'the hosted body is something else')
  assert.equal(compareFn(fnPayload({ md5: 'f'.repeat(32) }), fnPayload({ md5: RIGHT_MD5 })).equivalent, false, 'the candidate body is something else')
  // The same pinned pair never hides a simultaneous privilege or security change.
  const pair = { md5: LEFT_MD5 }, hosted = { md5: RIGHT_MD5 }
  for (const [name, change] of [
    ['an extra grant', { acl: 'postgres=X/postgres,anon=X/postgres' }], ['PUBLIC execute', { acl: 'NULL' }], ['security definer removed', { secdef: 'false' }],
    ['search_path widened', { config: 'search_path=public' }], ['another owner', { owner: 'supabase_admin' }], ['a comment on the function', { cmt: 'note' }],
  ]) assert.equal(compareFn(fnPayload(pair), fnPayload({ ...hosted, ...change })).equivalent, false, name)
  assert.equal(compareFn(fnPayload({ ...pair, acl: 'postgres=X/postgres,anon=X/postgres' }), fnPayload(hosted)).equivalent, false, 'the change on the candidate side')
  // Another function with the same hashes is not named by the rule.
  assert.equal(compareFn(fnPayload(pair), fnPayload(hosted), 'public.other()').equivalent, false)
})

test('hosted line endings: a complete conversion is accepted and a partial one is not', () => {
  const lf = fnPayload({ md5: 'b', lf: 20, crlf: 0 })
  assert.equal(compareFn(lf, fnPayload({ md5: 'b', lf: 20, crlf: 20 }), 'public.f()').equivalent, true, 'whole-file CRLF')
  assert.equal(compareFn(fnPayload({ md5: 'b', lf: 20, crlf: 20 }), lf, 'public.f()').equivalent, true, 'either direction')
  assert.equal(compareFn(lf, fnPayload({ md5: 'b', lf: 20, crlf: 7 }), 'public.f()').equivalent, false, 'CRLF on some lines only')
  assert.equal(compareFn(lf, fnPayload({ md5: 'c', lf: 20, crlf: 20 }), 'public.f()').equivalent, false, 'CRLF together with a changed body')
  assert.equal(compareFn(lf, fnPayload({ md5: 'b', lf: 20, crlf: 20, acl: 'NULL' }), 'public.f()').equivalent, false, 'CRLF together with a privilege change')
  assert.equal(compareFn(lf, fnPayload({ md5: 'b', lf: 21, crlf: 21 }), 'public.f()').equivalent, false, 'a different number of lines')
  // The application digest ignores a complete conversion and nothing less.
  const d = (p) => applicationDigest(snap(row('function', 'public.f()', p)))
  assert.equal(d(lf), d(fnPayload({ md5: 'b', lf: 20, crlf: 20 })))
  assert.notEqual(d(lf), d(fnPayload({ md5: 'b', lf: 20, crlf: 7 })))
  assert.notEqual(d(lf), d(fnPayload({ md5: 'c', lf: 20, crlf: 20 })))
})

test('reports name objects and rules and never carry a payload (function source can be sensitive)', () => {
  const secret = 'SECRET-BODY-TEXT'
  const r = compareSnapshots(snap(row('function', 'public.f()', secret)), snap(row('function', 'public.f()', 'other')))
  const text = formatReport(r, { leftName: 'a', rightName: 'b' })
  assert.match(text, /NOT EQUIVALENT/)
  assert.match(text, /UNEXPLAINED changed function public\.f\(\)/)
  assert.ok(!text.includes(secret) && !text.includes('other'))
})

const PUBLIC_ACL = 'owner=pg_database_owner|acl==U/pg_database_owner,anon=U/pg_database_owner,authenticated=U/pg_database_owner,pg_database_owner=UC/pg_database_owner,postgres=U/pg_database_owner,service_role=U/pg_database_owner'
const EVT = (fn, owner = 'supabase_admin') => `event=ddl_command_end|enabled=O|fn=${fn}|tags=|owner=${owner}`

test('application scope drops platform state, so two hosts built from one chain share a digest', () => {
  const app = [row('relation', 'public.a'), row('function', 'public.f()', fnPayload()), row('extension', 'pgcrypto', 'v1'), row('schema', 'private', 'owner=postgres')]
  const hostA = snap(...app, row('defacl', 'postgres ns=public kind=r', 'acl=A'), row('eventtrigger', 'pgrst_ddl_watch', EVT('pgrst_ddl_watch')), row('extension', 'pg_stat_statements'),
    row('schema', 'public', `${PUBLIC_ACL}|cmt=standard public schema`), row('dbsetting', '* role=anon', 'x'), row('publication', 'supabase_realtime', 'all=false'),
    row('function', 'public.rls_auto_enable()', fnPayload({ acl: 'postgres=X/postgres' })))
  const hostB = snap(...app, row('defacl', 'postgres ns=public kind=r', 'acl=B'), row('extension', 'supabase_vault'), row('schema', 'public', `${PUBLIC_ACL},supabase_auth_admin=U/pg_database_owner|cmt=standard public schema`))
  assert.equal(applicationDigest(hostA), applicationDigest(hostB))
  assert.notEqual(snapshotDigest(hostA), snapshotDigest(hostB))
  assert.equal(applicationScope(hostA).rows.size, app.length + 1, 'the application rows and the public schema row')
  // An application difference still changes the digest.
  assert.notEqual(applicationDigest(hostA), applicationDigest(snap(...app.slice(1), row('relation', 'public.b'))))
})

test('platform exclusions never hide an application-relevant difference', () => {
  const base = [row('relation', 'public.a'), row('schema', 'public', `${PUBLIC_ACL}|cmt=standard public schema`)]
  const digest = (...extra) => applicationDigest(snap(...base.filter((r) => !extra.some((e) => e.sec === r.sec && e.key === r.key)), ...extra))
  const reference = digest()
  const hidden = (name, ...extra) => assert.notEqual(digest(...extra), reference, name)
  hidden('an unexpected extension', row('extension', 'dblink', 'version=1.2|schema=public'))
  hidden('an extension that only looks like a platform one', row('extension', 'pg_net_x', 'version=1'))
  hidden('an event trigger of our own', row('eventtrigger', 'audit_ddl', EVT('audit_ddl', 'postgres')))
  hidden('a platform event trigger name calling another function', row('eventtrigger', 'ensure_rls', EVT('something_else', 'postgres')))
  hidden('a platform event trigger name with an unexpected owner', row('eventtrigger', 'pgrst_ddl_watch', EVT('pgrst_ddl_watch', 'anon')))
  hidden('CREATE on the public schema for anon', row('schema', 'public', `${PUBLIC_ACL.replace('anon=U/', 'anon=UC/')}|cmt=standard public schema`))
  hidden('a new grantee on the public schema', row('schema', 'public', `${PUBLIC_ACL},reporting=U/pg_database_owner|cmt=standard public schema`))
  hidden('a different public schema owner', row('schema', 'public', `${PUBLIC_ACL.replace('owner=pg_database_owner', 'owner=postgres')}|cmt=standard public schema`))
  hidden('rls_auto_enable executable by anon', row('function', 'public.rls_auto_enable()', fnPayload({ acl: 'postgres=X/postgres,anon=X/postgres' })))
  hidden('rls_auto_enable with the default ACL (PUBLIC)', row('function', 'public.rls_auto_enable()', fnPayload({ acl: 'NULL' })))
  hidden('an application table published by a publication', row('pubtable', 'supabase_realtime public.shows', 'columns=|filter='))
  hidden('an application table published through FOR ALL TABLES', row('pubtable', 'everything public.rsvps', 'columns=|filter='))
  // And the platform wiring alone changes nothing.
  assert.equal(digest(row('eventtrigger', 'ensure_rls', EVT('rls_auto_enable', 'postgres')), row('function', 'public.rls_auto_enable()', fnPayload({ acl: 'postgres=X/postgres' })),
    row('extension', 'pg_net', 'v'), row('publication', 'supabase_realtime', 'all=false')), reference)
})

test('comparison policies do not excuse an unexpected publication, extension, event trigger or public schema grant either', () => {
  const left = snap(row('schema', 'public', `${PUBLIC_ACL}|cmt=standard public schema`))
  const hosted = (...extra) => compareSnapshots(left, snap(row('schema', 'public', `${PUBLIC_ACL}|cmt=standard public schema`), ...extra), { rules: PLATFORM_RULES })
  assert.equal(hosted().equivalent, true)
  assert.equal(hosted(row('extension', 'pg_net', 'v'), row('eventtrigger', 'issue_pg_net_access', EVT('grant_pg_net_access')), row('publication', 'supabase_realtime', 'all=false')).equivalent, true, 'platform state is excused')
  assert.equal(hosted(row('pubtable', 'supabase_realtime public.shows', 'columns=|filter=')).equivalent, false, 'a published application table')
  assert.equal(hosted(row('publication', 'my_pub', 'all=true')).equivalent, false, 'another publication object')
  assert.equal(hosted(row('extension', 'file_fdw', 'v')).equivalent, false, 'an unexpected extension')
  assert.equal(hosted(row('eventtrigger', 'ensure_rls', EVT('other', 'postgres'))).equivalent, false, 'a platform event trigger name re-pointed at another function')
  const widened = compareSnapshots(left, snap(row('schema', 'public', `${PUBLIC_ACL.replace('anon=U/', 'anon=UC/')}|cmt=standard public schema`)), { rules: PLATFORM_RULES })
  assert.equal(widened.equivalent, false, 'CREATE for anon on the public schema')
  const platformGrant = compareSnapshots(left, snap(row('schema', 'public', `${PUBLIC_ACL},supabase_auth_admin=U/pg_database_owner|cmt=standard public schema`)), { rules: PLATFORM_RULES })
  assert.equal(platformGrant.equivalent, true, 'the platform-internal grant')
})

test('every platform rule carries a reason and a record, and is optional', () => {
  for (const r of PLATFORM_RULES) { assert.ok(r.reason.length > 20 && r.ref && r.optional === true, r.id) }
  for (const [name, rules] of Object.entries(POLICIES)) {
    const ids = rules.map((r) => r.id)
    assert.equal(new Set(ids).size, ids.length, `${name}: duplicate rule id`)
    for (const r of rules) assert.ok(r.reason && r.ref, `${name}/${r.id}`)
  }
  assert.deepEqual(POLICIES.strict, [])
})

// ---- the inventory query on a real build of the migration chain -----------------------------------------------------------------

async function capture(db) {
  const rows = (await db.query(QUERY)).rows.map((r) => ({ sec: r.sec, key: r.key, payload: r.payload }))
  return fromRows(rows)
}
const mutate = async (db, sql) => { await db.exec(sql) }

test('the inventory query captures the chain: stable across two builds, and every kind of tampering is noticed', async (t) => {
  const a = await buildV2Target(), b = await buildV2Target()
  t.after(async () => { await a.close(); await b.close() })
  const base = await capture(a)
  const sections = summarize(base)
  for (const s of ['relation', 'column', 'constraint', 'index', 'trigger', 'policy', 'function', 'type', 'sequence']) assert.ok(sections[s].rows > 0, `${s} is not empty`)
  assert.ok(sections.relation.rows >= 52 && sections.function.rows >= 150 && sections.policy.rows >= 50, 'the whole chain is captured, not a prefix')
  assert.equal(snapshotDigest(base), snapshotDigest(await capture(b)), 'two builds of the same chain are identical')
  assert.equal((await capture(a)).rows.size, base.rows.size, 'the query is read-only and repeatable')

  // The importer's fingerprint, for comparison: tables, columns and types only.
  const exec = await pgliteExecutor(a, 'pglite')
  const fingerprint = async () => (await preflightTarget(exec, { expectTargetId: null, requireEmpty: false })).info.schemaFingerprint
  const importerBefore = await fingerprint()
  await exec.close()

  const cases = [
    ['a new column', 'alter table public.venues add column probe text', 'column', true],
    ['a changed default', "alter table public.shows alter column title set default 'x'", 'column', false],
    ['a dropped policy', 'drop policy if exists profiles_select_members on public.profiles', 'policy', false],
    ['an extra table privilege', 'grant select on public.app_admins to anon', 'relation', false],
    ['an extra column privilege', 'grant update (bio) on public.profiles to anon', 'column', false],
    ['an extra function privilege', 'grant execute on function private.is_member() to anon', 'function', false],
    ['a function body comment', "create or replace function private.slug_text(p_value text, p_max integer) returns text language sql stable set search_path = '' as $$ select p_value /* changed */ $$", 'function', false],
    ['a disabled trigger', 'alter table public.shows disable trigger audit_write', 'trigger', false],
    ['a dropped index', 'drop index public.idx_artists_last_checked', 'index', false],
    ['a dropped check constraint', 'alter table public.rsvps drop constraint rsvps_status_check', 'constraint', false],
    ['row level security switched off', 'alter table public.venues disable row level security', 'relation', false],
    ['an extra enum label', "alter type public.purchase_source add value 'probe'", 'type', false],
  ]
  for (const [name, sql, section, fingerprintSeesIt] of cases) {
    const db = await buildV2Target()
    try {
      await mutate(db, sql)
      const changed = await capture(db)
      const diffs = diffSnapshots(base, changed)
      assert.ok(diffs.some((d) => d.sec === section), `${name}: the ${section} section changes`)
      assert.equal(compareSnapshots(base, changed, { rules: PLATFORM_RULES }).equivalent, false, `${name}: not equivalent`)
      const e = await pgliteExecutor(db, 'pglite')
      const fp = await (async () => (await preflightTarget(e, { expectTargetId: null, requireEmpty: false })).info.schemaFingerprint)()
      assert.equal(fp !== importerBefore, fingerprintSeesIt, `${name}: the importer fingerprint ${fingerprintSeesIt ? 'sees' : 'does not see'} it`)
      await e.close()
    } finally { await db.close() }
  }
})

const slug = (nl, body = 'select lower(p_value)') => `create or replace function private.slug_text(p_value text, p_max integer) returns text language sql stable set search_path = '' as $$${nl}${body}${nl}$$`
const fnRow = async (db, name = 'private.slug_text(p_value text, p_max integer)') => (await capture(db)).rows.get(`function\u0001${name}`)

test('function comparison treats CRLF as the one structural difference and reports it, and nothing else is ignored', async (t) => {
  const lf = await buildV2Target(), crlf = await buildV2Target()
  t.after(async () => { await lf.close(); await crlf.close() })
  await lf.exec(slug('\n')); await crlf.exec(slug('\r\n'))
  const [a, b] = [await capture(lf), await capture(crlf)]
  const pa = a.rows.get(`function\u0001private.slug_text(p_value text, p_max integer)`), pb = b.rows.get(`function\u0001private.slug_text(p_value text, p_max integer)`)
  assert.equal(fieldValue(pa, 'def_md5'), fieldValue(pb, 'def_md5'), 'the body hash ignores CRLF')
  assert.notEqual(fieldValue(pa, 'crlf'), fieldValue(pb, 'crlf'), 'the line endings are still on the record')
  assert.equal(diffSnapshots(a, b).length, 1, 'a strict comparison reports it')
  assert.equal(compareSnapshots(a, b, { rules: POLICIES['fresh-chain-vs-hosted-development'] }).equivalent, true, 'the hosted policy explains a complete conversion')
  assert.equal(compareSnapshots(a, b, { rules: PLATFORM_RULES }).equivalent, false, 'the platform-only policy does not')
  assert.equal(applicationDigest(a), applicationDigest(b), 'and the application digest ignores a complete conversion')
  await crlf.exec(slug('\n', 'select upper(p_value)'))
  assert.equal(compareSnapshots(a, await capture(crlf), { rules: POLICIES['fresh-chain-vs-hosted-development'] }).equivalent, false, 'different code is a difference')
})

test('differences inside string literals, defaults, policies and comments are detected (no whitespace, comment or case normalisation)', async (t) => {
  const base = await buildV2Target()
  t.after(async () => { await base.close() })
  const reference = await capture(base)
  const body = (literal) => slug('\n', `select p_value || ${literal}`)
  const variants = async (sqlFor, options, section) => {
    for (const [name, arg] of Object.entries(options)) {
      const db = await buildV2Target()
      try {
        await db.exec(sqlFor(arg))
        const snapshot = await capture(db)
        const diffs = diffSnapshots(reference, snapshot).filter((d) => d.sec === section)
        assert.ok(diffs.length >= 1, `${name}: detected in ${section}`)
        assert.equal(compareSnapshots(reference, snapshot, { rules: PLATFORM_RULES }).equivalent, false, `${name}: not equivalent`)
      } finally { await db.close() }
    }
  }
  // Function bodies: whitespace, a comment marker and case inside a string literal. The old regular expressions removed all three.
  const lits = { 'a space inside the literal': "'a b'", 'two spaces inside the literal': "'a  b'", 'a comment marker inside the literal': "'a -- b'", 'a block comment marker inside the literal': "'a /* b */'", 'a different case inside the literal': "'A b'" }
  const seenBodies = new Map()
  for (const [name, lit] of Object.entries(lits)) {
    const db = await buildV2Target()
    try {
      await db.exec(body(lit))
      const p = await fnRow(db)
      for (const [other, h] of seenBodies) assert.notEqual(fieldValue(p, 'def_md5'), h, `${name} differs from ${other}`)
      seenBodies.set(name, fieldValue(p, 'def_md5'))
      assert.notEqual(fieldValue(p, 'def_md5'), fieldValue(await capture(base).then((x) => x.rows.get('function\u0001private.slug_text(p_value text, p_max integer)')), 'def_md5'), `${name}: differs from the reference`)
    } finally { await db.close() }
  }
  // A column default that differs only in whitespace or case inside its literal.
  await variants((v) => `alter table public.shows alter column title set default ${v}`, { 'a space in a default': "'x y'", 'two spaces in a default': "'x  y'", 'a different case in a default': "'X y'" }, 'column')
  // A policy expression whose literal differs only in whitespace.
  await variants((v) => `drop policy if exists profiles_select_members on public.profiles; create policy profiles_select_members on public.profiles for select to authenticated using (display_name <> ${v})`,
    { 'one space in a policy literal': "'x y'", 'two spaces in a policy literal': "'x  y'" }, 'policy')
  // Comments: only text differs.
  await variants((v) => `comment on table public.venues is ${v}`, { 'a comment with a space': "'a b'", 'a comment with two spaces': "'a  b'", 'a comment with a line break': "E'a\\nb'" }, 'relation')
  // The comparison policies do not excuse any of it.
  const db = await buildV2Target()
  try {
    await db.exec(body("'a  b'")); await base.exec(body("'a b'"))
    for (const policy of Object.values(POLICIES)) assert.equal(compareSnapshots(await capture(base), await capture(db), { rules: policy }).equivalent, false)
  } finally { await db.close() }
})

test('a publication of an application table changes the application scope and the application digest', async (t) => {
  const plain = await buildV2Target(), published = await buildV2Target(), everything = await buildV2Target()
  t.after(async () => { await plain.close(); await published.close(); await everything.close() })
  await published.exec('create publication leak for table public.shows')
  await everything.exec('create publication leak_all for all tables')
  const base = await capture(plain)
  for (const [name, db] of [['one table', published], ['all tables', everything]]) {
    const snapshot = await capture(db)
    assert.ok([...snapshot.rows.keys()].some((k) => k.startsWith('pubtable\u0001')), `${name}: listed as pubtable rows`)
    assert.notEqual(applicationDigest(base), applicationDigest(snapshot), `${name}: the application digest changes`)
    const result = compareSnapshots(base, snapshot, { rules: POLICIES['fresh-chain-vs-hosted-development'] })
    assert.equal(result.equivalent, false, `${name}: not equivalent under the hosted policy`)
    assert.ok(result.unexplained.some((d) => d.sec === 'pubtable'), `${name}: the pubtable rows are the unexplained difference`)
  }
})

test('the payload is one line and nothing is lost in it', async (t) => {
  const db = await buildV2Target()
  t.after(async () => { await db.close() })
  await db.exec("comment on table public.venues is E'tab\\there\\nsecond line\\\\ backslash'")
  const payload = (await capture(db)).rows.get('relation\u0001public.venues')
  assert.ok(!/[\n\r\t]/.test(payload), 'no raw control characters')
  assert.ok(payload.endsWith('cmt=tab\\there\\nsecond line\\\\ backslash'), 'escaped, not collapsed')
})

test('baseline r1 policies: only the four validated artists constraints are excused, and only as NOT VALID to validated with nothing else changed', () => {
  const rules = POLICIES['chain-001-vs-baseline-r1']
  const def = 'CHECK (((char_length(btrim(artist_name)) >= 1) AND (char_length(btrim(artist_name)) <= 200)))'
  const tail = '|deferrable=false|deferred=false|inherit=true|cmt='
  const chain = (name, text = def) => snap(row('constraint', name, `type=c|${text} NOT VALID|validated=false${tail}`))
  const baseline = (name, text = def) => snap(row('constraint', name, `type=c|${text}|validated=true${tail}`))
  const name = 'public.artists.artists_name_length'
  const ok = compareSnapshots(chain(name), baseline(name), { rules })
  assert.equal(ok.equivalent, true)
  assert.deepEqual(ok.explained.map((d) => d.rule), ['baseline-r1-validated-constraints'])
  // Another constraint, a changed definition, or the opposite direction is a difference.
  assert.equal(compareSnapshots(chain('public.shows.some_check'), baseline('public.shows.some_check'), { rules }).equivalent, false)
  assert.equal(compareSnapshots(chain(name), baseline(name, def.replace('200', '201')), { rules }).equivalent, false)
  assert.equal(compareSnapshots(baseline(name), chain(name), { rules }).equivalent, false)
  assert.equal(compareSnapshots(chain(name), chain(name, def.replace('200', '201')), { rules }).equivalent, false)
  // Against hosted development the chain side is the right-hand one.
  const hosted = POLICIES['baseline-r1-vs-hosted-development']
  assert.equal(compareSnapshots(baseline(name), chain(name), { rules: hosted }).equivalent, true)
  assert.equal(compareSnapshots(chain(name), baseline(name), { rules: hosted }).equivalent, false)
})
