// The V1 import pipeline (WP-10): intake -> manifests -> transform -> preflight -> load -> verify.
// Library only; the command line is scripts/v1-import.mjs. Authorized targets: isolated local databases (executors.mjs).
import { readFileSync } from 'node:fs'
import { loadSnapshot } from './snapshot.mjs'
import { transform } from './transform.mjs'
import { validateArtistDecisions, validateVenueDecisions, validateMemberMappings, crossCheckReconciliationReport } from './manifests.mjs'
import { preflightTarget } from './target.mjs'
import { buildLoadScript, transactionGuard, GUARDED_TABLES } from './load-script.mjs'
import { verifyImport, planDigest, captureBaseline, triggerStates } from './verify.mjs'
import { TARGET_LOAD_ORDER } from './transform.mjs'

// Part of the evidence: a change to any transformation, namespace or load order must change this string.
export const PIPELINE_VERSION = 'v1-import/1.1.0'

const lit = (v) => `'${String(v).replace(/'/g, "''")}'`
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

export class StopRun extends Error {
  constructor(stage, problems) { super(`${stage}: ${problems.length} problem(s)`); this.stage = stage; this.problems = problems }
}

/**
 * Stages 1 to 3, no database: intake, manifests, transformation. Returns everything needed to preflight and load.
 * @param {{ snapshotDir: string, artistDecisions?: string, venueDecisions?: string, memberMappings?: string, artistReport?: string, allowFixture?: boolean, strict?: boolean }} o
 */
export function buildPlan(o) {
  const snapshot = loadSnapshot(o.snapshotDir, { strict: o.strict !== false })
  const stop = snapshot.issues.filter((i) => i.severity === 'error')
  if (stop.length) throw new StopRun('snapshot', stop)

  const ctx = { snapshotFingerprint: snapshot.snapshotFingerprint, allowFixture: !!o.allowFixture }
  const manifests = {}
  const manifestStatus = {}
  if (o.artistDecisions) {
    manifests.artistDecisions = validateArtistDecisions(readJson(o.artistDecisions), snapshot.tables, ctx)
    manifestStatus.artistDecisions = { ok: manifests.artistDecisions.ok, approved: manifests.artistDecisions.applied.length, proposed: manifests.artistDecisions.proposed.length, errors: manifests.artistDecisions.errors }
  }
  if (o.venueDecisions) {
    manifests.venueDecisions = validateVenueDecisions(readJson(o.venueDecisions), ctx, snapshot.tables)
    manifestStatus.venueDecisions = { ok: manifests.venueDecisions.ok, approved: manifests.venueDecisions.applied.length, proposed: manifests.venueDecisions.proposed.length, errors: manifests.venueDecisions.errors }
  }
  if (o.memberMappings) {
    const owners = new Set([...snapshot.tables.rsvps.map((r) => r.name), ...snapshot.tables.show_costs.map((r) => r.user_id), ...snapshot.tables.merch_items.map((r) => r.user_id), ...snapshot.tables.user_artists.map((r) => r.user_id)].filter(Boolean))
    const m = validateMemberMappings(readJson(o.memberMappings), owners, ctx)
    manifestStatus.memberMappings = { ok: m.ok, approved: m.approved.length, proposed: m.proposed.length, unresolvedIdentities: m.unresolved, errors: m.errors }
  }
  const bad = Object.entries(manifestStatus).filter(([, s]) => !s.ok)
  if (bad.length) throw new StopRun('manifests', bad.flatMap(([name, s]) => s.errors.map((e) => ({ manifest: name, error: e }))))

  const plan = transform(snapshot.tables, manifests)
  if (plan.report.errors.length) throw new StopRun('transform', plan.report.errors)
  if (o.artistReport) {
    const cross = crossCheckReconciliationReport(readJson(o.artistReport), plan)
    manifestStatus.reconciliationReportCrossCheck = cross
    if (!cross.ok) throw new StopRun('reconciliation-report', cross.problems.map((p) => ({ problem: p })))
  }
  plan.digest = planDigest(plan)
  return { snapshot, plan, manifests, manifestStatus }
}

