// Bundle 3: a transaction never continues through a replacement database session. The driver below stands in for psql: it kills
// the session on cue, exactly where the importer's own states are (before the load, after it, during verification, before
// COMMIT, while COMMIT awaits confirmation, during the independent verification afterwards), and records every statement with
// the session that ran it. The lifecycle code under test is the shared createSessionExecutor, the same code the Docker executor
// uses; the PostgreSQL 17 reproduction with real backends is tests/local-auth/import-session-loss.mjs (manual, needs a stack).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { writeSyntheticSnapshot } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { buildPlan, runLoad } from '../../scripts/lib/v1-import/index.mjs'
import { pgliteExecutor, pgliteSession, SessionLost, CommitRejected, CommitOutcomeUncertain, ReconnectInTransaction } from '../../scripts/lib/v1-import/executors.mjs'
import { GUARDED_TABLES } from '../../scripts/lib/v1-import/load-script.mjs'

const work = mkdtempSync(join(tmpdir(), 'v1-session-test-'))
const built = buildPlan({ snapshotDir: writeSyntheticSnapshot(join(work, 'snap')) })
const count = async (db, table) => (await db.query(`select count(*)::int c from ${table}`)).rows[0].c
const importedRows = async (db) => { let n = 0; for (const t of GUARDED_TABLES) n += await count(db, `public.${t}`); return n }

/**
 * A session driver over PGlite that dies on cue and keeps a statement log.
 * fault({ n, sql, kind, session, afterBody }) returns undefined, 'die-before' (the statement never runs), 'die-after' (it runs, then
 * the session is gone), or for COMMIT 'lose-ack-applied' / 'lose-ack-not-applied' (the connection ends while waiting; the
 * server did or did not commit). A dying session rolls the open transaction back, as the server does for a lost client.
 */
function faultyDriver(db, fault) {
  const log = []
  let sessions = 0, afterBody = false, n = 0
  const open = () => {
    const id = ++sessions
    const inner = pgliteSession(db)
    let dead = false
    const lostError = () => new SessionLost('simulated connection loss')
    const die = async () => { dead = true; inner.close(); try { await db.exec('rollback') } catch { /* nothing open */ } }
    const guard = async (kind, sql, execute) => {
      if (dead) throw lostError()
      const event = { n: ++n, sql, kind, session: id, afterBody }
      const f = fault?.(event)
      log.push({ session: id, kind, sql: sql.slice(0, 80), fault: f ?? null })
      if (f === 'die-before') { await die(); throw lostError() }
      if (f === 'lose-ack-not-applied') { await die(); throw lostError() }
      if (f === 'lose-ack-applied') { await execute(); dead = true; inner.close(); throw lostError() }
      const result = await execute()
      if (/^-- Show Tracker V1 import body/.test(sql)) afterBody = true
      if (f === 'die-after') await die()
      return result
    }
    return {
      run: (script) => guard('run', script, () => inner.run(script)),
      query: (sql) => guard('query', sql, () => inner.query(sql)),
      alive: () => !dead && inner.alive(),
      close: () => { dead = true; inner.close() },
    }
  }
  return { open, log, sessions: () => sessions }
}

async function scenario(fault, options = {}, { backendEnded } = {}) {
  const db = await buildV2Target()
  const driver = faultyDriver(db, fault)
  const ex = await pgliteExecutor(db, 'pglite', { openSession: driver.open, ...(backendEnded ? { backendEnded } : {}) })
  const result = await runLoad(built, ex, { mode: 'commit', settle: { attempts: 3, waitMs: 1 }, ...options }).catch((e) => e)
  const done = async () => { await sleep(300); await db.close() }
  return { db, ex, driver, result, done }
}
// After a lost session, nothing may have been written by any session other than the one that opened the transaction.
const writesAfterLoss = (driver, lostSession) => driver.log.filter((l) => l.session > lostSession && !/^\s*(select|set timezone)/i.test(l.sql) && !/^select/i.test(l.sql.trim()))

test('session lost before anything is loaded: rolled back, proved pristine on a new session, retry allowed', async () => {
  const { db, driver, result, done } = await scenario(({ sql }) => (/^set local lock_timeout/.test(sql) ? 'die-before' : undefined))
  assert.equal(result.status, 'interrupted-rolled-back', String(result.stack ?? JSON.stringify(result.interruption)))
  assert.equal(result.committed, false); assert.equal(result.retryAllowed, true)
  assert.equal(result.interruption.stage, 'guard')
  assert.equal(await importedRows(db), 0)
  assert.deepEqual(writesAfterLoss(driver, 1), [], 'a replacement session ran a non-read statement')
  await done()
})

