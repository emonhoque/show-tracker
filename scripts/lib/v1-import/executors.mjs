// Database executors for the V1 import. The importer can only talk to an ISOLATED LOCAL target, and only through one of
// these two doors. There is no connection-string door: a postgres:// address is refused outright (remote targets need a
// separate owner authorization and a different guard, WP-19). Nothing here reads an environment variable or a key.
import { spawn, spawnSync } from 'node:child_process'

export class TargetRefused extends Error {}

// Containers the importer may use: a throwaway local Supabase stack of the Phase 9 work (parallel import, or the integration
// checkpoint), or a disposable p9imp- database.
const ALLOWED_CONTAINER = /^(supabase_db_st-p9-(?:import|integration)|p9imp-[a-z0-9-]{1,40})$/

/** Parses --target. Only `pglite:<memory|dir>` and `docker:<container>` are accepted. */
export function parseTarget(spec) {
  if (typeof spec !== 'string' || !spec) throw new TargetRefused('A target is required: --target pglite:memory or --target docker:<container>.')
  if (/^(postgres(ql)?|https?):\/\//i.test(spec) || /supabase\.(co|com)/i.test(spec)) {
    throw new TargetRefused('Connection strings and hosted addresses are refused. The importer runs only against an isolated local target (separate owner authorization is required for anything else).')
  }
  const [kind, ...rest] = spec.split(':')
  const value = rest.join(':')
  if (kind === 'pglite' && value) return { kind, value }
  if (kind === 'docker' && ALLOWED_CONTAINER.test(value)) return { kind, value }
  if (kind === 'docker') throw new TargetRefused(`Container "${value}" is not on the allowlist (supabase_db_st-p9-import, supabase_db_st-p9-integration, or p9imp-<name>).`)
  throw new TargetRefused('Unknown target kind. Use pglite:memory, pglite:<directory> or docker:<allowlisted container>.')
}

/** Wraps a SELECT so psql prints the whole result on one line of JSON. The row alias cannot collide with a column named t or v,
    and json_agg's newline separators are removed (found on the first PostgreSQL 17 run). */
export function wrapQuery(sql) {
  return `set timezone = 'UTC';\nselect replace(coalesce(json_agg(_q), '[]'::json)::text, chr(10), ' ') from (${sql.replace(/;\s*$/, '')}) _q;\n`
}

// ---- Docker: a local engine only, the intended container only, a client that cannot be redirected --------------------------

/**
 * The Docker CLI follows DOCKER_HOST and DOCKER_CONTEXT, so the same command line can reach a remote engine. Only a local
 * named pipe or unix socket is accepted. Pure: the caller passes the environment and the current context's endpoint.
 */
export function assertLocalDockerEngine({ env = process.env, contextHost = null } = {}) {
  const local = (h) => typeof h === 'string' && /^(npipe:\/\/|unix:\/\/)/i.test(h)
  if (env.DOCKER_HOST && !local(env.DOCKER_HOST)) throw new TargetRefused('DOCKER_HOST points at a non-local Docker engine; the importer uses only the local engine.')
  if (env.DOCKER_CONTEXT && !['default', 'desktop-linux'].includes(env.DOCKER_CONTEXT) && !local(contextHost)) throw new TargetRefused('The active Docker context is not a local engine.')
  if (!local(contextHost) && !env.DOCKER_HOST) throw new TargetRefused('The Docker engine endpoint could not be confirmed as local.')
  if (env.DOCKER_CERT_PATH || /^1$/.test(env.DOCKER_TLS_VERIFY ?? '')) throw new TargetRefused('Docker TLS settings point at a remote engine.')
}

