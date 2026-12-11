// The remote door of the importer (Bundle 4, WP-10): a persistent psql session over TCP with explicitly supplied credentials, the
// same session semantics as the Docker door (executors.mjs), a mandatory identity check bound to the transaction's own session, and
// a refusal that cannot be configured away while PRODUCTION_EXECUTOR_ENABLED is false.
//
// NOTHING REACHES THIS FROM THE COMMAND LINE. parseTarget still refuses every address; run-cli.mjs never imports this module. It is a
// library whose activation is a reviewed source change (production-authorization.mjs). Local tests drive it over the loopback
// interface of an isolated PostgreSQL 17 stack with `rehearsalLoopback: true`, which is honoured for loopback hosts only.
import { createSessionExecutor, startPsqlSession, TargetRefused, SessionLost, dockerBackendEnded } from './executors.mjs'
import { PRODUCTION_EXECUTOR_ENABLED, ProductionRefused, assertAuthorized, evaluateAuthorization, isLoopbackHost, projectRefFromConnection, projectRefHash, PRODUCTION_PIN_VARIABLE } from './production-authorization.mjs'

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

/** The one place the remote door decides whether a session may be opened at all. */
export function assertRemoteAllowed(conn, { enabled = PRODUCTION_EXECUTOR_ENABLED, rehearsalLoopback = false } = {}) {
  if (rehearsalLoopback === true && isLoopbackHost(conn.host)) return 'loopback-rehearsal'
  if (enabled !== true) throw new TargetRefused('The remote executor is disabled. A non-local target needs the owner-approved activation of the production executor (WP-10).')
  if (conn.sslMode !== 'verify-full') throw new TargetRefused('A remote connection requires sslmode verify-full.')
  return 'verify-full'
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
export function remoteExecutor(connection, { enabled = PRODUCTION_EXECUTOR_ENABLED, rehearsalLoopback = false, env = process.env, psqlCommand = 'psql', spawnFn } = {}) {
  const conn = parseConnection(connection)
  const mode = assertRemoteAllowed(conn, { enabled, rehearsalLoopback })
  if (!env[conn.passwordVariable]) throw new TargetRefused(`The environment variable ${conn.passwordVariable} is not set.`)
  const executor = createSessionExecutor({
    kind: 'remote', id: `remote:${projectRefHash(`${conn.host}:${conn.port}/${conn.database}`).slice(0, 12)}`, acceptedMajors: [17],
    beforeOpen: () => { assertRemoteAllowed(conn, { enabled, rehearsalLoopback }) },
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
 *   1. refuse while disabled, before anything is read or opened (no password read, no process started);
 *   2. open ONE session, bind it, observe the target through it;
 *   3. evaluate the owner's authorization against what was observed; any violation closes the session and throws;
 *   4. return the executor bound to that session, so the transaction cannot run anywhere else.
 * `observe(executor)` reads the facts the run depends on (marker, migration history, application schema digest, snapshot and plan
 * digests, mode) through that same executor.
 */
export async function openProductionExecutor({ authorization, connection, observe, env = process.env, now = new Date(), enabled = PRODUCTION_EXECUTOR_ENABLED, rehearsalLoopback = false, psqlCommand, spawnFn, deriveProjectHash }) {
  if (enabled !== true) throw new ProductionRefused([{ rule: 'executor_disabled' }])
  const conn = parseConnection(connection)
  const projectHash = deriveProjectHash ? deriveProjectHash(conn) : (() => { const ref = projectRefFromConnection(conn); return ref ? projectRefHash(ref) : null })()
  const executor = remoteExecutor(connection, { enabled, rehearsalLoopback, env, ...(psqlCommand ? { psqlCommand } : {}), ...(spawnFn ? { spawnFn } : {}) })
  try {
    const binding = await bindSession(executor)
    const seen = await observe(executor)
    assertAuthorized(authorization, { ...seen, connectionProjectRefSha256: projectHash, sslMode: executor.connectionMode }, { now, env: { [PRODUCTION_PIN_VARIABLE]: env[PRODUCTION_PIN_VARIABLE] }, enabled, allowLoopbackRehearsal: rehearsalLoopback })
    return withSessionBinding(executor, binding)
  } catch (error) {
    try { await executor.close() } catch { /* nothing more to do */ }
    throw error
  }
}

export { evaluateAuthorization }