test('session lost right after the rows were inserted, before verification: nothing remains, the next statement never runs elsewhere', async () => {
  const { db, driver, result, done } = await scenario(({ sql, session }) => (session === 1 && /^-- Show Tracker V1 import body/.test(sql) ? 'die-after' : undefined))
  assert.equal(result.status, 'interrupted-rolled-back', String(result.stack ?? JSON.stringify(result.interruption)))
  assert.equal(result.committed, false)
  assert.equal(await importedRows(db), 0, 'the lost transaction left rows behind')
  assert.equal(await count(db, 'private.audit_events'), 0, 'the import audit event survived the lost session')
  assert.deepEqual(writesAfterLoss(driver, 1), [])
  assert.ok(driver.sessions() >= 2, 'the outcome is read on an explicitly opened new session')
  await done()
})

test('session lost in the middle of the mandatory verification: rolled back and reported as interrupted, never as a pass', async () => {
  let seen = 0
  const { db, driver, result, done } = await scenario(({ kind, afterBody, session }) => (session === 1 && afterBody && kind === 'query' && ++seen === 6 ? 'die-after' : undefined))
  assert.equal(result.status, 'interrupted-rolled-back', String(result.stack ?? JSON.stringify(result.interruption)))
  assert.equal(result.interruption.stage, 'verification')
  assert.equal(await importedRows(db), 0)
  assert.deepEqual(writesAfterLoss(driver, 1), [])
  await done()
})

test('session lost after verification and before COMMIT is sent: the server rolled it back; COMMIT never ran anywhere', async () => {
  const { db, driver, result, done } = await scenario(({ sql, afterBody, session }) => (session === 1 && afterBody && /summary ->> 'label' =/.test(sql) ? 'die-after' : undefined))
  assert.equal(result.status, 'interrupted-rolled-back', String(result.stack ?? JSON.stringify(result.interruption)))
  assert.equal(result.interruption.stage, 'commit', 'found dead at the moment COMMIT was to be sent')
  assert.equal(result.interruption.session, 'lost-before-commit')
  assert.equal(await importedRows(db), 0)
  assert.ok(!driver.log.some((l) => /^commit;/.test(l.sql)), 'COMMIT was sent although the session was gone')
  await done()
})

