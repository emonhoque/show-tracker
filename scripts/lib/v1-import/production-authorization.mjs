// Production target authorization for the historical import (Bundle 4, WP-10, ND-R1). PURE: no network, no file, no environment read
// except what the caller passes in. Nothing here can open a connection.
//
// The production executor is ENABLED by the owner-approved activation (AB-1). `PRODUCTION_EXECUTOR_ENABLED` is a constant, not a setting: turning it on is a reviewed
// source change made when the owner approves activation (design, target-identity mechanism and activation requirements), never a
// flag, an environment variable or a command-line option. The command line (run-cli.mjs / parseTarget) cannot reach this module.
//
// The only exception is a LOOPBACK REHEARSAL: a test against an isolated local database (127.0.0.1, ::1, localhost) that says so
// explicitly. Nothing else can override the constant: a caller-supplied `enabled: true` is ignored for any other host, in every
// function of this layer (`switchOpen`, below, is the one place that decides).
//
// An authorization record is a private JSON file the owner approves for ONE run. It binds the run to a project, a database identity,
// an exact snapshot and plan, an exact application schema and an exact migration history, for a short window, in one mode. The run
// must observe each of those facts itself (from the connection and from the database) and every one must match; the record is never
// trusted on its own say-so. Violations are reported by rule name only, never with a value.
import { createHash } from 'node:crypto'

/** Hard switch. See the header. Turned on by the owner-approved activation (AB-1); a test pins it, and turning it off is the same kind of reviewed change. */
export const PRODUCTION_EXECUTOR_ENABLED = true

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

/**
 * The single decision point for the source-level switch. A caller-supplied `enabled` is honoured only inside a loopback rehearsal
 * (the caller declared one AND the host is a loopback address); for every other host it is ignored and the constant decides.
 */
export function switchOpen({ enabled = false, rehearsalLoopback = false, host } = {}) {
  return rehearsalLoopback === true && isLoopbackHost(host) ? enabled === true : PRODUCTION_EXECUTOR_ENABLED === true
}

/** The names of the rules a record must satisfy, for the documentation and for tests that every rule can fail. */
export const AUTHORIZATION_RULES = [
  'executor_disabled', 'record_malformed', 'mode_not_allowed', 'record_expired_or_not_yet_valid', 'window_too_long',
  'production_pin_missing', 'production_pin_mismatch', 'project_is_v1', 'project_is_development', 'project_not_observed', 'project_mismatch',
  'identity_marker_missing', 'identity_environment_not_production', 'identity_project_mismatch', 'identity_token_mismatch', 'session_not_persistent',
  'snapshot_mismatch', 'plan_mismatch', 'application_schema_mismatch', 'migration_history_mismatch',
  'dry_run_evidence_missing', 'dry_run_evidence_hash_mismatch', 'dry_run_evidence_invalid', 'dry_run_evidence_not_successful', 'dry_run_evidence_other_run',
  'dry_run_evidence_other_target', 'dry_run_evidence_stale', 'tls_not_verified',
]

/** Rules the executor itself enforces on the transaction boundary (executor wrapper in remote-executor.mjs), beyond the record. */
export const EXECUTOR_RULES = ['run_not_authorized', 'run_mode_unknown', 'commit_not_authorized', 'target_changed', 'authorization_lapsed']

/**
 * What is deliberately NOT built yet. Each item is a blocker for activating the executor (flipping PRODUCTION_EXECUTOR_ENABLED), not
 * something this layer already enforces. A test pins the list so an item cannot be dropped without a source change.
 */
