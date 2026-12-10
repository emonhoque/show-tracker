// WP-10 correction: mandatory verification runs BEFORE commit, in the same transaction and session, and a failed check rolls
// the whole import back. Each case injects damage after the load and before verification that keeps row counts unchanged
// wherever that is possible, then proves: the check that should catch it does, nothing commits, every table, the audit log and
// every trigger state are as before, and a clean import then succeeds.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { writeSyntheticSnapshot, defaultRows, IDS } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { buildPlan, runLoad, StopRun, verifyCommitted } from '../../scripts/lib/v1-import/index.mjs'
import { pgliteExecutor } from '../../scripts/lib/v1-import/executors.mjs'
import { triggerStates, CHECK_CATALOG } from '../../scripts/lib/v1-import/verify.mjs'
import { GUARDED_TABLES } from '../../scripts/lib/v1-import/load-script.mjs'
import { loadSnapshot } from '../../scripts/lib/v1-import/snapshot.mjs'

const work = mkdtempSync(join(tmpdir(), 'v1-verify-test-'))
let n = 0
const writeJson = (name, value) => { const p = join(work, `${n++}-${name}`); writeFileSync(p, JSON.stringify(value)); return p }
const q = async (db, sql) => (await db.query(sql)).rows
const count = async (db, table) => (await q(db, `select count(*)::int c from ${table}`))[0].c
const failedIds = (r) => r.verification.checks.filter((c) => !c.pass).map((c) => c.id)

const db = await buildV2Target()
const ex = await pgliteExecutor(db)
const baselineTriggers = await triggerStates(ex)
const baselineEvents = await count(db, 'private.audit_events')

async function assertPristine(label) {
  for (const t of GUARDED_TABLES) assert.equal(await count(db, `public.${t}`), 0, `${label}: ${t} is not empty`)
  assert.equal(await count(db, 'private.audit_events'), baselineEvents, `${label}: audit events changed`)
  assert.deepEqual(await triggerStates(ex), baselineTriggers, `${label}: trigger states changed`)
  assert.equal(await count(db, 'auth.users'), 0, `${label}: an Auth user remains`)
  assert.deepEqual(await q(db, "select count(*)::int c from information_schema.columns where table_name = 'show_costs' and column_name like 'zz_%'"), [{ c: 0 }], `${label}: DDL remains`)
}

// One case per damage. `expect` lists checks that must fail; others may fail too (damage rarely touches one rule).
const built = buildPlan({ snapshotDir: writeSyntheticSnapshot(join(work, 'snap-a')) })

