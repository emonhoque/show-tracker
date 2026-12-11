// Production target authorization for the historical import (Bundle 4, WP-10, ND-R1). PURE: no network, no file, no environment read
// except what the caller passes in. Nothing here can open a connection.
//
// The production executor is DISABLED. `PRODUCTION_EXECUTOR_ENABLED` is a constant, not a setting: turning it on is a reviewed
// source change made when the owner approves activation (design, target-identity mechanism and activation requirements), never a
// flag, an environment variable or a command-line option. The command line (run-cli.mjs / parseTarget) cannot reach this module.
//
// An authorization record is a private JSON file the owner approves for ONE run. It binds the run to a project, a database identity,
// an exact snapshot and plan, an exact application schema and an exact migration history, for a short window, in one mode. The run
// must observe each of those facts itself (from the connection and from the database) and every one must match; the record is never
// trusted on its own say-so. Violations are reported by rule name only, never with a value.
import { createHash } from 'node:crypto'

/** Hard switch. See the header. A test pins this to false. */
export const PRODUCTION_EXECUTOR_ENABLED = false

export const AUTHORIZATION_FORMAT = 'show-tracker-v1-import/production-authorization'
export const AUTHORIZATION_VERSION = 1
export const MAX_AUTHORIZATION_WINDOW_MS = 24 * 3_600_000
export const PRODUCTION_PIN_VARIABLE = 'SUPABASE_PRODUCTION_PROJECT_REF_SHA256'

// Kept identical to lib/supabase/project-guard.ts (a test compares them): the executor refuses these two whatever else is said.
export const BLOCKED_V1_PROJECT_HASHES = new Set(['b0e110efb6cf94f150c234f443b6803402e0b4aed4a3149c58432803ba937b5f'])
export const DEVELOPMENT_PROJECT_HASHES = new Set(['ab165e18b35082278bf1497ac73bbd898eedccaf92042992c9cc7169bce24dd1'])

const HEX64 = /^[0-9a-f]{64}$/
const MODES = ['dry-run', 'commit']
const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex')

/** SHA-256 of a project reference, the form the guard and the records use. */
export const projectRefHash = (ref) => sha256(String(ref).trim().toLowerCase())

/**
 * The project reference a Supabase connection names, from the host (`db.<ref>.supabase.co`) or, for the pooler, from the user
 * (`postgres.<ref>`). Anything else yields null, and null never matches anything.
 */
export function projectRefFromConnection({ host, user } = {}) {
  const direct = /^db\.([a-z0-9]{20})\.supabase\.co$/i.exec(String(host ?? ''))
  if (direct) return direct[1].toLowerCase()
  const pooled = /^[a-z0-9-]+\.pooler\.supabase\.com$/i.exec(String(host ?? ''))
  const u = /^postgres\.([a-z0-9]{20})$/i.exec(String(user ?? ''))
  return pooled && u ? u[1].toLowerCase() : null
}

export const isLoopbackHost = (host) => ['127.0.0.1', '::1', 'localhost'].includes(String(host ?? '').toLowerCase())

/** The names of the rules a record must satisfy, for the documentation and for tests that every rule can fail. */
export const AUTHORIZATION_RULES = [
  'executor_disabled', 'record_malformed', 'mode_not_allowed', 'record_expired_or_not_yet_valid', 'window_too_long',
  'production_pin_missing', 'production_pin_mismatch', 'project_is_v1', 'project_is_development', 'project_not_observed', 'project_mismatch',
  'identity_marker_missing', 'identity_environment_not_production', 'identity_project_mismatch', 'identity_token_mismatch', 'session_not_persistent',
  'snapshot_mismatch', 'plan_mismatch', 'application_schema_mismatch', 'migration_history_mismatch',
  'dry_run_evidence_missing', 'tls_not_verified',
]

function shapeProblems(r) {
  const bad = []
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['not an object']
  if (r.format !== AUTHORIZATION_FORMAT || r.version !== AUTHORIZATION_VERSION) bad.push('format')
  for (const k of ['projectRefSha256', 'identityTokenSha256', 'snapshotFingerprint', 'planDigest', 'applicationSchemaDigest']) if (!HEX64.test(r[k] ?? '')) bad.push(k)
  if (!Array.isArray(r.expectedMigrationVersions) || r.expectedMigrationVersions.length === 0 || !r.expectedMigrationVersions.every((v) => /^\d{14}$/.test(v))) bad.push('expectedMigrationVersions')
  if (!Number.isFinite(Date.parse(r.issuedAt)) || !Number.isFinite(Date.parse(r.expiresAt))) bad.push('window')
  if (typeof r.authorizedBy !== 'string' || !r.authorizedBy.trim()) bad.push('authorizedBy')
  return bad
}

