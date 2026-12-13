// The remote door of the importer (Bundle 4, WP-10): a persistent psql session over TCP with explicitly supplied credentials, the
// same session semantics as the Docker door (executors.mjs), a mandatory identity check bound to the transaction's own session, and
// a refusal that cannot be configured away while PRODUCTION_EXECUTOR_ENABLED is false.
//
// The isolated command line never reaches this: parseTarget still refuses every address, and run-cli.mjs never imports this module. Its one
// caller is the separate production command (production-cli.mjs, AB-2), and its activation is a reviewed source change (production-authorization.mjs). Local tests drive it over the loopback
// interface of an isolated PostgreSQL 17 stack with `rehearsalLoopback: true`, which is honoured for loopback hosts only.
import { createSessionExecutor, startPsqlSession, TargetRefused, SessionLost, dockerBackendEnded } from './executors.mjs'
import { PRODUCTION_EXECUTOR_ENABLED, ProductionRefused, evaluateAuthorization, isLoopbackHost, projectRefFromConnection, projectRefHash, PRODUCTION_PIN_VARIABLE, switchOpen, preflightViolations, targetAuthorizationViolations, runAuthorizationViolations, validityViolations } from './production-authorization.mjs'

export class SessionBindingBroken extends Error {
  constructor() { super('The transaction is not running in the session that was identity-verified; it was rolled back and nothing was written.'); this.name = 'SessionBindingBroken' }
}

const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|::1)$/
const USER = /^[A-Za-z0-9_.-]{1,63}$/
const DB = /^[A-Za-z0-9_-]{1,63}$/
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,63}$/

/** Validates and normalizes a connection description. No URL form exists: parts only, so nothing can smuggle a parameter in. */
export function parseConnection(c) {
  if (!c || typeof c !== 'object') throw new TargetRefused('A connection description is required.')
  const port = Number(c.port ?? 5432)
  if (!HOST.test(String(c.host ?? ''))) throw new TargetRefused('The host is not an acceptable host name.')
  if (!USER.test(String(c.user ?? '')) || !DB.test(String(c.database ?? ''))) throw new TargetRefused('The user or database name is not acceptable.')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TargetRefused('The port is not acceptable.')
  if (!ENV_NAME.test(String(c.passwordVariable ?? ''))) throw new TargetRefused('The password must come from a named environment variable (UPPER_CASE).')
  // Session-mode only (BD-11). The transaction-mode pooler (port 6543 on the Supabase pooler) hands each statement or transaction to any backend, which would
  // break the guarantee that verification and writes share one session. A pooler host is accepted only on the session-mode port.
  if (port === 6543) throw new TargetRefused('Port 6543 is the transaction-mode pooler; the importer needs a session-mode or direct connection.')
  if (/\.pooler\.supabase\.com$/i.test(String(c.host)) && port !== 5432) throw new TargetRefused('A pooler connection must use the session-mode port (5432).')
  const sslMode = c.sslMode ?? 'verify-full'
  // Authenticated TLS: verify-full checks the certificate chain against an explicit root certificate AND the host name. A remote host needs the root named
  // (a file path, or the literal `system` for the platform trust store); loopback rehearsals are the only exception.
  if (!isLoopbackHost(c.host) && sslMode === 'verify-full' && !/^(system|[^\0\r\n]{1,300})$/.test(String(c.sslRootCert ?? ''))) throw new TargetRefused('A remote connection needs sslRootCert (a file path, or system) for certificate verification.')
  return { host: String(c.host), port, user: String(c.user), database: String(c.database), passwordVariable: c.passwordVariable, sslMode, sslRootCert: c.sslRootCert ?? null }
}

