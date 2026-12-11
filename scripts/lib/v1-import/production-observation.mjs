// What the production executor observes about its target, read through the executor's own session (Bundle 4, WP-10). Read-only: SELECTs only.
// The results feed evaluateAuthorization (production-authorization.mjs), which compares them with what the owner approved.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fromRows, applicationDigest, SnapshotError } from '../schema-equivalence/snapshot.mjs'

const CATALOG_SQL = fileURLToPath(new URL('../../../supabase/diagnostics/catalog-equivalence.sql', import.meta.url))

/** The deployment identity marker (proposal P-C, `private.deployment_identity`). Absent table or row is "no marker", never a guess. */
export async function readIdentityMarker(executor) {
  const [{ present }] = await executor.query(`select to_regclass('private.deployment_identity') is not null as present`)
  if (!present) return null
  const rows = await executor.query(`select environment, project_ref_sha256, token_sha256 from private.deployment_identity`)
  if (rows.length !== 1) return null // zero rows, or more than one: not an identity
  return { environment: rows[0].environment, projectRefSha256: rows[0].project_ref_sha256, tokenSha256: rows[0].token_sha256 }
}

/**
 * True when the connection keeps session state between statements, as a direct or session-mode connection does and a transaction-mode pooler does
 * not: a value set at session level is read back unchanged by a later statement, from the same backend. The transaction-mode pooler is also refused
 * by address (parseConnection); this proves the behaviour of the connection actually obtained.
 */
export async function probeSessionPersistence(executor, { nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}` } = {}) {
  const key = 'show_tracker.session_probe'
  const [{ pid: first }] = await executor.query('select pg_backend_pid()::text as pid')
  await executor.exec(`select set_config('${key}', '${nonce}', false);`)
  const [{ value, pid: second }] = await executor.query(`select current_setting('${key}', true) as value, pg_backend_pid()::text as pid`)
  await executor.exec(`select set_config('${key}', '', false);`)
  return value === nonce && first === second
}

/** The applied migration versions, from the platform's own history table. */
export async function readMigrationVersions(executor) {
  const [{ present }] = await executor.query(`select to_regclass('supabase_migrations.schema_migrations') is not null as present`)
  if (!present) return []
  return (await executor.query(`select version from supabase_migrations.schema_migrations order by version`)).map((r) => r.version)
}

/**
 * The application-scope digest of the target's catalog (functions, constraints, triggers, indexes, policies, grants and the rest, not
 * only table and column types; platform schemas and platform-managed state are outside the scope). Runs the reviewed inventory query
 * through the executor, so it is read in the same session as everything else.
 */
export async function readApplicationSchemaDigest(executor, { sql = readFileSync(CATALOG_SQL, 'utf8') } = {}) {
  const rows = await executor.query(sql)
  try { return applicationDigest(fromRows(rows)) } catch (error) {
    if (error instanceof SnapshotError) throw new Error(`the catalog inventory returned an unusable result (${error.message.slice(0, 80)})`)
    throw error
  }
}

/**
 * Everything about the TARGET the authorization is compared with, in one call, in one session. The run's own facts (mode, snapshot, plan, dry-run
 * evidence) are not read here and cannot be supplied by the caller of the door: the importer reports them when it starts (authorizeRun).
 */
export async function observeTarget(executor) {
  return {
    marker: await readIdentityMarker(executor),
    sessionPersistent: await probeSessionPersistence(executor),
    migrationVersions: await readMigrationVersions(executor),
    applicationSchemaDigest: await readApplicationSchemaDigest(executor),
  }
}
