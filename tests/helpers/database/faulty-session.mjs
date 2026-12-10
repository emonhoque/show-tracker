// A session driver over PGlite that dies on cue and keeps a statement log (a stand-in for psql in the importer's interruption tests).
// The lifecycle code under test is the shared createSessionExecutor; only the session underneath is replaced.
import { pgliteSession, SessionLost } from '../../../scripts/lib/v1-import/executors.mjs'

/**
 * A session driver over PGlite that dies on cue and keeps a statement log.
 * fault({ n, sql, kind, session, afterBody }) returns undefined, 'die-before' (the statement never runs), 'die-after' (it runs, then
 * the session is gone), or for COMMIT 'lose-ack-applied' / 'lose-ack-not-applied' (the connection ends while waiting; the
 * server did or did not commit). A dying session rolls the open transaction back, as the server does for a lost client.
 */
export function faultyDriver(db, fault) {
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