/** What a connection may be, given whether the source-level switch is open. Pure; the switch itself is decided in assertRemoteAllowed. */
export function connectionModeFor(conn, { switchOn, rehearsalLoopback = false }) {
  if (rehearsalLoopback === true && isLoopbackHost(conn.host)) return 'loopback-rehearsal'
  if (switchOn !== true) throw new TargetRefused('The remote executor is disabled. A non-local target needs the owner-approved activation of the production executor (WP-10).')
  if (conn.sslMode !== 'verify-full') throw new TargetRefused('A remote connection requires sslmode verify-full.')
  return 'verify-full'
}

/**
 * The one place the remote door decides whether a session may be opened at all. Only the constant PRODUCTION_EXECUTOR_ENABLED opens a
 * non-loopback host: there is no `enabled` argument to pass, and the loopback rehearsal flag is honoured for loopback addresses only.
 */
export function assertRemoteAllowed(conn, { rehearsalLoopback = false } = {}) {
  return connectionModeFor(conn, { switchOn: PRODUCTION_EXECUTOR_ENABLED, rehearsalLoopback })
}

/** psql arguments and a minimal, explicit environment: nothing is inherited, so no PG* variable of the caller can redirect the session. */
export function remoteCommandLine(conn, { password, baseEnv = process.env, mode }) {
  const args = ['-h', conn.host, '-p', String(conn.port), '-U', conn.user, '-d', conn.database, '-X', '-q', '-At', '-w']
  const env = { PGPASSWORD: password, PGSSLMODE: mode === 'verify-full' ? 'verify-full' : 'disable', PGCONNECT_TIMEOUT: '15', PGAPPNAME: 'show-tracker-v1-import',
    PGOPTIONS: '-c lock_timeout=15s -c statement_timeout=600000 -c idle_in_transaction_session_timeout=900000' }
  if (mode === 'verify-full' && conn.sslRootCert) env.PGSSLROOTCERT = conn.sslRootCert
  for (const k of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE']) if (baseEnv[k] !== undefined) env[k] = baseEnv[k]
  return { args, env }
}

/**
 * An executor over a remote PostgreSQL. `env` is where the password variable is read (the caller's environment); the value is passed
 * to the psql child only and never stored on the executor, printed or put in an error.
 */
export function remoteExecutor(connection, { rehearsalLoopback = false, env = process.env, psqlCommand = 'psql', spawnFn } = {}) {
  const conn = parseConnection(connection)
  const mode = assertRemoteAllowed(conn, { rehearsalLoopback })
  if (!env[conn.passwordVariable]) throw new TargetRefused(`The environment variable ${conn.passwordVariable} is not set.`)
  const executor = createSessionExecutor({
    kind: 'remote', id: `remote:${projectRefHash(`${conn.host}:${conn.port}/${conn.database}`).slice(0, 12)}`, acceptedMajors: [17],
    beforeOpen: () => { assertRemoteAllowed(conn, { rehearsalLoopback }) },
    openSession: () => {
      const { args, env: childEnv } = remoteCommandLine(conn, { password: env[conn.passwordVariable], mode })
      return startPsqlSession(psqlCommand, args, { env: childEnv, ...(spawnFn ? { spawnFn } : {}) })
    },
    backendEnded: dockerBackendEnded,
  })
  return Object.assign(executor, { connectionMode: mode, describe: () => ({ host: conn.host, port: conn.port, database: conn.database, mode }) })
}

/**
 * Pins the executor's one session: its backend id and start time, read in that session. The same probe the executor runs at BEGIN
 * (executors.mjs), so the two strings are comparable verbatim.
 */
export async function bindSession(executor) {
  const lines = await executor.exec("select pg_backend_pid()::text || '|' || coalesce((select backend_start::text from pg_stat_activity where pid = pg_backend_pid()), '');")
  const [pid, backendStart = ''] = String(lines.at(-1) ?? '').split('|')
  if (!/^\d+$/.test(pid)) throw new SessionLost('The session could not be identified.')
  return { pid: Number(pid), backendStart }
}

/**
 * The verification and the writes are one session: a transaction begun on this executor must be in the session that was identity-verified.
 * If it is not (the session was replaced), the transaction is rolled back before anything runs. Read-only transactions are not bound (see below).
 */
export function withSessionBinding(executor, binding) {
  return Object.assign(Object.create(executor), {
    async beginTransaction(options) {
      // Only a WRITING transaction is bound. The independent read-only checks (the rollback check, the post-commit verification) must run in
      // their own new session, by design; they cannot write. A second writing transaction after the session was replaced is refused here.
      if (options?.readOnly) return executor.beginTransaction(options)
      await executor.beginTransaction(options)
      const info = executor.transactionInfo()
      if (!info || info.pid !== binding.pid || info.backendStart !== binding.backendStart) {
        await executor.rollbackTransaction()
        throw new SessionBindingBroken()
      }
    },
    binding: () => ({ ...binding }),
  })
}

/**
 * The production door. Order matters and is part of the safety design:
 *   1. refuse while the source-level switch is closed, before anything is read or opened (no password read, no process started). A caller's
 *      `enabled` is honoured ONLY for a loopback host in a declared rehearsal; for any other host the constant decides, so no argument opens it;
 *   2. refuse what the record, the clock, the owner's pin and the connection ADDRESS already show (V1, development, an unrecognised or
 *      different project, an expired or malformed record) before any connection exists;
 *   3. open ONE session, bind it, observe the target through it, and evaluate the record against what was observed;
 *   4. return an executor that is bound to that session AND to this authorization: it writes nothing until `authorizeRun` has checked the run's
 *      actual mode, snapshot, plan and (for a commit) dry-run evidence; at every writing boundary it re-checks the record's validity and the
 *      target; a dry-run authorization can never commit.
 * `observe(executor)` reads the TARGET facts through that same executor (marker, migration history, application schema digest, session persistence);
 * the run's own facts arrive from the importer through `authorizeRun`, never from the caller of the door.
 */
export async function openProductionExecutor({ authorization, connection, observe, dryRunEvidence = null, env = process.env, now = () => new Date(), enabled = false, rehearsalLoopback = false, psqlCommand, spawnFn, deriveProjectHash }) {
  const conn = parseConnection(connection)
  if (!switchOpen({ enabled, rehearsalLoopback, host: conn.host })) throw new ProductionRefused([{ rule: 'executor_disabled' }])
  const loopback = rehearsalLoopback === true && isLoopbackHost(conn.host)
  const clock = typeof now === 'function' ? now : () => (now instanceof Date ? now : new Date())
  const pinEnv = { [PRODUCTION_PIN_VARIABLE]: env[PRODUCTION_PIN_VARIABLE] }
  // What was approved is fixed now: a caller that keeps a reference cannot widen the window or change a digest afterwards.
  const approved = deepFreeze(structuredClone(authorization))
  // The address names a project (or does not); a loopback rehearsal may name one itself. Everything the record and the address already settle is
  // settled here, before the password variable is read and before any process exists.
  const projectHash = loopback && deriveProjectHash ? deriveProjectHash(conn) : (() => { const ref = projectRefFromConnection(conn); return ref ? projectRefHash(ref) : null })()
  const early = preflightViolations(approved, { connectionProjectRefSha256: projectHash, env: pinEnv, now: clock() })
  if (early.length) throw new ProductionRefused(early)

  const executor = remoteExecutor(connection, { rehearsalLoopback: loopback, env, ...(psqlCommand ? { psqlCommand } : {}), ...(spawnFn ? { spawnFn } : {}) })
  try {
    const binding = await bindSession(executor)
    const seen = await observe(executor)
    const sslMode = executor.connectionMode
    const first = targetAuthorizationViolations(approved, { ...seen, connectionProjectRefSha256: projectHash, sslMode }, { now: clock(), env: pinEnv, allowLoopbackRehearsal: loopback })
    if (first.length) throw new ProductionRefused(first)
    return authorizedExecutor(executor, binding, { approved, observe, projectHash, sslMode, pinEnv, clock, loopback, dryRunEvidence, stillOpen: () => switchOpen({ enabled, rehearsalLoopback, host: conn.host }) })
  } catch (error) {
    try { await executor.close() } catch { /* nothing more to do */ }
    throw error
  }
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const v of Object.values(value)) deepFreeze(v) }
  return value
}

