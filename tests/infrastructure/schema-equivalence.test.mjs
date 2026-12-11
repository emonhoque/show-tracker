// Catalog equivalence (Bundle 4, WP-09): the comparison library, its policies and the inventory query, on synthetic data.
//
// The inventory query (supabase/diagnostics/catalog-equivalence.sql) runs against a PGlite build of the repository migrations. The
// point of these tests is what the importer's own schema fingerprint cannot do: it covers table, column and type names only, so a
// changed policy, grant, function, trigger, default or index leaves it unchanged, and only the catalog inventory notices.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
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

test('a "when" predicate narrows a rule: only comment-level drift is excused', () => {
  const rule = POLICIES['fresh-chain-vs-hosted-development'].find((r) => r.id === 'comment-only-function-drift')
  const fn = (def, code) => `kind=f|def_md5=${def}|code_md5=${code}`
  const key = 'private.guard_registration_insert()'
  const same = compareSnapshots(snap(row('function', key, fn('a', 'c'))), snap(row('function', key, fn('b', 'c'))), { rules: [rule] })
  assert.equal(same.equivalent, true, 'a different text with identical code is a comment-only difference')
  const real = compareSnapshots(snap(row('function', key, fn('a', 'c'))), snap(row('function', key, fn('b', 'd'))), { rules: [rule] })
  assert.equal(real.equivalent, false, 'different code is never excused')
  const other = compareSnapshots(snap(row('function', 'public.other()', fn('a', 'c'))), snap(row('function', 'public.other()', fn('b', 'c'))), { rules: [rule] })
  assert.equal(other.equivalent, false, 'the rule names its two functions')
})

test('reports name objects and rules and never carry a payload (function source can be sensitive)', () => {
  const secret = 'SECRET-BODY-TEXT'
  const r = compareSnapshots(snap(row('function', 'public.f()', secret)), snap(row('function', 'public.f()', 'other')))
  const text = formatReport(r, { leftName: 'a', rightName: 'b' })
  assert.match(text, /NOT EQUIVALENT/)
  assert.match(text, /UNEXPLAINED changed function public\.f\(\)/)
  assert.ok(!text.includes(secret) && !text.includes('other'))
})

test('application scope drops platform state, so two hosts built from one chain share a digest', () => {
  const app = [row('relation', 'public.a'), row('function', 'public.f()', 'k=1'), row('extension', 'pgcrypto', 'v1'), row('schema', 'private', 'owner=postgres')]
  const hostA = snap(...app, row('defacl', 'postgres ns=public kind=r', 'acl=A'), row('eventtrigger', 'pgrst_ddl_watch'), row('extension', 'pg_stat_statements'), row('schema', 'public', 'acl=1'),
    row('dbsetting', '* role=anon', 'x'), row('publication', 'supabase_realtime'), row('function', 'public.rls_auto_enable()'))
  const hostB = snap(...app, row('defacl', 'postgres ns=public kind=r', 'acl=B'), row('extension', 'supabase_vault'), row('schema', 'public', 'acl=2'))
  assert.equal(applicationDigest(hostA), applicationDigest(hostB))
  assert.notEqual(snapshotDigest(hostA), snapshotDigest(hostB))
  assert.equal(applicationScope(hostA).rows.size, app.length)
  // An application difference still changes the digest.
  assert.notEqual(applicationDigest(hostA), applicationDigest(snap(...app.slice(1), row('relation', 'public.b'))))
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

test('function comparison ignores carriage returns and nothing else', async (t) => {
  const lf = await buildV2Target(), crlf = await buildV2Target()
  t.after(async () => { await lf.close(); await crlf.close() })
  const body = (nl) => `create or replace function private.slug_text(p_value text, p_max integer) returns text language sql stable set search_path = '' as $$${nl}select lower(p_value)${nl}$$`
  await lf.exec(body('\n')); await crlf.exec(body('\r\n'))
  const diffs = diffSnapshots(await capture(lf), await capture(crlf))
  assert.deepEqual(diffs, [], 'a body applied from a CRLF copy is the same function')
  await crlf.exec(body('\n').replace('lower', 'upper'))
  assert.equal(diffSnapshots(await capture(lf), await capture(crlf)).length, 1, 'but different code is a difference')
})