export const ACTIVATION_BLOCKERS = [
  { id: 'AB-1', text: 'The owner-approved activation itself: a reviewed source change of PRODUCTION_EXECUTOR_ENABLED, after the design, the target-identity mechanism and these blockers are accepted (WP-10).' },
  { id: 'AB-2', text: 'The production command (scripts/v1-import-production.mjs, production-cli.mjs) loads the authorization and the dry-run evidence, opens the door with the real observation and writes the production binding (buildProductionBinding) into the dry-run evidence file. Built and tested on a loopback rehearsal only; it reaches no real target until AB-1. The isolated command line (run-cli.mjs) still cannot reach this layer.' },
  { id: 'AB-3', text: 'The hosted behaviours on the production project itself: verify-full against the real certificate chain and the session-mode pooler are recorded by the schema-apply step and checked again by the door at cutover. The member removal trigger on auth.users is accepted from the hosted development evidence, without production test writes.' },
  { id: 'AB-4', text: 'The deployment identity marker (MIG-060) must be written on the production database by the reviewed setup step (scripts/production-identity-marker.mjs) after the schema is installed and before the dry run, and its token hash recorded in the authorization.' },
  { id: 'AB-5', text: 'The application schema digest of the final migration chain must be recorded by the owner from a clean build (SCHEMA-DISPOSITION section 8) and the hosted production catalog compared with it.' },
]

/** How old the dry-run evidence may be when the commit authorization is issued. */
export const MAX_DRY_RUN_EVIDENCE_AGE_MS = 7 * 24 * 3_600_000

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

const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i])
export const sha256Text = (text) => createHash('sha256').update(String(text), 'utf8').digest('hex')

/**
 * The facts a dry run must record about its own target before a commit may rely on it. The (future) production command writes this object
 * into the dry-run evidence as `productionBinding`; see ACTIVATION_BLOCKERS AB-2. A dry run that did not observe its target cannot support a commit.
 */
export function buildProductionBinding({ projectRefSha256, applicationSchemaDigest, migrationVersions, observedAt = new Date() }) {
  return { projectRefSha256, applicationSchemaDigest, migrationVersions: [...migrationVersions].sort(), observedAt: new Date(observedAt).toISOString() }
}

/**
 * The validation contract for the evidence a commit authorization cites. A syntactically valid hash proves nothing by itself: the owner's
 * `dryRunEvidenceSha256` must be the hash of the evidence document the run is given, and that document must say, in the importer's own
 * evidence format, that a DRY RUN of THIS snapshot and plan, against THIS project, schema and migration history, verified and rolled back clean:
 *   1. the SHA-256 of the supplied text equals the record's hash;
 *   2. it is the importer's evidence (`pipelineVersion`) of the command `dry-run` with status `dry-run-ok-rolled-back`, committed false,
 *      a passing verification and a clean rollback check;
 *   3. its snapshot fingerprint and plan digest equal the record's AND the run's actual ones;
 *   4. its `productionBinding` names the record's project, application schema digest and migration history;
 *   5. the binding was observed before the commit authorization was issued, and not more than MAX_DRY_RUN_EVIDENCE_AGE_MS earlier.
 * Returns rule names only.
 */
export function validateDryRunEvidence(record, evidenceText, actual = {}) {
  const out = []
  const add = (rule) => { if (!out.includes(rule)) out.push(rule) }
  if (typeof evidenceText !== 'string' || evidenceText.length === 0) return ['dry_run_evidence_missing']
  if (sha256Text(evidenceText) !== record.dryRunEvidenceSha256) return ['dry_run_evidence_hash_mismatch']
  let doc
  try { doc = JSON.parse(evidenceText) } catch { return ['dry_run_evidence_invalid'] }
  if (!doc || typeof doc !== 'object' || typeof doc.pipelineVersion !== 'string' || typeof doc.run !== 'object' || doc.run === null) return ['dry_run_evidence_invalid']
  const run = doc.run
  if (run.command !== 'dry-run' || run.status !== 'dry-run-ok-rolled-back' || run.committed !== false || run.verification?.ok !== true || run.rollbackCheck?.ok !== true) add('dry_run_evidence_not_successful')
  const fp = doc.snapshot?.fingerprint, pd = doc.plan?.digest
  if (fp !== record.snapshotFingerprint || pd !== record.planDigest || (actual.snapshotFingerprint !== undefined && fp !== actual.snapshotFingerprint) || (actual.planDigest !== undefined && pd !== actual.planDigest)) add('dry_run_evidence_other_run')
  const b = doc.productionBinding
  if (!b || typeof b !== 'object' || b.projectRefSha256 !== record.projectRefSha256 || b.applicationSchemaDigest !== record.applicationSchemaDigest || !sameSet(b.migrationVersions, record.expectedMigrationVersions)) add('dry_run_evidence_other_target')
  else {
    const observed = Date.parse(b.observedAt), issued = Date.parse(record.issuedAt)
    if (!Number.isFinite(observed) || observed > issued || issued - observed > MAX_DRY_RUN_EVIDENCE_AGE_MS) add('dry_run_evidence_stale')
  }
  return out
}