/**
 * The executor handed to the importer. On top of the session binding:
 *   - `authorizeRun` (called by runLoad before anything is read or written) checks the ACTUAL run against the record: the mode (the importer's
 *     "rollback" is a dry run), the snapshot fingerprint, the plan digest and, for a commit, the dry-run evidence. A writing transaction cannot
 *     begin before it has passed;
 *   - at BEGIN of a writing transaction the record's validity (switch, time window) is checked again, the session binding is verified, and the target
 *     is observed again INSIDE the transaction and compared with the record: marker, application schema and migration history must still be what the
 *     owner approved (rule target_changed);
 *   - COMMIT is refused unless the authorized run is a commit under a commit authorization, and the window is still open. A dry-run authorization
 *     therefore cannot commit, whatever calls it. The importer's own rollback path then ends the transaction.
 * Read-only transactions (the independent checks) are not writes and are not held to this.
 * Exported for the library tests, which drive it over scripted sessions; nothing on the command line imports this module. `stillOpen` is the
 * door's own switch check, passed in by the door.
 */
export function authorizedExecutor(executor, binding, { approved, observe, projectHash, sslMode, pinEnv, clock, loopback, dryRunEvidence, stillOpen }) {
  const bound = withSessionBinding(executor, binding)
  let run = null
  const lapsed = () => [...(stillOpen() ? [] : [{ rule: 'executor_disabled' }]), ...validityViolations(approved, clock())]
  return Object.assign(Object.create(bound), {
    async authorizeRun(facts) {
      const mode = facts?.mode === 'commit' ? 'commit' : facts?.mode === 'rollback' ? 'dry-run' : null
      if (!mode) throw new ProductionRefused([{ rule: 'run_mode_unknown' }])
      const violations = [...lapsed(), ...runAuthorizationViolations(approved, { mode, snapshotFingerprint: facts.snapshotFingerprint, planDigest: facts.planDigest, dryRunEvidence }, { now: clock() })]
      const unique = violations.filter((v, i) => violations.findIndex((x) => x.rule === v.rule) === i)
      if (unique.length) throw new ProductionRefused(unique)
      run = { mode }
    },
    async beginTransaction(options) {
      if (options?.readOnly) return bound.beginTransaction(options)
      if (!run) throw new ProductionRefused([{ rule: 'run_not_authorized' }])
      const gone = lapsed()
      if (gone.length) throw new ProductionRefused([{ rule: 'authorization_lapsed' }, ...gone])
      await bound.beginTransaction(options) // verifies the session binding, rolls back on a mismatch
      try {
        const seen = await observe(executor)
        const again = targetAuthorizationViolations(approved, { ...seen, connectionProjectRefSha256: projectHash, sslMode }, { now: clock(), env: pinEnv, allowLoopbackRehearsal: loopback })
        if (again.length) throw new ProductionRefused([{ rule: 'target_changed' }, ...again])
      } catch (error) {
        await executor.rollbackTransaction().catch(() => 'session-lost')
        throw error
      }
    },
    async commitTransaction() {
      if (!run || run.mode !== 'commit' || approved.mode !== 'commit') throw new ProductionRefused([{ rule: 'commit_not_authorized' }])
      const gone = lapsed()
      if (gone.length) throw new ProductionRefused([{ rule: 'authorization_lapsed' }, ...gone])
      return executor.commitTransaction()
    },
    authorizedMode: () => run?.mode ?? null,
  })
}

export { evaluateAuthorization }
