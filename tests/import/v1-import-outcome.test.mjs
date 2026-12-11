// Bundle 3 final corrections: the importer's exit-code contract, the rollback baseline, attempt-level attribution of the import audit
// event, and the rollback check on a generic failure. The exit codes are asserted through the real command (runCli, with an executor
// over a test database injected), not only through the executor's exception classes. Synthetic data only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { writeSyntheticSnapshot } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { faultyDriver } from '../helpers/database/faulty-session.mjs'
import { buildPlan, runLoad } from '../../scripts/lib/v1-import/index.mjs'
import { runCli } from '../../scripts/lib/v1-import/run-cli.mjs'
import { exitForLoad, exitForFailure, exitAfterEvidenceFailure, LOAD_STATUSES, EXIT } from '../../scripts/lib/v1-import/outcome.mjs'
import { buildLoadScript, GUARDED_TABLES } from '../../scripts/lib/v1-import/load-script.mjs'
import { pgliteExecutor, pgliteSession } from '../../scripts/lib/v1-import/executors.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const work = mkdtempSync(join(tmpdir(), 'v1-outcome-test-'))
const snapshotDir = writeSyntheticSnapshot(join(work, 'snap'))
const built = buildPlan({ snapshotDir })
const count = async (db, table) => (await db.query(`select count(*)::int c from ${table}`)).rows[0].c
const importedRows = async (db) => { let n = 0; for (const t of GUARDED_TABLES) n += await count(db, `public.${t}`); return n }
const importEvents = async (db) => (await db.query(`select summary ->> 'label' as label from private.audit_events where actor_kind = 'migration' and summary ->> 'label' like 'v1-import %'`)).rows.map((r) => r.label)

/** Runs the real command (`load --commit` or `dry-run`) against an executor over `db`; returns the exit code and what it printed. */
async function command(name, db, { openSession = null, backendEnded, runOptions = {} } = {}) {
  const out = [], err = []
  const code = await runCli([name, '--snapshot', snapshotDir, '--target', 'pglite:memory', ...(name === 'load' ? ['--commit'] : [])], {
    repoRoot: repo,
    open: async () => (await pgliteExecutor(db, 'pglite', { ...(openSession ? { openSession } : {}), ...(backendEnded ? { backendEnded } : {}) })),
    io: { log: (s) => out.push(String(s)), error: (s) => err.push(String(s)) },
    runOptions: { settle: { attempts: 3, waitMs: 1 }, ...runOptions },
  })
  const stdout = out.join('\n')
  const evidence = (() => { try { return JSON.parse(stdout) } catch { return null } })()
  return { code, stdout, stderr: err.join('\n'), run: evidence?.run ?? null }
}
const settled = async (db) => { await sleep(200); await db.close() }

// ---- 1. The exit-code contract ----------------------------------------------------------------------------------------------

test('the exit-code contract covers every status runLoad can return (pinned to the source), and unknown statuses fail closed', () => {
  const source = readFileSync(join(repo, 'scripts/lib/v1-import/index.mjs'), 'utf8')
  const produced = new Set([...source.matchAll(/'((?:committed-verified|dry-run-[a-z-]+|rolled-back-[a-z-]+|interrupted-[a-z-]+|rollback-not-clean|COMMIT[A-Za-z-]+))'/g)].map((m) => m[1]))
  assert.deepEqual([...produced].sort(), [...LOAD_STATUSES].sort(), 'a status was added or removed in runLoad: update outcome.mjs and its tests')
  const unknown = exitForLoad('load', { status: 'something-new', committed: false, verification: { ok: true }, rollbackCheck: { ok: true } })
  assert.equal(unknown.consistent, false); assert.notEqual(unknown.code, 0); assert.equal(unknown.code, EXIT.STATE_NOT_ESTABLISHED)
  for (const bad of [undefined, null, 'ok', {}, { status: undefined }]) assert.notEqual(exitForLoad('load', bad).code, 0)
  assert.notEqual(exitForLoad('verify', { status: 'committed-verified', committed: true, verification: { ok: true }, postCommit: { ok: true }, commitConfirmation: 'confirmed' }).code, 0, 'only load and dry-run have a load outcome')
})