/** Evidence safe to keep in a report: counts, digests and rule names only. */
export function sanitizedEvidence({ snapshot, plan, manifestStatus }, extra = {}) {
  return {
    pipelineVersion: PIPELINE_VERSION,
    snapshot: { fingerprint: snapshot.snapshotFingerprint, manifestVerified: snapshot.manifest.ok, files: snapshot.manifest.files.length, tables: snapshot.inventory },
    plan: { digest: plan.digest, summary: plan.report.summary, warnings: plan.report.warnings, reviewItems: plan.report.reviewItems, decisionsApplied: plan.report.decisionsApplied.length },
    manifests: manifestStatus,
    ...extra,
  }
}

/**
 * Stages 4 to 6 against an opened executor, as ONE transaction in ONE session:
 *   begin -> guard (settings, table locks) -> target re-check inside the transaction -> baseline -> load body
 *   -> mandatory verification (the same verifyImport the standalone command uses) -> commit, or rollback.
 * A failed verification rolls the whole import back. mode "rollback" (the dry run) always rolls back, after the same checks.
 * After a commit, an independent read-only verification runs in a fresh session; if that fails the result says the import
 * is COMMITTED and needs investigation (it is not a rollback).
 *
 * `beforeTransaction` and `beforeVerify` are test hooks (library only, never reachable from the command line): the first
 * runs after the outer preflight and before the transaction (to simulate a race), the second runs inside the transaction
 * after the load and before verification (to inject corruption).
 * @returns {Promise<{ status: string, committed: boolean, preflight, scriptDigest: string, evidence: object, verification: object, postCommit: object|null }>}
 */
export async function runLoad(built, executor, { mode = 'rollback', expectTargetId, failAfterTable = null, asOf = null, beforeTransaction = null, beforeVerify = null } = {}) {
  if (!['commit', 'rollback'].includes(mode)) throw new Error('mode must be commit or rollback')
  const { snapshot, plan } = built
  const sourceEnums = snapshot.schema.enums
  const preflight = await preflightTarget(executor, { expectTargetId, sourceEnums })
  if (!preflight.ok) throw new StopRun('preflight', preflight.errors)
  if (beforeTransaction) await beforeTransaction(executor)
  const label = `v1-import ${PIPELINE_VERSION} snapshot ${snapshot.snapshotFingerprint.slice(0, 12)} plan ${plan.digest.slice(0, 12)}`
  const { sql: body, digest } = buildLoadScript(plan, { label, failAfterTable })

  let verification = null, evidence = null, committed = false, baseline = null
  await executor.exec('begin;')
  try {
    await executor.exec(transactionGuard())
    // The empty-target and identity guarantees are re-established inside the transaction, after the locks: whatever the
    // outer check saw, this is the state the load will actually run against.
    const inside = await preflightTarget(executor, { expectTargetId, sourceEnums })
    if (!inside.ok) throw new StopRun('preflight-in-transaction', inside.errors)
    baseline = await captureBaseline(executor)
    await executor.exec(body)
    if (beforeVerify) await beforeVerify(executor)
    verification = await verifyImport(executor, plan, snapshot, { phase: 'pre-commit', label, baseline, manifests: built.manifests, asOf })
    evidence = await collectEvidence(executor, plan, label, mode)
    if (mode === 'commit' && verification.ok) { await executor.exec('commit;'); committed = true } else await executor.exec('rollback;')
  } catch (e) {
    if (!committed) { try { await executor.exec('rollback;') } catch { /* the session already ended, which also rolls back */ } }
    throw e
  }
  const base = { committed, preflight, scriptDigest: digest, evidence, verification, postCommit: null }
  if (!committed) {
    // Whatever the reason, nothing may remain: prove it on a fresh session.
    await executor.reconnect()
    const left = await pristineCheck(executor, baseline)
    if (!left.ok) return { ...base, status: 'rollback-not-clean', rollbackCheck: left }
    return { ...base, status: mode === 'commit' ? 'rolled-back-verification-failed' : verification.ok ? 'dry-run-ok-rolled-back' : 'dry-run-verification-failed-rolled-back', rollbackCheck: left }
  }
  const postCommit = await verifyCommitted(built, executor, { label, asOf })
  return { ...base, postCommit, status: postCommit.ok ? 'committed-verified' : 'COMMITTED-POST-COMMIT-VERIFICATION-FAILED' }
}

