// The V1 import pipeline (WP-10): intake -> manifests -> transform -> preflight -> load -> verify.
// Library only; the command line is scripts/v1-import.mjs. Authorized targets: isolated local databases (executors.mjs).
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { loadSnapshot } from './snapshot.mjs'
import { transform } from './transform.mjs'
import { validateArtistDecisions, validateVenueDecisions, validateMemberMappings, crossCheckReconciliationReport } from './manifests.mjs'
import { preflightTarget } from './target.mjs'
import { buildLoadScript, transactionGuard, GUARDED_TABLES } from './load-script.mjs'
import { verifyImport, planDigest, captureBaseline, triggerStates } from './verify.mjs'
import { TARGET_LOAD_ORDER } from './transform.mjs'
import { SessionLost, CommitOutcomeUncertain, CommitRejected } from './executors.mjs'

// Part of the evidence: a change to any transformation, namespace or load order must change this string.
export const PIPELINE_VERSION = 'v1-import/1.1.0'

// Stages before the pre-import baseline exists (and before anything is written): a run lost or stopped here has nothing to compare with.
const PRE_BASELINE_STAGES = new Set(['begin', 'guard', 'target-recheck'])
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
 *
 * Every statement of the transaction goes to the session that opened it (executors.mjs). If that session ends, no statement
 * runs anywhere else, and the outcome is settled explicitly on a new session whose target identity is checked again:
 *   - lost before COMMIT was sent: the server rolled the transaction back; the target is proved pristine ("interrupted-rolled-back");
 *   - lost while COMMIT was awaiting confirmation: the outcome is read from the database (the import's audit event is written in
 *     the same transaction, so it exists exactly when the commit happened). Established committed, the run continues to the
 *     independent verification; established not committed, it is a confirmed rollback; not established (the new session or the
 *     old backend cannot be checked) it is "COMMIT-OUTCOME-UNCERTAIN" and nothing may be retried until `verify` or a manual
 *     inspection shows the real state.
 * After a confirmed commit, an independent read-only verification runs in a fresh session; a failed verification, or an
 * exception during it, is reported as COMMITTED and needing investigation, never as a rollback.
 *
 * Every run has its own attempt id. The import's audit event carries the content label (pipeline version, snapshot, plan) plus that
 * id, so a run recognises only ITS OWN event: a second importer of the identical plan, or an earlier attempt, can never be mistaken
 * for it when an interrupted run settles. The script digest covers the deterministic load content and not the attempt id.
 *
 * `beforeTransaction` and `beforeVerify` are test hooks (library only, never reachable from the command line): the first
 * runs after the outer preflight and before the transaction (to simulate a race), the second runs inside the transaction
 * after the load and before verification (to inject corruption).
 * @returns {Promise<{ status: string, committed: boolean|null, retryAllowed: boolean, preflight, scriptDigest: string, evidence: object, verification: object, postCommit: object|null }>}
 */