test('exit 0 needs a committed and independently verified load, or a dry run whose rollback was confirmed', () => {
  const ok = { ok: true }
  const committed = { status: 'committed-verified', committed: true, commitConfirmation: 'confirmed', verification: ok, postCommit: ok }
  const dry = { status: 'dry-run-ok-rolled-back', committed: false, verification: ok, rollbackCheck: ok, retryAllowed: true }
  assert.equal(exitForLoad('load', committed).code, 0)
  assert.equal(exitForLoad('load', { ...committed, commitConfirmation: 'recovered-after-connection-loss' }).code, 0)
  assert.equal(exitForLoad('dry-run', dry).code, 0)
  // Each missing proof turns the same status into a failure that never exits 0.
  for (const broken of [{ postCommit: null }, { postCommit: { ok: false } }, { verification: { ok: false } }, { committed: null }, { committed: false }, { commitConfirmation: undefined }]) {
    assert.notEqual(exitForLoad('load', { ...committed, ...broken }).code, 0, JSON.stringify(broken))
  }
  for (const broken of [{ rollbackCheck: { ok: false } }, { rollbackCheck: undefined }, { committed: true }, { committed: null }, { verification: { ok: false } }, { verification: null }]) {
    assert.notEqual(exitForLoad('dry-run', { ...dry, ...broken }).code, 0, JSON.stringify(broken))
  }
  assert.notEqual(exitForLoad('load', dry).code, 0, 'a dry-run status cannot be the outcome of a commit run')
  assert.notEqual(exitForLoad('dry-run', committed).code, 0, 'a commit status cannot be the outcome of a dry run')
  // A committed claim that contradicts itself is reported as committed (investigate), never as a retryable failure.
  assert.equal(exitForLoad('load', { ...committed, postCommit: { ok: false } }).code, EXIT.COMMITTED_NOT_VERIFIED)
})

test('every rolled-back status needs the rollback check to say so; otherwise it is not a retryable failure', () => {
  const ok = { ok: true }
  const base = { committed: false, rollbackCheck: ok, retryAllowed: true }
  const cases = [
    ['load', { ...base, status: 'rolled-back-verification-failed', verification: { ok: false } }],
    ['load', { ...base, status: 'rolled-back-commit-rejected', verification: ok }],
    ['load', { ...base, status: 'interrupted-rolled-back', verification: ok }],
    ['dry-run', { ...base, status: 'dry-run-verification-failed-rolled-back', verification: { ok: false } }],
  ]
  for (const [cmd, result] of cases) {
    assert.equal(exitForLoad(cmd, result).code, EXIT.ROLLED_BACK, result.status)
    for (const broken of [{ rollbackCheck: { ok: false } }, { rollbackCheck: null }, { committed: null }, { committed: true }]) {
      const r = exitForLoad(cmd, { ...result, ...broken })
      assert.notEqual(r.code, EXIT.ROLLED_BACK, `${result.status} with ${JSON.stringify(broken)}`); assert.notEqual(r.code, 0)
    }
  }
  assert.equal(exitForLoad('load', { status: 'rollback-not-clean', committed: false, rollbackCheck: { ok: false } }).code, EXIT.ROLLBACK_NOT_CLEAN)
  for (const status of ['COMMIT-OUTCOME-UNCERTAIN', 'interrupted-rollback-unconfirmed', 'COMMITTED-UNEXPECTEDLY']) assert.equal(exitForLoad('load', { status, committed: null }).code, EXIT.STATE_NOT_ESTABLISHED, status)
  for (const status of ['COMMITTED-POST-COMMIT-VERIFICATION-FAILED', 'COMMITTED-POST-COMMIT-VERIFICATION-ERROR']) assert.equal(exitForLoad('load', { status, committed: true }).code, EXIT.COMMITTED_NOT_VERIFIED, status)
})

