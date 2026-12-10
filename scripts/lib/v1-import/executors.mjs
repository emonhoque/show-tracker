// Database executors for the V1 import. The importer can only talk to an ISOLATED LOCAL target, and only through one of
// these two doors. There is no connection-string door: a postgres:// address is refused outright (remote targets need a
// separate owner authorization and a different guard, WP-19). Nothing here reads an environment variable or a key.
import { spawnSync } from 'node:child_process'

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

/** The shared interface: query(sql) returns rows (objects); exec(script) runs a script and returns its output lines. */
export function dockerExecutor(container) {
  const run = (input, extra = []) => {
    const r = spawnSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...extra],
      { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    if (r.error) throw new Error(`docker is not available: ${r.error.message}`)
    if (r.status !== 0) throw new Error(`psql failed (exit ${r.status}): ${(r.stderr || '').split('\n').filter(Boolean).slice(0, 3).join(' | ').slice(0, 600)}`)
    return r.stdout
  }
  return {
    kind: 'docker', id: container,
    async query(sql) {
      const out = run(wrapQuery(sql)).trim().split('\n').pop()
      return JSON.parse(out)
    },
    async exec(script) { return run(script).split('\n').filter(Boolean) },
    async close() {},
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
    async close() {},
  }
}

export async function openExecutor(spec, { pglite } = {}) {
  const t = typeof spec === 'string' ? parseTarget(spec) : spec
  if (t.kind === 'docker') return dockerExecutor(t.value)
  if (!pglite) throw new TargetRefused('A pglite target must be supplied by the caller (tests and local tooling only).')
  return pgliteExecutor(pglite, t.value)
}