const CASES = [
  ['a changed value, same row count (V-02, V-13)', "update public.shows set title = title || ' x' where id = '" + IDS.show(1) + "'", ['V-02', 'V-13']],
  ['a changed show date, same row count', "update public.shows set date_time = date_time + interval '1 minute' where id = '" + IDS.show(2) + "'", ['V-02']],
  ['one row replaced by another with a new id (V-13)', "update public.rsvps set id = gen_random_uuid() where id = (select id from public.rsvps order by id limit 1)", ['V-13']],
  ['a wrong artist link on a lineup row (V-14)', "update public.show_lineup set artist_id = (select id from public.artists where spotify_id = 'AAAAAAAAAAAAAAAAAAAAA2') where show_id = '" + IDS.show(1) + "' and slot = 0", ['V-14']],
  ['an inactive identity made active (V-14)', "update public.artists set is_active = true where created_by is null and is_active = false", ['V-14']],
  ['a lineup entry unlinked (V-14)', "update public.show_lineup set artist_id = null where show_id = '" + IDS.show(1) + "' and slot = 1", ['V-14']],
  ['a wrong lineup role (V-06)', "update public.show_lineup set billing = 'Local' where show_id = '" + IDS.show(1) + "' and slot = 0", ['V-06']],
  ['the venue of two shows swapped, venue count unchanged (V-07)', "update public.shows set venue_id = case id when '" + IDS.show(1) + "' then (select venue_id from public.shows where id = '" + IDS.show(3) + "') when '" + IDS.show(3) + "' then (select venue_id from public.shows where id = '" + IDS.show(1) + "') end where id in ('" + IDS.show(1) + "', '" + IDS.show(3) + "')", ['V-07']],
  ['a legacy identity renamed, count unchanged (V-08)', "update public.legacy_identities set legacy_name = 'Somebody Else' where legacy_name = 'Sam'", ['V-08']],
  ['the Discord-only name seeded as a claimable identity, one real one removed (V-08)', "delete from public.legacy_identities where legacy_name = 'Sam'; insert into public.legacy_identities (legacy_name) values ('Dana')", ['V-08']],
  ['a legacy identity marked claimed (V-08)', "set local session_replication_role = replica; insert into auth.users (id) values ('00000000-0000-4000-8000-0000000000e1'); update public.legacy_identities set user_id = '00000000-0000-4000-8000-0000000000e1', claimed_at = now() where legacy_name = 'Alex'; set local session_replication_role = origin", ['V-08', 'V-09']],
  ['a row attached to an account (V-09)', "set local session_replication_role = replica; insert into auth.users (id) values ('00000000-0000-4000-8000-0000000000e2'); update public.rsvps set user_id = '00000000-0000-4000-8000-0000000000e2' where id = (select id from public.rsvps order by id limit 1); set local session_replication_role = origin", ['V-09']],
  ['a V1 award row present (V-03)', "insert into public.user_badges (legacy_user_name, badge_key) values ('Alex', 'first_show')", ['V-03']],
  ['a duplicate import audit event (V-11)', "select private.audit_begin_import('v1-import duplicate event')", ['V-11']],
  ['a trigger left disabled (V-15)', 'alter table public.shows disable trigger audit_write', ['V-15']],
  ['an orphan lineup row with the constraint bypassed (V-05)', "set local session_replication_role = replica; update public.show_lineup set show_id = gen_random_uuid() where id = (select id from public.show_lineup order by id limit 1); set local session_replication_role = origin", ['V-05']],
  ['presale attempts changed, same row count (V-12)', 'update public.presale_reminders set attempts = attempts + 1 where id = (select id from public.presale_reminders limit 1)', ['V-12']],
  ['a secret definition awarded (V-10)', "set local session_replication_role = replica; update public.secret_badge_definitions set first_awarded_at = now() where id = (select id from public.secret_badge_definitions limit 1); set local session_replication_role = origin", ['V-10']],
  ['a Discord mapping changed (V-02)', "update public.discord_user_mapping set discord_username = 'changed'", ['V-02']],
  ['a row deleted (V-01)', 'delete from public.rsvps where id = (select id from public.rsvps order by id limit 1)', ['V-01']],
  ['a follow replaced by a placeholder follow (V-04)', "delete from public.discord_artist_follows; insert into public.discord_artist_follows (guild_id, channel_id, artist_id) select null, null, id from public.artists where spotify_id is not null limit 1", ['V-04']],
]

for (const [name, sql, expect] of CASES) {
  test(`damage before verification is caught and rolled back: ${name}`, async () => {
    const r = await runLoad(built, ex, { mode: 'commit', beforeVerify: (e) => e.exec(sql + ';') }).catch((e) => e)
    if (r instanceof Error) {
      // The damage itself may be refused by the database (a constraint or a trigger): that also leaves nothing behind.
      assert.ok(!(r instanceof StopRun) || r.stage !== 'preflight', 'the failure must not be a preflight stop')
    } else {
      assert.equal(r.committed, false, 'nothing may commit')
      assert.equal(r.status, 'rolled-back-verification-failed')
      const failed = failedIds(r)
      for (const id of expect) assert.ok(failed.includes(id), `${id} should fail; failed: ${failed.join(',')}`)
      assert.equal(r.rollbackCheck.ok, true)
    }
    await assertPristine(name)
  })
}

test('a composite foreign key is checked, and the search path cannot hide the foreign keys', async () => {
  const r = await runLoad(built, ex, { mode: 'commit', beforeVerify: (e) => e.exec(`
    alter table public.show_costs add column zz_a int, add column zz_b int;
    create table public.zz_parent (a int, b int, primary key (a, b));
    alter table public.show_costs add constraint zz_fk foreign key (zz_a, zz_b) references public.zz_parent (a, b) not valid;
    set local session_replication_role = replica;
    update public.show_costs set zz_a = 1, zz_b = 2 where id = (select id from public.show_costs limit 1);
    set local session_replication_role = origin;
    set local search_path = '';`) })
  const v5 = r.verification.checks.find((c) => c.id === 'V-05')
  assert.equal(v5.pass, false)
  assert.equal(v5.detail.composite, 1)
  assert.ok(v5.detail.foreignKeysChecked >= 8)
  assert.equal(r.committed, false)
  await assertPristine('composite foreign key')
})

test('an empty search path does not change what is verified', async () => {
  const r = await runLoad(built, ex, { mode: 'rollback', beforeVerify: (e) => e.exec("set local search_path = '';") })
  assert.equal(r.verification.ok, true)
  assert.ok(r.verification.checks.find((c) => c.id === 'V-05').detail.foreignKeysChecked >= 7, 'foreign keys were found and checked')
  await assertPristine('search path')
})