test('a failure that carries a rollback check is classified by it: clean -> the failure itself; state left -> 5; check unavailable -> 6', () => {
  assert.equal(exitForFailure(new Error('x')), null)
  assert.equal(exitForFailure(Object.assign(new Error('x'), { rollbackCheck: { ok: true } })), null)
  assert.equal(exitForFailure(Object.assign(new Error('x'), { rollbackCheck: { ok: false, nonEmptyTables: ['shows'] } })).code, EXIT.ROLLBACK_NOT_CLEAN)
  assert.equal(exitForFailure(Object.assign(new Error('x'), { rollbackCheck: { ok: false, error: 'SessionLost' } })).code, EXIT.STATE_NOT_ESTABLISHED)
  assert.equal(exitForFailure(Object.assign(new Error('x'), { rollbackCheck: {} })).code, EXIT.STATE_NOT_ESTABLISHED, 'a check that says nothing is not a clean rollback')
})

// ---- 1b. The real command: a COMMIT the server rejects ----------------------------------------------------------------------

// A deferred constraint trigger on the audit table raises when the transaction commits: the load, the mandatory verification and the
// pre-commit state all pass, and the database itself rejects COMMIT (SQLSTATE P0001). Nothing is simulated in the importer.
const REJECT_AT_COMMIT = `
  create function private.zz_reject_at_commit() returns trigger language plpgsql as $$ begin raise exception 'rejected at commit' using errcode = 'P0001'; end $$;
  create constraint trigger zz_reject_at_commit after insert on private.audit_events deferrable initially deferred for each row execute function private.zz_reject_at_commit();`

test('the command: a COMMIT the database rejects (deferred constraint) rolls back and exits 1, never 0', async () => {
  const db = await buildV2Target()
  await db.exec(REJECT_AT_COMMIT)
  const r = await command('load', db)
  assert.equal(r.run?.status, 'rolled-back-commit-rejected', r.stdout.slice(0, 400) + r.stderr)
  assert.equal(r.run.committed, false)
  assert.equal(r.run.verification.ok, true, 'the pre-commit verification passed: this is exactly the case a verification-only exit code would call a success')
  assert.equal(r.run.rollbackCheck.ok, true)
  assert.equal(r.code, 1)
  assert.match(r.stderr, /rejected COMMIT/)
  assert.equal(await importedRows(db), 0); assert.deepEqual(await importEvents(db), [])
  await settled(db)
})

test('the command: a rejected COMMIT whose rollback is not proved clean exits 5, not 1', async () => {
  const db = await buildV2Target()
  await db.exec(REJECT_AT_COMMIT)
  // After the rejection, something left rows behind on the target (as a rollback that did not complete would): seen by the new session.
  let sessions = 0, leftBehind = false
  const openSession = () => {
    const s = pgliteSession(db)
    if (++sessions < 2) return s
    return { ...s, query: async (sql) => { if (!leftBehind) { leftBehind = true; await db.exec("insert into public.venues (name, city) values ('left', 'behind')") } return s.query(sql) } }
  }
  const r = await command('load', db, { openSession })
  assert.equal(r.run?.status, 'rollback-not-clean', r.stdout.slice(0, 300) + r.stderr)
  assert.equal(r.code, 5)
  await settled(db)
})

test('the command: successful commit exits 0, dry run exits 0 and leaves nothing, dry run with failed verification exits 1', async () => {
  const db = await buildV2Target()
  const dry = await command('dry-run', db)
  assert.equal(dry.run?.status, 'dry-run-ok-rolled-back'); assert.equal(dry.code, 0)
  assert.equal(await importedRows(db), 0)
  const damaged = await command('dry-run', db, { runOptions: { beforeVerify: (e) => e.exec('delete from public.rsvps where id = (select id from public.rsvps order by id limit 1);') } })
  assert.equal(damaged.run?.status, 'dry-run-verification-failed-rolled-back'); assert.equal(damaged.code, 1)
  const load = await command('load', db)
  assert.equal(load.run?.status, 'committed-verified', load.stdout.slice(0, 300) + load.stderr); assert.equal(load.code, 0)
  assert.equal(load.run.postCommitVerification.ok, true)
  assert.equal(await count(db, 'public.shows'), 4)
  await settled(db)
})