test('connection lost while awaiting COMMIT, commit applied: established from the database, then verified independently, not called a rollback', async () => {
  const { db, result, done } = await scenario(({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-applied' : undefined))
  assert.equal(result.status, 'committed-verified', String(result.stack ?? JSON.stringify(result.interruption)))
  assert.equal(result.committed, true)
  assert.equal(result.commitConfirmation, 'recovered-after-connection-loss')
  assert.equal(result.interruption.state.committed, true)
  assert.equal(result.postCommit.ok, true)
  assert.equal(await count(db, 'public.shows'), 4)
  // And a rerun is refused: automatic retry cannot import twice.
  const again = await runLoad(built, await pgliteExecutor(db), { mode: 'commit' }).catch((e) => e)
  assert.equal(again.stage, 'preflight')
  await done()
})

test('connection lost while awaiting COMMIT, commit not applied: a confirmed rollback proved on a new session', async () => {
  const { db, result, done } = await scenario(({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-not-applied' : undefined))
  assert.equal(result.status, 'interrupted-rolled-back', String(result.stack ?? JSON.stringify(result.interruption)))
  assert.equal(result.committed, false)
  assert.equal(result.interruption.session, 'lost-awaiting-commit')
  assert.equal(result.interruption.state.committed, false)
  assert.equal(await importedRows(db), 0)
  await done()
})

test('connection lost while awaiting COMMIT and the old backend cannot be shown to have ended: uncertain, retry prohibited, nothing guessed', async () => {
  const { db, result, done } = await scenario(({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-applied' : undefined), {}, { backendEnded: async () => false })
  assert.equal(result.status, 'COMMIT-OUTCOME-UNCERTAIN')
  assert.equal(result.committed, null, 'an uncertain outcome is neither committed nor rolled back')
  assert.equal(result.retryAllowed, false)
  assert.equal(result.interruption.state.reason, 'old-backend-still-running')
  assert.equal(result.postCommit, null, 'no verification claim is made about an unestablished state')
  await done()
})

test('connection lost while awaiting COMMIT and the new session cannot be opened: uncertain, retry prohibited', async () => {
  let opened = 0
  const { result, done } = await scenario(({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-applied' : undefined), { settle: { attempts: 1, waitMs: 1 } }, {})
  // The second scenario variant: every later session is refused.
  const db = await buildV2Target()
  const driver = faultyDriver(db, ({ sql }) => (/^commit;/.test(sql) ? 'lose-ack-applied' : undefined))
  const ex = await pgliteExecutor(db, 'pglite', { openSession: () => { if (++opened > 1) throw new SessionLost('cannot connect'); return driver.open() } })
  const r = await runLoad(built, ex, { mode: 'commit', settle: { attempts: 1, waitMs: 1 } })
  assert.equal(r.status, 'COMMIT-OUTCOME-UNCERTAIN'); assert.equal(r.retryAllowed, false); assert.equal(r.interruption.state.reason, 'state-check-failed')
  assert.equal(result.status, 'committed-verified')
  await done(); await sleep(300); await db.close()
})

test('an exception during the independent post-commit verification is a committed import to investigate, not a generic failure', async () => {
  let failing = false
  const { db, result, done } = await scenario(({ session, kind, sql }) => {
    if (/^commit;/.test(sql)) failing = true
    return failing && session >= 2 && kind === 'query' && /pg_trigger|count\(\*\)/.test(sql) ? 'die-before' : undefined
  })
  assert.equal(result.status, 'COMMITTED-POST-COMMIT-VERIFICATION-ERROR', String(result.stack ?? result.status))
  assert.equal(result.committed, true)
  assert.equal(result.retryAllowed, false)
  assert.equal(result.postCommit.ok, false); assert.equal(result.postCommit.error, 'SessionLost')
  assert.equal(await count(db, 'public.shows'), 4, 'the commit stands')
  await done()
})

test('after an interrupted run that was proved clean, a retry on a new session succeeds', async () => {
  let armed = true
  const { db, ex, result, done } = await scenario(({ sql }) => (armed && /^set local lock_timeout/.test(sql) ? (armed = false, 'die-before') : undefined))
  assert.equal(result.status, 'interrupted-rolled-back')
  const retry = await runLoad(built, ex, { mode: 'commit' })
  assert.equal(retry.status, 'committed-verified')
  assert.equal(await count(db, 'public.shows'), 4)
  await done()
})

test('settling a lost transaction is explicit: discard, then reconnect, then a new session works', async () => {
  const db = await buildV2Target()
  const driver = faultyDriver(db, ({ sql }) => (/^select 1 as marker/.test(sql) ? 'die-before' : undefined))
  const ex = await pgliteExecutor(db, 'pglite', { openSession: driver.open })
  await ex.beginTransaction()
  await assert.rejects(ex.reconnect(), ReconnectInTransaction)
  await assert.rejects(ex.exec('select 1 as marker;'), SessionLost)
  // The transaction is lost: every further statement is refused, sends nothing, and no replacement session is opened.
  await assert.rejects(ex.exec("insert into public.venues (name, city) values ('x', 'y');"), (e) => e instanceof SessionLost && e.inTransaction === true)
  await assert.rejects(ex.query('select 1'), SessionLost)
  await assert.rejects(ex.reconnect(), ReconnectInTransaction, 'reconnect is refused until the lost transaction is settled')
  assert.equal(driver.sessions(), 1, 'a replacement session was opened inside a lost transaction')
  assert.equal(await count(db, 'public.venues'), 0)
  assert.equal(await ex.rollbackTransaction(), 'session-lost')
  assert.ok(ex.transactionInfo(), 'the lost transaction stays visible until it is settled explicitly')
  const info = ex.discardLostTransaction()
  assert.ok(info && Number.isInteger(info.pid))
  assert.equal(ex.transactionInfo(), null)
  // Outside a transaction a dead session is still not replaced behind the caller's back:
  await assert.rejects(ex.query('select 1'), (e) => e instanceof SessionLost && e.inTransaction === false)
  await ex.reconnect()
  assert.deepEqual((await ex.query('select 1 as one')).map((r) => r.one), [1])
  assert.equal(driver.sessions(), 2)
  await sleep(300); await db.close()
})

test('COMMIT outcomes: rejected by the server is a rollback; a lost connection is uncertain; both are distinct classes', async () => {
  const db = await buildV2Target()
  const make = (f) => pgliteExecutor(db, 'pglite', { openSession: faultyDriver(db, ({ sql }) => (/^commit;/.test(sql) ? f : undefined)).open })
  const lost = await make('lose-ack-not-applied')
  await lost.beginTransaction()
  await assert.rejects(lost.commitTransaction(), (e) => e instanceof CommitOutcomeUncertain && e instanceof SessionLost)
  const rejectedExec = await pgliteExecutor(db, 'pglite', { openSession: () => {
    const s = pgliteSession(db)
    return { ...s, run: async (sql) => { if (/^commit;/.test(sql)) { s.close(); throw Object.assign(new Error('server error at commit'), { sqlstate: '40001' }) } return s.run(sql) } }
  } })
  await rejectedExec.beginTransaction()
  await assert.rejects(rejectedExec.commitTransaction(), (e) => e instanceof CommitRejected && e.sqlstate === '40001')
  await sleep(300); await db.close()
})