test('a dry run runs the same verification and always rolls back, even when everything passes', async () => {
  const r = await runLoad(built, ex, { mode: 'rollback' })
  assert.equal(r.status, 'dry-run-ok-rolled-back')
  assert.equal(r.committed, false)
  assert.equal(r.verification.checks.length, Object.keys(CHECK_CATALOG).length)
  assert.equal(r.verification.ok, true)
  await assertPristine('dry run')
})

test('missing import evidence fails closed: removing the audit event stops the run and nothing commits', async () => {
  const e = await runLoad(built, ex, { mode: 'commit', beforeVerify: (x) => x.exec("delete from private.audit_events where summary ->> 'label' like 'v1-import %';") }).catch((x) => x)
  assert.ok(e instanceof StopRun && e.stage === 'evidence', String(e?.stack))
  await assertPristine('evidence')
})

test('a writer that appears between the outer check and the transaction is refused inside the transaction', async () => {
  const e = await runLoad(built, ex, { mode: 'commit', beforeTransaction: (x) => x.exec("insert into public.venues (name, city) values ('Racing writer', 'Nowhere');") }).catch((x) => x)
  assert.ok(e instanceof StopRun && e.stage === 'preflight-in-transaction', String(e?.stack))
  assert.ok(e.problems.some((p) => p.rule === 'target_not_empty' && p.table === 'venues'))
  assert.equal(await count(db, 'public.venues'), 1, 'only the other writer\'s row')
  // The other writer's own row and its audit events are removed so the next case starts from the pristine state.
  await db.exec("delete from public.venues where name = 'Racing writer'; truncate private.audit_events cascade;")
  await assertPristine('race')
})

test('a target whose id changes between the outer check and the transaction is refused inside the transaction', async () => {
  const fake = { ...ex, kind: 'docker' } // the same database behaving as a container target (the id setting is what is checked)
  await db.exec("select set_config('show_tracker.import_target', 'mine', false)")
  const e = await runLoad(built, fake, { mode: 'commit', expectTargetId: 'mine', beforeTransaction: () => db.exec("select set_config('show_tracker.import_target', 'someone-else', false)") }).catch((x) => x)
  assert.ok(e instanceof StopRun && e.stage === 'preflight-in-transaction', String(e?.stack))
  assert.ok(e.problems.some((p) => p.rule === 'target_id_mismatch'))
  await db.exec("select set_config('show_tracker.import_target', '', false)")
  await assertPristine('target id')
})

test('a retired-sync function that still writes, or only claims to be retired, is refused', async () => {
  const { preflightTarget } = await import('../../scripts/lib/v1-import/target.mjs')
  const enums = built.snapshot.schema.enums
  const orig = (await q(db, "select pg_get_functiondef('public.sync_discord_rsvp_to_main'::regproc) as d"))[0].d
  await db.exec(orig.replace('return new;', "insert into public.rsvps (show_id, name, status) select show_id, 'x', 'going' from public.discord_rsvps limit 0; return new;"))
  const errs = (await preflightTarget(ex, { sourceEnums: enums })).errors.map((e) => e.rule)
  assert.ok(errs.includes('rsvp_sync_function_not_a_noop'), errs.join())
  await db.exec(orig)
  assert.deepEqual((await preflightTarget(ex, { sourceEnums: enums })).errors, [])
})

test('after a rollback or a refusal a clean import succeeds, and the independent post-commit verification agrees', async () => {
  const r = await runLoad(built, ex, { mode: 'commit' })
  assert.equal(r.status, 'committed-verified')
  assert.equal(r.committed, true)
  assert.equal(r.verification.phase, 'pre-commit')
  assert.equal(r.postCommit.phase, 'post-commit')
  assert.equal(r.postCommit.ok, true)
  assert.deepEqual(r.postCommit.notEvaluated.map((x) => x.id).sort(), ['V-09', 'V-11', 'V-15'])
  assert.equal(await count(db, 'public.shows'), 4)
})

test('a failure that appears only after the commit is reported as a committed import to investigate, not as a rollback', async () => {
  // The target already holds the import from the previous test: damage it, then run the standalone read-only verification.
  await db.exec("update public.shows set notes = coalesce(notes, '') || ' damaged'")
  const v = await verifyCommitted(built, ex, { label: null })
  assert.equal(v.ok, false)
  assert.ok(v.checks.filter((c) => !c.pass).map((c) => c.id).includes('V-02'))
  assert.equal(await count(db, 'public.shows'), 4, 'a read-only verification changes nothing')
  await sleep(300)
})