/** The container must be the intended one: allowlisted name, running, a PostgreSQL image, and (for the stack) this worktree's project label. */
export function assertContainerIdentity(info, name) {
  if (!info || info.name !== name) throw new TargetRefused('The container does not match the requested name.')
  if (info.running !== true) throw new TargetRefused('The container is not running.')
  if (!/postgres/i.test(info.image ?? '')) throw new TargetRefused('The container is not a PostgreSQL image.')
  const stack = /^supabase_db_(st-p9-(?:import|integration))$/.exec(name)?.[1]
  if (stack && info.project !== stack) throw new TargetRefused(`The container does not belong to the ${stack} stack.`)
}

// Pinned client settings: connection details come only from the command line below. Every libpq variable that could redirect
// psql (a service entry, a host address, extra options, a password or system config file) is removed from the container
// process with `env -u` first, so nothing inherited from the container's environment can change the destination.
const PSQL_UNSET = ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGOPTIONS', 'PGPASSFILE', 'PGPASSWORD', 'PGSYSCONFDIR', 'PGSSLMODE', 'PGTARGETSESSIONATTRS', 'PGCONNECT_TIMEOUT'].flatMap((v) => ['-u', v])
const PSQL_ARGS = ['-h', '/var/run/postgresql', '-p', '5432', '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At']