export async function runLoad(built, executor, { mode = 'rollback', expectTargetId, failAfterTable = null, asOf = null, beforeTransaction = null, beforeVerify = null, settle = {}, attemptId = randomUUID() } = {}) {
  if (!['commit', 'rollback'].includes(mode)) throw new Error('mode must be commit or rollback')
  const { snapshot, plan } = built
  const sourceEnums = snapshot.schema.enums
  // An executor that carries an authorization (the production door) must approve THIS run (its mode, snapshot and plan) before anything is read from
  // or written to the target. The importer does not know what an authorization is: it only reports what it is about to do.
  if (typeof executor.authorizeRun === 'function') await executor.authorizeRun({ mode, snapshotFingerprint: snapshot.snapshotFingerprint, planDigest: plan.digest })
  const preflight = await preflightTarget(executor, { expectTargetId, sourceEnums })
  if (!preflight.ok) throw new StopRun('preflight', preflight.errors)
  if (beforeTransaction) await beforeTransaction(executor)
  const contentLabel = `v1-import ${PIPELINE_VERSION} snapshot ${snapshot.snapshotFingerprint.slice(0, 12)} plan ${plan.digest.slice(0, 12)}`
  const label = `${contentLabel} attempt ${attemptId}` // this run's audit event, and nobody else's
  const { sql: body, digest } = buildLoadScript(plan, { label: contentLabel, attemptLabel: label, failAfterTable })
  const ctx = { executor, label, expectTargetId, sourceEnums, settle }

  let verification = null, evidence = null, baseline = null, stage = 'begin', rolledBack = null
  const base = () => ({ preflight, scriptDigest: digest, attempt: { id: attemptId, label, contentLabel }, evidence, verification, postCommit: null, stage })
  try {
    await executor.beginTransaction()
    stage = 'guard'
    await executor.exec(transactionGuard())
    // The empty-target and identity guarantees are re-established inside the transaction, after the locks: whatever the
    // outer check saw, this is the state the load will actually run against.
    stage = 'target-recheck'
    const inside = await preflightTarget(executor, { expectTargetId, sourceEnums })
    if (!inside.ok) throw new StopRun('preflight-in-transaction', inside.errors)
    baseline = await captureBaseline(executor)
    stage = 'load'
    await executor.exec(body)
    stage = 'loaded'
    if (beforeVerify) await beforeVerify(executor)
    stage = 'verification'
    verification = await verifyImport(executor, plan, snapshot, { phase: 'pre-commit', label, baseline, manifests: built.manifests, asOf })
    evidence = await collectEvidence(executor, plan, label, mode)
    stage = 'before-commit'
    if (mode === 'commit' && verification.ok) { stage = 'commit'; await executor.commitTransaction() } else { stage = 'rollback'; rolledBack = await executor.rollbackTransaction() }
  } catch (e) {
    if (e instanceof CommitOutcomeUncertain) return await settleUncertainCommit(built, ctx, baseline, base(), asOf)
    if (e instanceof CommitRejected) { executor.discardLostTransaction(); return await settleRolledBack(ctx, baseline, { ...base(), stage: 'commit-rejected' }, mode, verification, 'rolled-back-commit-rejected') }
    if (e instanceof SessionLost) return await settleLostBeforeCommit(ctx, baseline, base())
    // Any other failure (a stop, a server error that ended the session): roll back on the bound session, prove the target is
    // pristine, then report the original failure.
    const outcome = await executor.rollbackTransaction().catch(() => 'session-lost')
    if (outcome === 'session-lost') executor.discardLostTransaction()
    // Before the load nothing of this run was written, so there is no baseline to restore: what is proved is that the run left no
    // trace and the target identity holds (a target that was refused for not being empty is not a rollback failure). From the load on,
    // the captured baseline must be present and match, or the rollback is not reported as restoring the original state.
    const left = (PRE_BASELINE_STAGES.has(stage) ? confirmNothingWritten(ctx) : confirmPristine(ctx, baseline, { baselineRequired: true })).catch((error) => ({ ok: false, error: error?.name ?? 'Error' }))
    throw Object.assign(e, { rollbackCheck: await left })
  }
  // Settled outside the try: a failure while settling must not be mistaken for a failure of the load.
  if (rolledBack === 'session-lost') return await settleLostBeforeCommit(ctx, baseline, base())
  if (rolledBack) return await settleRolledBack(ctx, baseline, base(), mode, verification)
  return await finishCommitted(built, ctx, { ...base(), committed: true, commitConfirmation: 'confirmed' }, asOf)
}

/** The transaction ended (rolled back on its own session, or a dry run): prove on a fresh session that nothing remains. */
async function settleRolledBack(ctx, baseline, base, mode, verification, rolledBackStatus = null) {
  const left = await confirmPristine(ctx, baseline, { baselineRequired: !PRE_BASELINE_STAGES.has(base.stage) }).catch((error) => ({ ok: false, error: error?.name ?? 'Error' }))
  const common = { ...base, committed: false, retryAllowed: left.ok, rollbackCheck: left }
  if (!left.ok) return { ...common, status: 'rollback-not-clean' }
  return { ...common, status: rolledBackStatus ?? (mode === 'commit' ? 'rolled-back-verification-failed' : verification?.ok ? 'dry-run-ok-rolled-back' : 'dry-run-verification-failed-rolled-back') }
}