/**
 * @param {object} record     the owner-approved authorization (private file)
 * @param {object} observed   what THIS run saw: { mode, connectionProjectRefSha256, sslMode, sessionPersistent, marker: { environment, projectRefSha256, tokenSha256 } | null,
 *                            snapshotFingerprint, planDigest, applicationSchemaDigest, migrationVersions }
 * @param {object} context    { now: Date, env: process.env-like, enabled: boolean and allowLoopbackRehearsal: boolean (library tests only) }
 * @returns {{ ok: boolean, violations: { rule: string }[] }}
 */
export function evaluateAuthorization(record, observed, { now = new Date(), env = {}, enabled = PRODUCTION_EXECUTOR_ENABLED, allowLoopbackRehearsal = false } = {}) {
  const violations = []
  const fail = (rule) => { if (!violations.some((v) => v.rule === rule)) violations.push({ rule }) }
  const o = observed ?? {}

  if (enabled !== true) fail('executor_disabled')
  const bad = shapeProblems(record)
  if (bad.length) { fail('record_malformed'); return { ok: false, violations } } // nothing below can be trusted on a malformed record
  if (!MODES.includes(record.mode) || o.mode !== record.mode) fail('mode_not_allowed')
  if (record.mode === 'commit' && !HEX64.test(record.dryRunEvidenceSha256 ?? '')) fail('dry_run_evidence_missing')

  const issued = Date.parse(record.issuedAt), expires = Date.parse(record.expiresAt), t = now.getTime()
  if (!(issued <= t && t < expires)) fail('record_expired_or_not_yet_valid')
  if (!(expires > issued) || expires - issued > MAX_AUTHORIZATION_WINDOW_MS) fail('window_too_long')

  // Which project: the record, the environment pin and the connection must be one and the same, and never V1 or development.
  const pin = env[PRODUCTION_PIN_VARIABLE]
  if (!HEX64.test(pin ?? '')) fail('production_pin_missing')
  else if (pin !== record.projectRefSha256) fail('production_pin_mismatch')
  for (const h of [record.projectRefSha256, o.connectionProjectRefSha256]) {
    if (BLOCKED_V1_PROJECT_HASHES.has(h)) fail('project_is_v1')
    if (DEVELOPMENT_PROJECT_HASHES.has(h)) fail('project_is_development')
  }
  if (!HEX64.test(o.connectionProjectRefSha256 ?? '')) fail('project_not_observed')
  else if (o.connectionProjectRefSha256 !== record.projectRefSha256) fail('project_mismatch')

  // Which database: the marker row inside the database (written by the reviewed production setup). It SUPPLEMENTS the three channels above and
  // never replaces them: it is evidence about the database, not a credential. A copy of this database (a restored backup, a clone) carries the same
  // row but is reached through another project address, so the project reference hash recorded in the row must equal the one derived from the
  // connection (and so the record and the pin); a marker that names a different project, or none, can never authorize a target.
  if (!o.marker) fail('identity_marker_missing')
  else {
    if (o.marker.environment !== 'production') fail('identity_environment_not_production')
    if (!HEX64.test(o.marker.projectRefSha256 ?? '') || o.marker.projectRefSha256 !== o.connectionProjectRefSha256 || o.marker.projectRefSha256 !== record.projectRefSha256) fail('identity_project_mismatch')
    if (o.marker.tokenSha256 !== record.identityTokenSha256) fail('identity_token_mismatch')
  }

  if (o.snapshotFingerprint !== record.snapshotFingerprint) fail('snapshot_mismatch')
  if (o.planDigest !== record.planDigest) fail('plan_mismatch')
  if (o.applicationSchemaDigest !== record.applicationSchemaDigest) fail('application_schema_mismatch')
  const want = [...record.expectedMigrationVersions].sort(), have = Array.isArray(o.migrationVersions) ? [...o.migrationVersions].sort() : null
  if (!have || want.length !== have.length || want.some((v, i) => v !== have[i])) fail('migration_history_mismatch')
  // The session must keep its state between statements (a session-mode connection): a transaction-mode pooler would break the bound-session guarantee.
  if (o.sessionPersistent !== true) fail('session_not_persistent')
  // Verified TLS, always; the one exception is a loopback connection in a local rehearsal that the caller declared explicitly.
  if (o.sslMode !== 'verify-full' && !(o.sslMode === 'loopback-rehearsal' && allowLoopbackRehearsal === true)) fail('tls_not_verified')

  return { ok: violations.length === 0, violations }
}

/** Thrown by the production door whatever the reason; the message lists rule names only. */
export class ProductionRefused extends Error {
  constructor(violations) { super(`Production import refused: ${violations.map((v) => v.rule).join(', ')}`); this.name = 'ProductionRefused'; this.violations = violations }
}

export function assertAuthorized(record, observed, context) {
  const r = evaluateAuthorization(record, observed, context)
  if (!r.ok) throw new ProductionRefused(r.violations)
  return r
}