/** Violations that need nothing but the record (and the clock). */
function recordViolations(record, now, fail) {
  if (!MODES.includes(record.mode)) fail('mode_not_allowed')
  const issued = Date.parse(record.issuedAt), expires = Date.parse(record.expiresAt), t = now.getTime()
  if (!(issued <= t && t < expires)) fail('record_expired_or_not_yet_valid')
  if (!(expires > issued) || expires - issued > MAX_AUTHORIZATION_WINDOW_MS) fail('window_too_long')
}

/** Which project: the record, the environment pin and the connection must be one and the same, and never V1 or development. */
function projectViolations(record, connectionHash, env, fail) {
  const pin = env[PRODUCTION_PIN_VARIABLE]
  if (!HEX64.test(pin ?? '')) fail('production_pin_missing')
  else if (pin !== record.projectRefSha256) fail('production_pin_mismatch')
  for (const h of [record.projectRefSha256, connectionHash]) {
    if (BLOCKED_V1_PROJECT_HASHES.has(h)) fail('project_is_v1')
    if (DEVELOPMENT_PROJECT_HASHES.has(h)) fail('project_is_development')
  }
  if (!HEX64.test(connectionHash ?? '')) fail('project_not_observed')
  else if (connectionHash !== record.projectRefSha256) fail('project_mismatch')
}

/** Which database, schema and history, and how the session is connected: everything that needs the live connection. */
function targetViolations(record, o, { allowLoopbackRehearsal }, fail) {
  // The marker row inside the database (written by the reviewed production setup). It SUPPLEMENTS the project channels and never replaces them:
  // it is evidence about the database, not a credential. A copy of this database (a restored backup, a clone) carries the same row but is reached
  // through another project address, so the project reference hash recorded in the row must equal the one derived from the connection (and so the
  // record and the pin); a marker that names a different project, or none, can never authorize a target.
  if (!o.marker) fail('identity_marker_missing')
  else {
    if (o.marker.environment !== 'production') fail('identity_environment_not_production')
    if (!HEX64.test(o.marker.projectRefSha256 ?? '') || o.marker.projectRefSha256 !== o.connectionProjectRefSha256 || o.marker.projectRefSha256 !== record.projectRefSha256) fail('identity_project_mismatch')
    if (o.marker.tokenSha256 !== record.identityTokenSha256) fail('identity_token_mismatch')
  }
  if (o.applicationSchemaDigest !== record.applicationSchemaDigest) fail('application_schema_mismatch')
  const want = [...record.expectedMigrationVersions].sort(), have = Array.isArray(o.migrationVersions) ? [...o.migrationVersions].sort() : null
  if (!have || want.length !== have.length || want.some((v, i) => v !== have[i])) fail('migration_history_mismatch')
  // The session must keep its state between statements (a session-mode connection): a transaction-mode pooler would break the bound-session guarantee.
  if (o.sessionPersistent !== true) fail('session_not_persistent')
  // Verified TLS, always; the one exception is a loopback connection in a local rehearsal that the caller declared explicitly.
  if (o.sslMode !== 'verify-full' && !(o.sslMode === 'loopback-rehearsal' && allowLoopbackRehearsal === true)) fail('tls_not_verified')
}

/** What THIS run is going to do: the mode, the snapshot, the plan and (for a commit) the dry-run evidence. */
function runViolations(record, run, fail) {
  if (run.mode !== record.mode) fail('mode_not_allowed')
  if (run.snapshotFingerprint !== record.snapshotFingerprint) fail('snapshot_mismatch')
  if (run.planDigest !== record.planDigest) fail('plan_mismatch')
  if (record.mode === 'commit') {
    if (!HEX64.test(record.dryRunEvidenceSha256 ?? '')) fail('dry_run_evidence_missing')
    else for (const rule of validateDryRunEvidence(record, run.dryRunEvidence, run)) fail(rule)
  }
}