/** The session ended before COMMIT was sent: the server rolled the transaction back. Establish that on a new session. */
async function settleLostBeforeCommit(ctx, baseline, base) {
  const info = ctx.executor.discardLostTransaction()
  const state = await establishState(ctx, info)
  if (state.established && state.committed === false) {
    const left = await confirmPristine(ctx, baseline, { reconnect: false, baselineRequired: !PRE_BASELINE_STAGES.has(base.stage) }).catch((error) => ({ ok: false, error: error?.name ?? 'Error' }))
    return { ...base, committed: false, retryAllowed: left.ok, status: left.ok ? 'interrupted-rolled-back' : 'rollback-not-clean', rollbackCheck: left, interruption: { stage: base.stage, session: 'lost-before-commit', state } }
  }
  // Even without a COMMIT, an unconfirmed state is reported honestly: it is not called a rollback.
  return { ...base, committed: state.established ? true : null, retryAllowed: false, status: state.established ? 'COMMITTED-UNEXPECTEDLY' : 'interrupted-rollback-unconfirmed', interruption: { stage: base.stage, session: 'lost-before-commit', state } }
}

/** The connection ended while COMMIT awaited confirmation. */
async function settleUncertainCommit(built, ctx, baseline, base, asOf) {
  const info = ctx.executor.discardLostTransaction()
  const state = await establishState(ctx, info)
  const interruption = { stage: 'commit', session: 'lost-awaiting-commit', state }
  if (!state.established) return { ...base, committed: null, retryAllowed: false, status: 'COMMIT-OUTCOME-UNCERTAIN', interruption }
  if (state.committed) return await finishCommitted(built, ctx, { ...base, committed: true, commitConfirmation: 'recovered-after-connection-loss', interruption }, asOf)
  // The pre-import baseline is passed on: a rollback is only reported as restoring the original state when it was compared with it.
  const left = await confirmPristine(ctx, baseline, { reconnect: false, baselineRequired: true }).catch((error) => ({ ok: false, error: error?.name ?? 'Error' }))
  return { ...base, committed: false, retryAllowed: left.ok, status: left.ok ? 'interrupted-rolled-back' : 'rollback-not-clean', rollbackCheck: left, interruption }
}

/** A confirmed commit: the independent verification, whose failure or exception is reported as a committed import to investigate. */
async function finishCommitted(built, ctx, base, asOf) {
  let postCommit
  try {
    postCommit = await verifyCommitted(built, ctx.executor, { expectTargetId: ctx.expectTargetId, label: ctx.label, asOf, identity: true })
  } catch (error) {
    // The data is committed; only the check could not complete. Name the class of failure and nothing that could hold data.
    return { ...base, retryAllowed: false, postCommit: { ok: false, error: error?.name ?? 'Error', sqlstate: error?.sqlstate ?? null }, status: 'COMMITTED-POST-COMMIT-VERIFICATION-ERROR' }
  }
  return { ...base, retryAllowed: false, postCommit, status: postCommit.ok ? 'committed-verified' : 'COMMITTED-POST-COMMIT-VERIFICATION-FAILED' }
}

/**
 * Reads what the lost transaction left behind, on a NEW session (explicit reconnect, identity checked again): the old backend
 * must be gone (otherwise it may still be finishing), then the import's audit event, written inside the same transaction,
 * says whether the commit happened. Returns { established: false, reason } whenever any step cannot be completed.
 */
async function establishState(ctx, info) {
  const { executor, label, expectTargetId, sourceEnums } = ctx
  const { attempts = 40, waitMs = 500 } = ctx.settle
  try {
    await executor.reconnect()
    const identity = await preflightTarget(executor, { expectTargetId, sourceEnums, requireEmpty: false, readOnly: true })
    if (!identity.ok) return { established: false, reason: 'target-identity-not-confirmed' }
    // `info` is null when the session was lost before any transaction began: there is no backend to wait for.
    let ended = info === null
    for (let i = 0; i < attempts && !ended; i++) { ended = await executor.backendEnded(info); if (!ended) await new Promise((r) => setTimeout(r, waitMs)) }
    if (!ended) return { established: false, reason: 'old-backend-still-running' }
    const [{ n }] = await executor.query(`select count(*)::int as n from private.audit_events where actor_kind = 'migration' and summary ->> 'label' = ${lit(label)}`)
    if (n === 0) return { established: true, committed: false }
    if (n === 1) return { established: true, committed: true }
    return { established: false, reason: 'import-event-count-unexpected' }
  } catch (error) {
    return { established: false, reason: 'state-check-failed', error: error?.name ?? 'Error' }
  }
}