function inspectDocker(container) {
  const run = (args) => spawnSync('docker', args, { encoding: 'utf8' })
  const ctx = run(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
  if (ctx.error) throw new TargetRefused('docker is not available.')
  assertLocalDockerEngine({ contextHost: ctx.status === 0 ? ctx.stdout.trim() : null })
  const ins = run(['inspect', '--format', '{{.Name}}|{{.State.Running}}|{{.Config.Image}}|{{index .Config.Labels "com.supabase.cli.project"}}', container])
  if (ins.status !== 0) throw new TargetRefused('The container could not be inspected.')
  const [name, running, image, project] = ins.stdout.trim().split('|')
  assertContainerIdentity({ name: name.replace(/^\//, ''), running: running === 'true', image, project }, container)
}

// ---- Session lifecycle ------------------------------------------------------------------------------------------------------
//
// A transaction lives and dies in ONE database session. If that session ends for any reason, the server rolls the open
// transaction back (or, only if COMMIT had already been sent, may have committed it), and the locks and settings it held are
// gone. A statement must therefore never run in a replacement session: it would run outside the transaction, in autocommit.
// The executors below enforce that:
//   - while a transaction is open every statement goes to its session; if the session is gone the call throws SessionLost
//     and sends nothing;
//   - a dead session is never replaced implicitly, not even outside a transaction: reconnect() is an explicit act, refused
//     while a transaction is open, and repeats the container identity checks;
//   - COMMIT has three outcomes: confirmed (the end marker arrived), rejected (the server reported an ERROR, so nothing was
//     committed) or uncertain (the connection ended while waiting; the transaction may or may not have committed).

/** The session ended (the connection, the process or a timeout). Nothing was sent to a replacement session. */
export class SessionLost extends Error {
  constructor(message, { inTransaction = false } = {}) { super(message); this.name = 'SessionLost'; this.inTransaction = inTransaction }
}
/** The connection ended after COMMIT was sent and before it was confirmed: the transaction may or may not have committed. */
export class CommitOutcomeUncertain extends SessionLost {
  constructor(message) { super(message, { inTransaction: true }); this.name = 'CommitOutcomeUncertain' }
}
/** The server answered COMMIT with an error: the transaction was rolled back. */
export class CommitRejected extends Error {
  constructor(message, sqlstate) { super(message); this.name = 'CommitRejected'; this.sqlstate = sqlstate ?? null }
}
export class ReconnectInTransaction extends Error {
  constructor() { super('reconnect() is refused while a transaction is open; settle the transaction first'); this.name = 'ReconnectInTransaction' }
}

const BEGIN_PROBE = "select pg_backend_pid()::text || '|' || coalesce((select backend_start::text from pg_stat_activity where pid = pg_backend_pid()), '');"

/**
 * The shared executor over a session driver. A session is `{ run(script) -> lines, query(sql) -> rows, alive(), close() }`.
 * Used by the Docker executor (psql) and the PGlite executor, and by the interruption tests (a driver that dies on cue), so the
 * lifecycle code that is tested is the code that runs against PostgreSQL.
 * Interface: query, exec, beginTransaction, commitTransaction, rollbackTransaction, transactionInfo, discardLostTransaction,
 * backendEnded, reconnect, close.
 */
export function createSessionExecutor({ kind, id, openSession, beforeOpen = () => {}, acceptedMajors, beginProbe = BEGIN_PROBE, backendEnded = async () => true }) {
  let idle = null // the one session; while `tx` is set it is the transaction's session
  let tx = null // { session, pid, backendStart, state: 'open' | 'lost' | 'commit-sent' | 'rejected' }

  const lost = (message, inTransaction) => new SessionLost(message, { inTransaction })
  function current() {
    if (tx) {
      if (tx.state !== 'open') throw lost('The transaction is no longer open; nothing was sent.', true)
      if (!tx.session.alive()) { tx.state = 'lost'; throw lost('The transaction session ended; its transaction and locks are gone and nothing was sent to another session.', true) }
      return tx.session
    }
    if (idle === null) { beforeOpen(); idle = openSession() } // the first open, or the first after an explicit reconnect()
    else if (!idle.alive()) throw lost('The database session ended; call reconnect() (outside a transaction) to open another.', false)
    return idle
  }
  const guarded = async (fn) => {
    try { return await fn() } catch (error) {
      if (tx && tx.state === 'open' && !tx.session.alive()) tx.state = 'lost'
      throw error
    }
  }

  return {
    kind, id, acceptedMajors,
    query: (sql) => guarded(() => current().query(sql)),
    exec: (script) => guarded(() => current().run(script)),

    /** Opens a transaction in the current session and records which backend it is. */
    async beginTransaction({ readOnly = false } = {}) {
      if (tx) throw new Error('a transaction is already open on this executor')
      const session = current()
      const lines = await session.run(`begin${readOnly ? ' read only' : ''};\n${beginProbe}`)
      const [pid, backendStart = ''] = String(lines.at(-1) ?? '').split('|')
      if (!/^\d+$/.test(pid)) { session.close(); idle = null; throw lost('The transaction could not be opened and its backend could not be identified.', false) }
      tx = { session, pid: Number(pid), backendStart, state: 'open' }
    },

    /**
     * Sends COMMIT in the transaction's own session. Resolves only when the server confirmed it. Throws CommitRejected when the
     * server reported an error (nothing committed), SessionLost when the session was already gone (nothing sent: rolled back by
     * the server), CommitOutcomeUncertain when the connection ended while waiting.
     */
    async commitTransaction() {
      if (!tx) throw new Error('no transaction is open')
      if (tx.state !== 'open' || !tx.session.alive()) { tx.state = 'lost'; throw lost('The transaction session ended before COMMIT was sent; the server rolled the transaction back.', true) }
      tx.state = 'commit-sent'
      try { await tx.session.run('commit;') } catch (error) {
        if (error?.sqlstate) { tx.state = 'rejected'; throw new CommitRejected('The server rejected COMMIT; nothing was committed.', error.sqlstate) }
        throw new CommitOutcomeUncertain('The connection ended while waiting for COMMIT to be confirmed; the outcome is not known.')
      }
      tx = null
    },

    /** 'rolled-back' (confirmed on the session), 'no-transaction', or 'session-lost' (the server rolls a lost session back; settle it). */
    async rollbackTransaction() {
      if (!tx) return 'no-transaction'
      if (tx.state === 'open' && tx.session.alive()) {
        try { await tx.session.run('rollback;'); tx = null; return 'rolled-back' } catch { tx.state = 'lost' }
      }
      if (tx.state === 'open') tx.state = 'lost'
      return 'session-lost'
    },

    transactionInfo: () => (tx ? { pid: tx.pid, backendStart: tx.backendStart, state: tx.state } : null),

    /** Forgets a transaction whose session is gone (never an open one). The dead session stays in place: reconnect() must follow. */
    discardLostTransaction() {
      if (!tx) return null
      if (tx.state === 'open' && tx.session.alive()) throw new Error('the transaction is still open and its session alive')
      const info = { pid: tx.pid, backendStart: tx.backendStart, state: tx.state }
      try { tx.session.close() } catch { /* already gone */ }
      tx = null // `idle` keeps pointing at the dead session, so nothing runs until the caller reconnects explicitly
      return info
    },

    /** True when the backend that held the lost transaction no longer exists (so the server has settled it). Needs a new session. */
    backendEnded: (info) => backendEnded(info, (sql) => current().query(sql)),

    /** An explicit new session, outside a transaction. Repeats the container identity checks. */
    async reconnect() {
      if (tx) throw new ReconnectInTransaction()
      if (idle) { try { idle.close() } catch { /* already gone */ } }
      idle = null
      beforeOpen()
    },
    async close() {
      if (tx && tx.state === 'open' && tx.session.alive()) { try { await tx.session.run('rollback;') } catch { /* the session ended */ } }
      tx = null
      if (idle) { try { idle.close() } catch { /* already gone */ } }
      idle = null
    },
  }
}

// ---- Docker ----------------------------------------------------------------------------------------------------------------

const STDOUT_END = '@@V1IMPORT-END@@'

/** A persistent psql session inside the container (so one transaction can span many calls). A server ERROR ends it (ON_ERROR_STOP). */
function openPsql(container) {
  return startPsqlSession('docker', ['exec', '-i', container, 'env', ...PSQL_UNSET, 'psql', ...PSQL_ARGS])
}

/**
 * The persistent psql session itself, over any psql command line. The Docker door above and the remote door (remote-executor.mjs)
 * share it, so the session semantics that are tested (a server ERROR ends the session; a lost pipe is SessionLost; COMMIT is
 * confirmed by an end marker) are the ones that run everywhere. `spawnFn` is a seam for tests.
 */
export function startPsqlSession(command, args, { env, spawnFn = spawn } = {}) {
  const child = spawnFn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], ...(env ? { env } : {}) })
  const state = { out: '', err: '', exited: null, waiter: null }
  const wake = () => { if (state.waiter) { const w = state.waiter; state.waiter = null; w() } }
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  // A psql on Windows ends its lines with CRLF. Every answer is one line of JSON or a marker, so the carriage returns carry nothing.
  child.stdout.on('data', (d) => { state.out += d.replace(/\r/g, ''); wake() })
  child.stderr.on('data', (d) => { state.err += d })
  child.on('exit', (code) => { state.exited = code ?? -1; wake() })
  child.on('error', () => { state.exited = -1; wake() })
  // A write to a psql that has already gone (its backend was ended) is reported by the pipe, not by a server answer: the session is lost, which
  // `run` reports from the exit it observes. An unhandled stream error here would instead end the whole importer process.
  child.stdin.on('error', () => { if (state.exited === null) state.exited = -1; wake() })
  // Stop at the first error (the session ends and the server rolls the transaction back) and report only the SQLSTATE.
  child.stdin.write('\\set ON_ERROR_STOP on\n\\set VERBOSITY sqlstate\n')
  // Only an ERROR is a server answer. A FATAL (an administrator ended the backend), a lost pipe or a timeout carries no
  // SQLSTATE here, so a COMMIT interrupted that way is reported as uncertain.
  const run = async (script, timeoutMs = 11 * 60_000) => {
    if (state.exited !== null) throw new SessionLost('the database session has ended')
    state.out = ''
    child.stdin.write(`${script}\n\\echo ${STDOUT_END}\n`)
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const at = state.out.indexOf(`${STDOUT_END}\n`)
      if (at !== -1) return state.out.slice(0, at).split('\n').filter(Boolean)
      if (state.exited !== null) {
        const code = /ERROR:\s+([0-9A-Z]{5})/.exec(state.err)?.[1]
        if (code) throw Object.assign(new Error(`the database session ended (SQLSTATE ${code})`), { sqlstate: code })
        throw new SessionLost('the database session ended without a server error (connection lost)')
      }
      if (Date.now() > deadline) { child.kill(); throw new SessionLost('the database session timed out') }
      await new Promise((resolve) => { state.waiter = resolve; setTimeout(resolve, 250) })
    }
  }
  return {
    run,
    async query(sql) { return JSON.parse((await run(wrapQuery(sql))).at(-1)) },
    alive: () => state.exited === null,
    close() { if (state.exited === null) { try { child.stdin.end('\\q\n') } catch { /* already closed */ } setTimeout(() => child.kill(), 3000).unref() } },
  }
}