test('the command: interruptions map to 1 (proved clean), 6 (not established), 0 (commit recovered and verified), 4 (committed, verification error)', async () => {
  const run = async (fault, options = {}) => {
    const db = await buildV2Target()
    const driver = faultyDriver(db, fault)
    const r = await command('load', db, { openSession: driver.open, ...options })
    await settled(db)
    return r
  }
  const commitLost = ({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-applied' : undefined)
  const lost = await run(({ sql }) => (/^set local lock_timeout/.test(sql) ? 'die-before' : undefined))
  assert.equal(lost.run?.status, 'interrupted-rolled-back'); assert.equal(lost.code, 1)
  const recovered = await run(commitLost)
  assert.equal(recovered.run?.status, 'committed-verified'); assert.equal(recovered.code, 0)
  assert.equal(recovered.run.commitConfirmation, 'recovered-after-connection-loss')
  const uncertain = await run(commitLost, { backendEnded: async () => false })
  assert.equal(uncertain.run?.status, 'COMMIT-OUTCOME-UNCERTAIN'); assert.equal(uncertain.code, 6)
  let failing = false
  const verifyError = await run(({ session, kind, sql }) => {
    if (/^commit;/.test(sql)) failing = true
    return failing && session >= 2 && kind === 'query' && /pg_trigger|count\(\*\)/.test(sql) ? 'die-before' : undefined
  })
  assert.equal(verifyError.run?.status, 'COMMITTED-POST-COMMIT-VERIFICATION-ERROR'); assert.equal(verifyError.code, 4)
})

// ---- 2. The rollback baseline -----------------------------------------------------------------------------------------------

test('an interrupted COMMIT that did not happen is compared with the captured baseline: a changed trigger state is not called a restored target', async () => {
  const db = await buildV2Target()
  const driver = faultyDriver(db, ({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-not-applied' : undefined))
  // While the interrupted run is being settled (after the server rolled it back), something outside it changes a trigger on an imported table.
  // The empty-table and no-event checks alone would call that a clean rollback; only the pre-import baseline notices.
  const ex = await pgliteExecutor(db, 'pglite', { openSession: driver.open, backendEnded: async () => { await db.exec('alter table public.shows disable trigger audit_write'); return true } })
  const r = await runLoad(built, ex, { mode: 'commit', settle: { attempts: 3, waitMs: 1 } })
  assert.equal(r.interruption.state.committed, false, 'the commit did not happen')
  assert.equal(r.rollbackCheck.baselineCompared, true, 'the baseline was passed on and used')
  assert.equal(r.rollbackCheck.triggersChanged > 0, true)
  assert.equal(r.status, 'rollback-not-clean'); assert.equal(r.retryAllowed, false)
  assert.equal(exitForLoad('load', r).code, EXIT.ROLLBACK_NOT_CLEAN)
  await settled(db)
})

test('an interrupted COMMIT that did not happen on an unchanged target reports a rollback that was compared with the baseline', async () => {
  const db = await buildV2Target()
  const driver = faultyDriver(db, ({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-not-applied' : undefined))
  const r = await runLoad(built, await pgliteExecutor(db, 'pglite', { openSession: driver.open }), { mode: 'commit', settle: { attempts: 3, waitMs: 1 } })
  assert.equal(r.status, 'interrupted-rolled-back')
  assert.equal(r.rollbackCheck.baselineCompared, true)
  assert.equal(r.rollbackCheck.ok, true)
  await settled(db)
})

// ---- 3. Attempt-level attribution -------------------------------------------------------------------------------------------

test('each attempt has its own audit label; the script digest identifies the load content and does not change with the attempt', async () => {
  const a = buildLoadScript(built.plan, { label: 'v1-import L', attemptLabel: 'v1-import L attempt A' })
  const b = buildLoadScript(built.plan, { label: 'v1-import L', attemptLabel: 'v1-import L attempt B' })
  const plain = buildLoadScript(built.plan, { label: 'v1-import L' })
  assert.equal(a.digest, b.digest); assert.equal(a.digest, plain.digest)
  assert.notEqual(a.sql, b.sql)
  assert.match(a.sql, /audit_begin_import\('v1-import L attempt A'\)/)
  assert.equal(plain.sql.replace("'v1-import L'", "'v1-import L attempt A'"), a.sql, 'the attempt label is the only difference')
  // Through the pipeline: two rollback runs of the same plan report the same script digest and different labels.
  const db = await buildV2Target()
  const one = await runLoad(built, await pgliteExecutor(db), { mode: 'rollback', attemptId: 'attempt-1' })
  const two = await runLoad(built, await pgliteExecutor(db), { mode: 'rollback', attemptId: 'attempt-2' })
  assert.equal(one.scriptDigest, two.scriptDigest)
  assert.notEqual(one.attempt.label, two.attempt.label)
  assert.equal(one.attempt.contentLabel, two.attempt.contentLabel)
  assert.match(one.attempt.label, /^v1-import v1-import\/\S+ snapshot [0-9a-f]{12} plan [0-9a-f]{12} attempt attempt-1$/)
  // The committed event carries the attempt label.
  const done = await runLoad(built, await pgliteExecutor(db), { mode: 'commit', attemptId: 'attempt-3' })
  assert.equal(done.status, 'committed-verified')
  assert.deepEqual(await importEvents(db), [done.attempt.label])
  await settled(db)
})

test('an interrupted importer is not credited with the commit of another importer of the identical plan', async () => {
  const db = await buildV2Target()
  // Importer A loses its connection while COMMIT is awaiting confirmation, and the server did NOT commit it. Before A can settle (while it waits for its old backend to end),
  // importer B, running the identical plan, takes the lock and commits. B's audit event carries the SAME pipeline, snapshot and plan label.
  let b = null
  const driver = faultyDriver(db, ({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-not-applied' : undefined))
  const exA = await pgliteExecutor(db, 'pglite', {
    openSession: driver.open,
    backendEnded: async () => { b ??= await runLoad(built, await pgliteExecutor(db), { mode: 'commit', attemptId: 'importer-B' }); return true },
  })
  const a = await runLoad(built, exA, { mode: 'commit', attemptId: 'importer-A', settle: { attempts: 3, waitMs: 1 } })
  assert.equal(b.status, 'committed-verified', 'importer B committed')
  assert.equal(b.attempt.contentLabel, a.attempt.contentLabel, 'the two importers share the content label, as before this correction')
  assert.notEqual(a.attempt.label, b.attempt.label)
  assert.equal(a.interruption.state.established, true)
  assert.equal(a.interruption.state.committed, false, 'the event found belongs to B: A is not credited with it')
  assert.notEqual(a.status, 'committed-verified'); assert.notEqual(a.committed, true); assert.notEqual(a.commitConfirmation, 'recovered-after-connection-loss')
  // B's data is on the target, so A cannot call the target unchanged: it fails closed, and the evidence shows another import event is present.
  assert.equal(a.status, 'rollback-not-clean'); assert.equal(a.retryAllowed, false)
  assert.equal(a.rollbackCheck.importEvents, 1); assert.equal(a.rollbackCheck.ownImportEvents, 0)
  assert.equal(exitForLoad('load', a).code, EXIT.ROLLBACK_NOT_CLEAN)
  assert.deepEqual(await importEvents(db), [b.attempt.label])
  await settled(db)
})

test('the same scenario with the commit applied: A recognises its own event, and only its own', async () => {
  const db = await buildV2Target()
  const driver = faultyDriver(db, ({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-applied' : undefined))
  const a = await runLoad(built, await pgliteExecutor(db, 'pglite', { openSession: driver.open }), { mode: 'commit', attemptId: 'importer-A', settle: { attempts: 3, waitMs: 1 } })
  assert.equal(a.status, 'committed-verified'); assert.equal(a.commitConfirmation, 'recovered-after-connection-loss')
  assert.deepEqual(await importEvents(db), [a.attempt.label])
  await settled(db)
})

test('lost before COMMIT while another importer of the same plan commits: not reported as unexpectedly committed by this run, and not a retryable rollback', async () => {
  const db = await buildV2Target()
  let b = null
  const driver = faultyDriver(db, ({ sql, afterBody }) => (afterBody && /summary ->> 'label' =/.test(sql) ? 'die-after' : undefined))
  const exA = await pgliteExecutor(db, 'pglite', { openSession: driver.open, backendEnded: async () => { b ??= await runLoad(built, await pgliteExecutor(db), { mode: 'commit', attemptId: 'importer-B' }); return true } })
  const a = await runLoad(built, exA, { mode: 'commit', attemptId: 'importer-A', settle: { attempts: 3, waitMs: 1 } })
  assert.equal(b.status, 'committed-verified')
  assert.notEqual(a.status, 'COMMITTED-UNEXPECTEDLY', 'B\'s event is not A\'s')
  assert.equal(a.retryAllowed, false); assert.notEqual(a.committed, true)
  assert.notEqual(exitForLoad('load', a).code, 0)
  await settled(db)
})

// ---- 4. A generic failure and its rollback check ---------------------------------------------------------------------------

test('the command: an unexpected failure with a proved clean rollback is an ordinary failure (exit 1); the class only is printed', async () => {
  const db = await buildV2Target()
  const r = await command('load', db, { runOptions: { beforeVerify: () => { throw new Error('boom with a private name: Alex') } } })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /unexpected failure \(Error\)/)
  assert.equal(r.stderr.includes('Alex'), false); assert.equal((r.stdout + r.stderr).includes('boom'), false)
  assert.equal(await importedRows(db), 0)
  await settled(db)
})

test('the command: an unexpected failure whose rollback left state behind exits 5 with the investigation warning', async () => {
  const db = await buildV2Target()
  // A session that does not really roll back: the rows stay in the open transaction, visible to the next session.
  const leaky = () => { const s = pgliteSession(db); return { ...s, run: async (script) => (script === 'rollback;' ? [] : s.run(script)) } }
  try {
    const r = await command('load', db, { openSession: leaky, runOptions: { beforeVerify: () => { throw new Error('boom') } } })
    assert.equal(r.code, 5, r.stderr)
    assert.match(r.stderr, /rollback left state behind/i)
    assert.match(r.stderr, /unexpected failure/)
  } finally { await db.exec('rollback').catch(() => {}); await settled(db) }
})

test('the command: an unexpected failure whose rollback check could not be completed exits 6, not 1', async () => {
  const db = await buildV2Target()
  let failing = false
  // After the failure, every later session is gone: the rollback state cannot be established.
  const driver = faultyDriver(db, ({ session }) => (failing && session >= 2 ? 'die-before' : undefined))
  const r = await command('load', db, { openSession: driver.open, runOptions: { beforeVerify: () => { failing = true; throw new Error('boom') } } })
  assert.equal(r.code, 6, r.stderr)
  assert.match(r.stderr, /could not be completed/)
  assert.match(r.stderr, /Do NOT retry/)
  await settled(db)
})

test('a stop before any write on a target that is not empty is a refusal (exit 2), not a rollback failure', async () => {
  const db = await buildV2Target()
  // Another importer commits between this one's outer check and its transaction (the race the in-transaction re-check exists for).
  const first = await runLoad(built, await pgliteExecutor(db), { mode: 'commit', attemptId: 'first' })
  assert.equal(first.status, 'committed-verified')
  const stopped = await runLoad(built, await pgliteExecutor(db), { mode: 'commit', beforeTransaction: null }).catch((e) => e)
  assert.equal(stopped.stage, 'preflight') // the outer check refuses it
  // The inner re-check: empty at the outer check, taken by another importer in between.
  const db2 = await buildV2Target()
  const ex = await pgliteExecutor(db2)
  const err = await runLoad(built, ex, { mode: 'commit', beforeTransaction: async () => { await runLoad(built, await pgliteExecutor(db2), { mode: 'commit', attemptId: 'rival' }) } }).catch((e) => e)
  assert.equal(err.stage, 'preflight-in-transaction')
  assert.equal(err.rollbackCheck.ok, true, JSON.stringify(err.rollbackCheck)); assert.equal(err.rollbackCheck.scope, 'before-any-write')
  assert.equal(exitForFailure(err), null, 'the stop is reported as a stop (exit 2)')
  await settled(db); await settled(db2)
})

// ---- 1c. A known outcome survives a failure of the output, the evidence file or the cleanup that follows it -------------------

/** Like command(), with control of the output stream, the evidence directory and the executor's close(). */
async function commandWith(name, db, { log = (s) => s, out = null, closeFails = false } = {}) {
  const lines = [], err = []
  const code = await runCli([name, '--snapshot', snapshotDir, '--target', 'pglite:memory', ...(name === 'load' ? ['--commit'] : []), ...(out ? ['--out', out] : [])], {
    repoRoot: repo,
    open: async () => { const ex = await pgliteExecutor(db, 'pglite'); return closeFails ? { ...ex, close: async () => { await ex.close(); throw new Error('close failed with a private name: Alex') } } : ex },
    io: { log: (s) => { log(s); lines.push(String(s)) }, error: (s) => err.push(String(s)) },
    runOptions: { settle: { attempts: 3, waitMs: 1 } },
  })
  return { code, stdout: lines.join('\n'), stderr: err.join('\n') }
}

test('the evidence-failure mapping keeps every established code and only downgrades a success', () => {
  assert.equal(EXIT.EVIDENCE_FAILED, 7)
  assert.equal(exitAfterEvidenceFailure({ code: 0 }).code, 7)
  for (const code of [1, 4, 5, 6]) assert.equal(exitAfterEvidenceFailure({ code }).code, code)
  assert.equal(exitAfterEvidenceFailure(undefined).code, EXIT.STATE_NOT_ESTABLISHED)
  assert.equal(exitAfterEvidenceFailure({ code: 'x' }).code, EXIT.STATE_NOT_ESTABLISHED)
})

test('the command: a committed, verified load whose evidence output fails is still reported as committed (exit 7, never 1)', async () => {
  const db = await buildV2Target()
  const r = await commandWith('load', db, { log: () => { throw new Error('EPIPE with a private name: Alex') } })
  assert.equal(r.code, 7, r.stderr)
  assert.equal(await count(db, 'public.shows'), 4, 'the import is committed')
  assert.equal((await importEvents(db)).length, 1)
  assert.match(r.stderr, /evidence could not be output or written/); assert.doesNotMatch(r.stderr, /Alex|ERROR: unexpected/)
  await settled(db)
})

test('the command: an evidence file that cannot be written after COMMIT keeps the outcome (exit 7), and a dry run that failed verification keeps exit 1', async () => {
  const db = await buildV2Target()
  const blocked = join(work, 'not-a-directory'); writeFileSync(blocked, 'x') // mkdir below this path fails
  const r = await commandWith('load', db, { out: join(blocked, 'evidence') })
  assert.equal(r.code, 7, r.stderr); assert.equal(await count(db, 'public.shows'), 4)
  assert.match(r.stdout, /committed-verified/, 'the evidence was printed before the file write failed')
  const db2 = await buildV2Target()
  const dry = await runCli(['dry-run', '--snapshot', snapshotDir, '--target', 'pglite:memory', '--out', join(blocked, 'evidence')], {
    repoRoot: repo, open: async () => pgliteExecutor(db2, 'pglite'), io: { log: () => {}, error: () => {} },
    runOptions: { settle: { attempts: 3, waitMs: 1 }, beforeVerify: (e) => e.exec('delete from public.rsvps where id = (select id from public.rsvps order by id limit 1);') },
  })
  assert.equal(dry, 1, 'a clean rollback stays exit 1 when the evidence also fails')
  assert.equal(await importedRows(db2), 0)
  await settled(db); await settled(db2)
})

test('the command: a close() that fails after a verified COMMIT does not change the exit code', async () => {
  const db = await buildV2Target()
  const r = await commandWith('load', db, { closeFails: true })
  assert.equal(r.code, 0, r.stderr); assert.equal(await count(db, 'public.shows'), 4)
  assert.doesNotMatch(r.stderr + r.stdout, /Alex/)
  await settled(db)
})

test.after(() => rmSync(work, { recursive: true, force: true }))