/** Independent post-commit verification: a fresh session, a read-only transaction, the same checks without the pre-import baseline. */
export async function verifyCommitted(built, executor, { expectTargetId, label = null, asOf = null, identity = false } = {}) {
  await executor.reconnect()
  await executor.exec('begin read only;')
  try {
    if (identity) {
      const pf = await preflightTarget(executor, { expectTargetId, sourceEnums: built.snapshot.schema.enums, requireEmpty: false, readOnly: true })
      if (!pf.ok) throw new StopRun('preflight', pf.errors)
    }
    return await verifyImport(executor, built.plan, built.snapshot, { phase: 'post-commit', label, baseline: null, manifests: built.manifests, asOf })
  } finally { try { await executor.exec('rollback;') } catch { /* read-only transaction already over */ } }
}

/** After a rollback the target must be exactly as before: empty import tables, no import audit event, trigger states unchanged. */
async function pristineCheck(executor, baseline) {
  const rows = await executor.query(GUARDED_TABLES.map((t) => `select ${lit(t)} as t, count(*)::int as n from public.${t}`).join(' union all '))
  const events = await executor.query(`select count(*) filter (where actor_kind = 'migration')::int as migration, count(*) filter (where actor_kind <> 'migration')::int as other from private.audit_events`)
  const triggers = await triggerStates(executor)
  const nonEmpty = rows.filter((r) => r.n > 0).map((r) => r.t)
  const triggersChanged = baseline ? Object.keys({ ...triggers, ...baseline.triggers }).filter((k) => triggers[k] !== baseline.triggers[k]).length : 0
  const auditChanged = baseline ? events[0].migration !== baseline.migrationEvents || events[0].other !== baseline.otherEvents : false
  return { ok: nonEmpty.length === 0 && triggersChanged === 0 && !auditChanged, nonEmptyTables: nonEmpty, triggersChanged, auditChanged }
}

/** Evidence is computed from the open transaction and must agree with the plan; anything missing or malformed stops the run. */
async function collectEvidence(executor, plan, label, mode) {
  const counts = await executor.query(TARGET_LOAD_ORDER.map((t) => `select ${lit(t)} as t, count(*)::int as n from public.${t}`).join(' union all '))
  const li = await executor.query('select count(*)::int as n from public.legacy_identities')
  const ev = await executor.query(`select count(*)::int as n from private.audit_events where actor_kind = 'migration' and summary ->> 'label' = ${lit(label)}`)
  const evidence = { label, mode, counts: Object.fromEntries(counts.map((c) => [c.t, c.n])), legacy_identities: li[0]?.n, audit_import_events: ev[0]?.n }
  const wellFormed = counts.length === TARGET_LOAD_ORDER.length && Number.isInteger(evidence.legacy_identities) && Number.isInteger(evidence.audit_import_events) &&
    TARGET_LOAD_ORDER.every((t) => Number.isInteger(evidence.counts[t]))
  if (!wellFormed) throw new StopRun('evidence', [{ rule: 'import_evidence_missing_or_malformed' }])
  if (evidence.audit_import_events !== 1) throw new StopRun('evidence', [{ rule: 'import_audit_event_count', found: evidence.audit_import_events }])
  return evidence
}