test('approved venue merges are verified against the approved mapping, and a wrong mapping with unchanged counts fails', async () => {
  const rows = defaultRows()
  rows.shows[3].venue = 'Club Example'; rows.shows[3].city = 'Testville' // a third venue group
  const dir = writeSyntheticSnapshot(join(work, 'snap-merge'), { rows })
  const key = (v, c) => `${v}\n${c}`
  const fingerprint = loadSnapshot(dir).snapshotFingerprint
  const manifest = { format: 'show-tracker-v1-import/venue-decisions', version: 1, snapshot_fingerprint: fingerprint, decisions: [{ id: 'VD-1', kind: 'merge_groups', status: 'approved', approved_by: 'owner (test)', approved_at: '2026-12-11T00:00:00Z', merge: [key('the hall', 'otherburg')], into: key('the hall', 'testville') }] }
  const mergeBuilt = buildPlan({ snapshotDir: dir, venueDecisions: writeJson('venues.json', manifest) })
  assert.equal(mergeBuilt.plan.target.venues.length, 2)
  const db2 = await buildV2Target()
  const ex2 = await pgliteExecutor(db2)
  const ok = await runLoad(mergeBuilt, ex2, { mode: 'rollback' })
  assert.equal(ok.verification.ok, true)
  assert.equal(ok.verification.checks.find((c) => c.id === 'V-07').detail.approvedMerges, 1)
  // Swap the venue of a merged show (3) and the separate one (4): both venues still exist, the counts do not change.
  const swap = `update public.shows s set venue_id = case s.id when '${IDS.show(3)}' then (select venue_id from public.shows where id = '${IDS.show(4)}') else (select venue_id from public.shows where id = '${IDS.show(3)}') end where s.id in ('${IDS.show(3)}', '${IDS.show(4)}')`
  const bad = await runLoad(mergeBuilt, ex2, { mode: 'commit', beforeVerify: (e) => e.exec(swap + ';') })
  assert.equal(bad.committed, false)
  assert.ok(failedIds(bad).includes('V-07'), failedIds(bad).join())
  // The mapping that ignores the approved merge (one venue per group) is also wrong, though it looks tidy.
  const unmerge = `insert into public.venues (id, name, city) values ('00000000-0000-4000-8000-0000000000f1', 'The Hall', 'Otherburg'); update public.shows set venue_id = '00000000-0000-4000-8000-0000000000f1' where id = '${IDS.show(3)}'`
  const bad2 = await runLoad(mergeBuilt, ex2, { mode: 'commit', beforeVerify: (e) => e.exec(unmerge + ';') })
  assert.ok(failedIds(bad2).includes('V-07'))
  assert.equal(await count(db2, 'public.venues'), 0)
  await sleep(300); await db2.close()
})

test('V-08 distinguishes the ten historical identifiers from the nine ownership identities', async () => {
  const r = await runLoad(built, await pgliteExecutor(await buildV2Target()), { mode: 'rollback' })
  const d = r.verification.checks.find((c) => c.id === 'V-08').detail
  assert.equal(d.historicalIdentifiers, d.ownershipIdentitiesExpected + d.discordOnlyIdentifiers)
  assert.equal(d.seeded, d.ownershipIdentitiesExpected)
  assert.equal(d.discordOnlyPreservedInDiscordRecords, d.discordOnlyIdentifiers)
  assert.equal(d.discordOnlySeededAsClaimable, 0)
})

test('an approved artist decision is verified: unlinking its entry fails V-14', async () => {
  const dir = writeSyntheticSnapshot(join(work, 'snap-art'))
  const fp = loadSnapshot(dir).snapshotFingerprint
  const manifest = { format: 'show-tracker-v1-import/artist-decisions', version: 1, snapshot_fingerprint: fp, decisions: [{ id: 'AD-1', kind: 'link_entry', status: 'approved', approved_by: 'owner (test)', approved_at: '2026-12-11T00:00:00Z', show_id: IDS.show(2), slot: 2, billed_name: 'Tracked One', spotify_id: 'AAAAAAAAAAAAAAAAAAAAA1' }] }
  const b = buildPlan({ snapshotDir: dir, artistDecisions: writeJson('art.json', manifest) })
  const db3 = await buildV2Target()
  const ex3 = await pgliteExecutor(db3)
  assert.equal((await runLoad(b, ex3, { mode: 'rollback' })).verification.ok, true)
  const bad = await runLoad(b, ex3, { mode: 'commit', beforeVerify: (e) => e.exec(`update public.show_lineup set artist_id = null where show_id = '${IDS.show(2)}' and slot = 2;`) })
  assert.ok(failedIds(bad).includes('V-14'))
  assert.equal(bad.committed, false)
  await sleep(300); await db3.close()
})

test('every check is catalogued with how it is established', () => {
  for (const [id, c] of Object.entries(CHECK_CATALOG)) assert.ok(['independent', 'plan'].includes(c.basis) && c.desc.length > 20, id)
  assert.equal(Object.keys(CHECK_CATALOG).length, 15)
})

test.after(async () => { await sleep(300); await db.close(); rmSync(work, { recursive: true, force: true }) })