/** Is the backend that held a lost transaction still in pg_stat_activity? (A pid alone could be reused, so the start time is matched too.) */
export async function dockerBackendEnded(info, query) {
  const rows = await query(`select count(*)::int as n from pg_stat_activity where pid = ${Number(info.pid)}${info.backendStart ? ` and backend_start = '${info.backendStart.replace(/'/g, "''")}'::timestamptz` : ''}`)
  return rows[0]?.n === 0
}

/**
 * `wrapSession` is a seam for the real-engine failure tests (tests/local-auth/import-session-loss.mjs): it receives each new session
 * (and its number, from 1) and returns the session the executor will use, so a test can end a backend or drop an acknowledgement at a
 * chosen statement. The importer never passes it.
 */
export function dockerExecutor(container, { wrapSession = null } = {}) {
  inspectDocker(container)
  let opened = 0
  return createSessionExecutor({ kind: 'docker', id: container, openSession: () => { const session = openPsql(container); return wrapSession ? wrapSession(session, ++opened) : session }, beforeOpen: () => inspectDocker(container), backendEnded: dockerBackendEnded })
}

// ---- PGlite (the in-process test engine) ------------------------------------------------------------------------------------

/** One PGlite "session": mirrors psql with ON_ERROR_STOP: an error rolls the transaction back and ends the session. */
export function pgliteSession(db) {
  let ended = false
  const rollbackQuietly = async () => { try { await db.exec('rollback') } catch { /* nothing open */ } }
  return {
    async run(script) {
      if (ended) throw new SessionLost('the database session has ended')
      let results
      try { results = await db.exec(script) } catch (error) {
        ended = true; await rollbackQuietly()
        throw Object.assign(error, { sqlstate: error?.code ?? 'XX000' })
      }
      const lines = []
      for (const r of Array.isArray(results) ? results : [results]) for (const row of r.rows ?? []) lines.push(String(Object.values(row)[0]))
      return lines
    },
    async query(sql) {
      if (ended) throw new SessionLost('the database session has ended')
      try { return (await db.query(sql)).rows } catch (error) {
        ended = true; await rollbackQuietly()
        throw Object.assign(error, { sqlstate: error?.code ?? 'XX000' })
      }
    },
    alive: () => !ended,
    close() { ended = true },
  }
}

export async function pgliteExecutor(db, id = 'pglite', { openSession = () => pgliteSession(db), backendEnded } = {}) {
  // The in-process test engine (PGlite 0.6.x) is PostgreSQL 19, not 17: accepted for local tests only, flagged as a warning.
  return createSessionExecutor({ kind: 'pglite', id, acceptedMajors: [17, 19], openSession, beginProbe: 'select pg_backend_pid()::text;', ...(backendEnded ? { backendEnded } : {}) })
}

export async function openExecutor(spec, { pglite } = {}) {
  const t = typeof spec === 'string' ? parseTarget(spec) : spec
  if (t.kind === 'docker') return dockerExecutor(t.value)
  if (!pglite) throw new TargetRefused('A pglite target must be supplied by the caller (tests and local tooling only).')
  return pgliteExecutor(pglite, t.value)
}
