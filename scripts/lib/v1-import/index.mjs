// The V1 import pipeline (WP-10): intake -> manifests -> transform -> preflight -> load -> verify.
// Library only; the command line is scripts/v1-import.mjs. Authorized targets: isolated local databases (executors.mjs).
import { readFileSync } from 'node:fs'
import { loadSnapshot } from './snapshot.mjs'
import { transform } from './transform.mjs'
import { validateArtistDecisions, validateVenueDecisions, validateMemberMappings, crossCheckReconciliationReport } from './manifests.mjs'
import { preflightTarget } from './target.mjs'
import { buildLoadScript } from './load-script.mjs'
import { verifyImport, planDigest } from './verify.mjs'

// Part of the evidence: a change to any transformation, namespace or load order must change this string.
export const PIPELINE_VERSION = 'v1-import/1.0.0'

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
    manifests.venueDecisions = validateVenueDecisions(readJson(o.venueDecisions), ctx)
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
 * Stages 4 to 6 against an opened executor. mode "rollback" is the no-write dry run; "commit" persists.
 * @returns {Promise<{ preflight, scriptDigest, evidence: object|null, verification: object|null }>}
 */
export async function runLoad(built, executor, { mode = 'rollback', expectTargetId, failAfterTable = null, asOf = null } = {}) {
  const { snapshot, plan } = built
  const preflight = await preflightTarget(executor, { expectTargetId, sourceEnums: snapshot.schema.enums })
  if (!preflight.ok) throw new StopRun('preflight', preflight.errors)
  const label = `v1-import ${PIPELINE_VERSION} snapshot ${snapshot.snapshotFingerprint.slice(0, 12)} plan ${plan.digest.slice(0, 12)}`
  const { sql, digest } = buildLoadScript(plan, { label, mode, failAfterTable })
  const lines = await executor.exec(sql)
  const marker = lines.find((l) => l.startsWith('@@IMPORT-EVIDENCE@@'))
  const evidence = marker ? JSON.parse(marker.slice('@@IMPORT-EVIDENCE@@'.length)) : null
  let verification = null
  if (mode === 'commit') {
    verification = await verifyImport(executor, plan, snapshot, { venueMergesApplied: (built.manifests.venueDecisions?.applied ?? []).some((d) => d.kind === 'merge_groups'), asOf })
  }
  return { preflight, scriptDigest: digest, evidence, verification }
}
