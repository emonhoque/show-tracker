// Database executors for the V1 import. The importer can only talk to an ISOLATED LOCAL target, and only through one of
// these two doors. There is no connection-string door: a postgres:// address is refused outright (remote targets need a
// separate owner authorization and a different guard, WP-19). Nothing here reads an environment variable or a key.
import { spawn, spawnSync } from 'node:child_process'

export class TargetRefused extends Error {}

// Containers the importer may use: this worktree's own throwaway Supabase stack, or a disposable p9imp- database.
const ALLOWED_CONTAINER = /^(supabase_db_st-p9-import|p9imp-[a-z0-9-]{1,40})$/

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
  if (kind === 'docker') throw new TargetRefused(`Container "${value}" is not on the allowlist (supabase_db_st-p9-import, or p9imp-<name>).`)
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
  if (name === 'supabase_db_st-p9-import' && info.project !== 'st-p9-import') throw new TargetRefused('The container does not belong to the st-p9-import stack.')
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

const STDOUT_END = '@@V1IMPORT-END@@'

/** A persistent psql session inside the container (so one transaction can span many calls). Errors end the session, which rolls back. */
function openPsql(container) {
  const child = spawn('docker', ['exec', '-i', container, 'env', ...PSQL_UNSET, 'psql', ...PSQL_ARGS], { stdio: ['pipe', 'pipe', 'pipe'] })
  const state = { out: '', err: '', exited: null, waiter: null }
  const wake = () => { if (state.waiter) { const w = state.waiter; state.waiter = null; w() } }
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  child.stdout.on('data', (d) => { state.out += d; wake() })
  child.stderr.on('data', (d) => { state.err += d })
  child.on('exit', (code) => { state.exited = code ?? -1; wake() })
  child.on('error', () => { state.exited = -1; wake() })
  // Stop at the first error (the session ends and the server rolls the transaction back) and report only the SQLSTATE.
  child.stdin.write('\\set ON_ERROR_STOP on\n\\set VERBOSITY sqlstate\n')
  return {
    async run(script, timeoutMs = 11 * 60_000) {
      if (state.exited !== null) throw new Error('the database session has ended')
      state.out = ''
      child.stdin.write(`${script}\n\\echo ${STDOUT_END}\n`)
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const at = state.out.indexOf(`${STDOUT_END}\n`)
        if (at !== -1) return state.out.slice(0, at).split('\n').filter(Boolean)
        if (state.exited !== null) {
          const code = /ERROR:\s+([0-9A-Z]{5})/.exec(state.err)?.[1]
          throw Object.assign(new Error(`the database session ended${code ? ` (SQLSTATE ${code})` : ''}`), { sqlstate: code ?? null })
        }
        if (Date.now() > deadline) { child.kill(); throw new Error('the database session timed out') }
        await new Promise((resolve) => { state.waiter = resolve; setTimeout(resolve, 250) })
      }
    },
    alive: () => state.exited === null,
    close() { if (state.exited === null) { try { child.stdin.end('\\q\n') } catch { /* already closed */ } setTimeout(() => child.kill(), 3000).unref() } },
  }
}

/**
 * The shared interface: query(sql) returns rows (objects); exec(script) runs a script and returns its output lines;
 * reconnect() closes the session and opens a new one (used for the independent post-commit verification).
 */
export function dockerExecutor(container) {
  inspectDocker(container)
  let session = null
  const ensure = () => { if (!session || !session.alive()) session = openPsql(container); return session }
  return {
    kind: 'docker', id: container,
    async query(sql) {
      const lines = await ensure().run(wrapQuery(sql))
      return JSON.parse(lines.at(-1))
    },
    async exec(script) { return ensure().run(script) },
    async reconnect() { if (session) session.close(); session = null; inspectDocker(container) },
    async close() { if (session) session.close(); session = null },
  }
}

export async function pgliteExecutor(db, id = 'pglite') {
  return {
    kind: 'pglite', id,
    // The in-process test engine (PGlite 0.6.x) is PostgreSQL 19, not 17: accepted for local tests only, flagged as a warning.
    acceptedMajors: [17, 19],
    async query(sql) { return (await db.query(sql)).rows },
    async exec(script) {
      let results
      try { results = await db.exec(script) } catch (error) {
        // A server-side session stays inside the aborted transaction; psql would simply end. Mirror that: roll back.
        try { await db.exec('rollback') } catch { /* nothing open */ }
        throw error
      }
      const lines = []
      for (const r of Array.isArray(results) ? results : [results]) for (const row of r.rows ?? []) lines.push(String(Object.values(row)[0]))
      return lines
    },
    async reconnect() { /* a single in-process session: nothing to reopen */ },
    async close() {},
  }
}

export async function openExecutor(spec, { pglite } = {}) {
  const t = typeof spec === 'string' ? parseTarget(spec) : spec
  if (t.kind === 'docker') return dockerExecutor(t.value)
  if (!pglite) throw new TargetRefused('A pglite target must be supplied by the caller (tests and local tooling only).')
  return pgliteExecutor(pglite, t.value)
}