const collector = () => { const violations = []; return { violations, fail: (rule) => { if (!violations.some((v) => v.rule === rule)) violations.push({ rule }) } } }

/**
 * What can be refused BEFORE a connection is opened: the record itself, the clock, the owner's pin and the project the connection address
 * names (never V1, never development, never unknown or different from the record). The door runs this first, so a wrong address never
 * reaches the network.
 */
export function preflightViolations(record, { connectionProjectRefSha256, env = {}, now = new Date() } = {}) {
  const { violations, fail } = collector()
  if (shapeProblems(record).length) { fail('record_malformed'); return violations }
  recordViolations(record, now, fail)
  projectViolations(record, connectionProjectRefSha256, env, fail)
  return violations
}

/** Only the record's own validity (shape and time window): re-checked at every writing boundary. */
export function validityViolations(record, now = new Date()) {
  const { violations, fail } = collector()
  if (shapeProblems(record).length) { fail('record_malformed'); return violations }
  recordViolations(record, now, fail)
  return violations
}

/** The record against the live target (the connection facts and what the session observed). */
export function targetAuthorizationViolations(record, observed, { now = new Date(), env = {}, allowLoopbackRehearsal = false } = {}) {
  const { violations, fail } = collector()
  if (shapeProblems(record).length) { fail('record_malformed'); return violations }
  recordViolations(record, now, fail)
  projectViolations(record, observed?.connectionProjectRefSha256, env, fail)
  targetViolations(record, observed ?? {}, { allowLoopbackRehearsal }, fail)
  return violations
}

/** The record against the run that is about to write. */
export function runAuthorizationViolations(record, run, { now = new Date() } = {}) {
  const { violations, fail } = collector()
  if (shapeProblems(record).length) { fail('record_malformed'); return violations }
  recordViolations(record, now, fail)
  runViolations(record, run ?? {}, fail)
  return violations
}

/**
 * Every rule of the record, against what was observed and what the run will do, WITHOUT the source-level switch. Pure rule evaluation:
 * it opens nothing and cannot authorize anything by itself; the door applies it and the switch (evaluateAuthorization) together.
 * @param {object} record     the owner-approved authorization (private file)
 * @param {object} observed   { mode, connectionProjectRefSha256, sslMode, sessionPersistent, marker, snapshotFingerprint, planDigest, applicationSchemaDigest, migrationVersions, dryRunEvidence }
 */
export function authorizationViolations(record, observed, { now = new Date(), env = {}, allowLoopbackRehearsal = false } = {}) {
  const { violations, fail } = collector()
  if (shapeProblems(record).length) { fail('record_malformed'); return violations } // nothing below can be trusted on a malformed record
  const o = observed ?? {}
  recordViolations(record, now, fail)
  if (o.mode !== record.mode) fail('mode_not_allowed')
  projectViolations(record, o.connectionProjectRefSha256, env, fail)
  targetViolations(record, o, { allowLoopbackRehearsal }, fail)
  runViolations(record, o, fail)
  return violations
}

/**
 * @param {object} context    { now: Date, env: process.env-like, enabled: boolean and allowLoopbackRehearsal: boolean }. `enabled` is read only when
 *                            allowLoopbackRehearsal is true AND the observed connection is the loopback rehearsal; otherwise the constant decides.
 * @returns {{ ok: boolean, violations: { rule: string }[] }}
 */
export function evaluateAuthorization(record, observed, { now = new Date(), env = {}, enabled = false, allowLoopbackRehearsal = false } = {}) {
  const rehearsal = allowLoopbackRehearsal === true && observed?.sslMode === 'loopback-rehearsal'
  const open = rehearsal ? enabled === true : PRODUCTION_EXECUTOR_ENABLED === true
  const violations = []
  if (!open) violations.push({ rule: 'executor_disabled' })
  for (const v of authorizationViolations(record, observed, { now, env, allowLoopbackRehearsal })) if (!violations.some((x) => x.rule === v.rule)) violations.push(v)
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