/** A new session, identity checked again, and the target proved pristine: every table empty, no import event, triggers as before. */
async function confirmPristine(ctx, baseline, { reconnect = true, baselineRequired = false } = {}) {
  const { executor, expectTargetId, sourceEnums } = ctx
  if (reconnect) await executor.reconnect()
  const pf = await preflightTarget(executor, { expectTargetId, sourceEnums })
  const left = await pristineCheck(executor, baseline, ctx.label)
  // When the run had captured a baseline, the comparison with it is part of the claim: without it the target is not called restored.
  const baselineMissing = baselineRequired && !left.baselineCompared
  return { ...left, ok: left.ok && pf.ok && !baselineMissing, identityAndEmptyCheck: pf.ok, problems: [...pf.errors.map((x) => x.rule), ...(baselineMissing ? ['baseline_comparison_not_performed'] : [])] }
}

/**
 * The run was stopped before it wrote anything (before the load): on a new session, the target identity holds and this attempt's audit
 * event does not exist. This is not a claim that a baseline was restored, because none had been captured; the target may legitimately
 * hold data (that may be why the run stopped).
 */
async function confirmNothingWritten(ctx) {
  const { executor, expectTargetId, sourceEnums, label } = ctx
  await executor.reconnect()
  const pf = await preflightTarget(executor, { expectTargetId, sourceEnums, requireEmpty: false, readOnly: true })
  const [{ n }] = await executor.query(`select count(*)::int as n from private.audit_events where actor_kind = 'migration' and summary ->> 'label' = ${lit(label)}`)
  return { ok: pf.ok && n === 0, scope: 'before-any-write', baselineCompared: false, identityAndEmptyCheck: pf.ok, ownImportEvents: n, problems: pf.errors.map((x) => x.rule) }
}

/** Independent post-commit verification: a fresh session, a read-only transaction, the same checks without the pre-import baseline. */
export async function verifyCommitted(built, executor, { expectTargetId, label = null, asOf = null, identity = false } = {}) {
  await executor.reconnect()
  await executor.beginTransaction({ readOnly: true })
  try {
    if (identity) {
      const pf = await preflightTarget(executor, { expectTargetId, sourceEnums: built.snapshot.schema.enums, requireEmpty: false, readOnly: true })
      if (!pf.ok) throw new StopRun('preflight', pf.errors)
    }
    return await verifyImport(executor, built.plan, built.snapshot, { phase: 'post-commit', label, baseline: null, manifests: built.manifests, asOf })
  } finally { await executor.rollbackTransaction().catch(() => 'session-lost') }
}

/** After a rollback the target must be exactly as before: empty import tables, no import audit event, trigger states unchanged. */
async function pristineCheck(executor, baseline, label) {
  const rows = await executor.query(GUARDED_TABLES.map((t) => `select ${lit(t)} as t, count(*)::int as n from public.${t}`).join(' union all '))
  const events = await executor.query(`select count(*) filter (where actor_kind = 'migration')::int as migration, count(*) filter (where actor_kind <> 'migration')::int as other from private.audit_events`)
  const triggers = await triggerStates(executor)
  const nonEmpty = rows.filter((r) => r.n > 0).map((r) => r.t)
  const [{ own, any }] = await executor.query(`select count(*) filter (where summary ->> 'label' = ${lit(label)})::int as own, count(*)::int as any from private.audit_events where actor_kind = 'migration' and summary ->> 'label' like 'v1-import %'`)
  const triggersChanged = baseline ? Object.keys({ ...triggers, ...baseline.triggers }).filter((k) => triggers[k] !== baseline.triggers[k]).length : 0
  const auditChanged = baseline ? events[0].migration !== baseline.migrationEvents || events[0].other !== baseline.otherEvents : false
  // ownImportEvents: this attempt's event must not exist. importEvents: any import event (another importer's commit shows here).
  return { ok: nonEmpty.length === 0 && triggersChanged === 0 && !auditChanged && own === 0, baselineCompared: !!baseline, nonEmptyTables: nonEmpty, triggersChanged, auditChanged, ownImportEvents: own, importEvents: any }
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
