#!/usr/bin/env node
// V1 -> V2 historical import (WP-10). Authorized targets: isolated LOCAL databases only (see scripts/lib/v1-import/executors.mjs).
//
//   node scripts/v1-import.mjs inventory --snapshot <dir>
//   node scripts/v1-import.mjs plan      --snapshot <dir> [--artist-decisions f] [--venue-decisions f] [--member-mappings f] [--artist-report f] [--out dir] [--private-out dir] [--allow-fixture]
//   node scripts/v1-import.mjs preflight --snapshot <dir> --target docker:<container> --expect-target-id <id>
//   node scripts/v1-import.mjs dry-run   --snapshot <dir> --target ... --expect-target-id <id> [plan options]   (full verification, then ROLLS BACK)
//   node scripts/v1-import.mjs load      --snapshot <dir> --target ... --expect-target-id <id> --commit [plan options]
//   node scripts/v1-import.mjs verify    --snapshot <dir> --target ... --expect-target-id <id> [plan options]   (read-only, after a commit)
//
// The snapshot is only read. Manifests are private files kept outside Git. Terminal output and --out are sanitized (counts,
// digests, rule names). --private-out receives name-bearing review detail and error detail, and must be outside Git.
// Exit codes: 0 ok; 1 usage error or failed verification (rolled back); 2 stopped before any write; 3 target refused;
//             4 COMMITTED import whose independent verification failed or could not complete (investigate); 5 rollback left state behind;
//             6 the session was lost and the outcome is NOT established (a COMMIT may or may not have happened): do not retry, run
//               `verify` or inspect the target first. A lost session whose rollback was proved clean exits 1 (a retry is safe).
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPlan, runLoad, sanitizedEvidence, verifyCommitted, StopRun } from './lib/v1-import/index.mjs'
import { loadSnapshot } from './lib/v1-import/snapshot.mjs'
import { openExecutor, parseTarget, TargetRefused } from './lib/v1-import/executors.mjs'
import { preflightTarget } from './lib/v1-import/target.mjs'
import { parseCliArgs, assertPrivateOutLocation, UsageError } from './lib/v1-import/cli.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const print = (value) => console.log(JSON.stringify(value, null, 2))
const writeOut = (dir, name, value) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), JSON.stringify(value, null, 2)) }
let privateOut = null

try {
  const { command, opts } = parseCliArgs(process.argv.slice(2))
  if (opts['private-out']) { assertPrivateOutLocation(opts['private-out'], repoRoot); privateOut = opts['private-out'] }
  const planOptions = () => ({
    snapshotDir: opts.snapshot, artistDecisions: opts['artist-decisions'], venueDecisions: opts['venue-decisions'],
    memberMappings: opts['member-mappings'], artistReport: opts['artist-report'], allowFixture: opts['allow-fixture'] === true,
  })
  if (command === 'inventory') {
    const s = loadSnapshot(opts.snapshot)
    print({ manifestVerified: s.manifest.ok, manifestProblems: s.manifest.problems.map((p) => p.rule), files: s.manifest.files.map((f) => ({ path: f.path, ok: f.ok })), unlisted: s.manifest.unlisted.length, issues: s.issues, fingerprint: s.snapshotFingerprint, tables: s.inventory })
    process.exitCode = s.issues.some((i) => i.severity === 'error') ? 1 : 0
  } else if (command === 'plan') {
    const built = buildPlan(planOptions())
    const evidence = sanitizedEvidence(built)
    print(evidence)
    if (opts.out) writeOut(opts.out, 'plan-evidence.json', evidence)
    if (privateOut) writeOut(privateOut, 'review-items.json', built.plan.report.privateDetail)
  } else {
    const target = parseTarget(opts.target) // refuses anything that is not an isolated local target before any work starts
    const built = buildPlan(planOptions())
    const executor = await openExecutor(target)
    const expectTargetId = opts['expect-target-id']
    const asOf = opts['as-of'] || null
    try {
      if (command === 'preflight') {
        const pf = await preflightTarget(executor, { expectTargetId, sourceEnums: built.snapshot.schema.enums })
        print(pf); process.exitCode = pf.ok ? 0 : 1
      } else if (command === 'verify') {
        const v = await verifyCommitted(built, executor, { expectTargetId, asOf, identity: true })
        print({ phase: 'post-commit, read-only', ...v, digestResults: undefined })
        if (opts.out) writeOut(opts.out, 'verify-evidence.json', { ...v, digestResults: undefined })
        process.exitCode = v.ok ? 0 : 1
        if (!v.ok) console.error('VERIFICATION FAILED on the target. If this target holds a committed import, it needs investigation.')
      } else {
        const result = await runLoad(built, executor, { mode: command === 'load' ? 'commit' : 'rollback', expectTargetId, asOf })
        const evidence = sanitizedEvidence(built, { run: { command, status: result.status, committed: result.committed, retryAllowed: result.retryAllowed, commitConfirmation: result.commitConfirmation ?? null, interruption: result.interruption ?? null, scriptDigest: result.scriptDigest, preflightInfo: result.preflight.info, warnings: result.preflight.warnings, evidence: result.evidence, verification: result.verification, postCommitVerification: result.postCommit, rollbackCheck: result.rollbackCheck ?? null } })
        print(evidence)
        if (opts.out) writeOut(opts.out, `${command}-evidence.json`, evidence)
        if (['COMMITTED-POST-COMMIT-VERIFICATION-FAILED', 'COMMITTED-POST-COMMIT-VERIFICATION-ERROR'].includes(result.status)) { console.error('THE IMPORT IS COMMITTED and its independent verification failed or could not complete. Investigate before using this target.'); process.exitCode = 4 }
        else if (result.status === 'COMMIT-OUTCOME-UNCERTAIN') { console.error('The connection ended while COMMIT was awaiting confirmation and the outcome could not be established. Do NOT retry. Run "verify" against the target, or inspect it, to learn the real state.'); process.exitCode = 6 }
        else if (result.status === 'interrupted-rollback-unconfirmed' || result.status === 'COMMITTED-UNEXPECTEDLY') { console.error('The database session ended and the state of the target could not be confirmed. Do NOT retry until the target has been inspected.'); process.exitCode = 6 }
        else if (result.status === 'rollback-not-clean') { console.error('The rollback left state behind. Do not use this target.'); process.exitCode = 5 }
        else if (result.status === 'interrupted-rolled-back') { console.error('The database session ended before COMMIT; the target was proved unchanged. Nothing was committed.'); process.exitCode = 1 }
        else if (!result.verification?.ok) { console.error('Verification failed: the transaction was rolled back and nothing was committed.'); process.exitCode = 1 }
      }
    } finally { await executor.close() }
  }
} catch (e) {
  if (e instanceof StopRun) { console.error(JSON.stringify({ stopped: e.stage, problems: e.problems }, null, 2)); process.exitCode = 2 }
  else if (e instanceof TargetRefused) { console.error(`REFUSED: ${e.message}`); process.exitCode = 3 }
  else if (e instanceof UsageError) { console.error(`USAGE: ${e.message}`); process.exitCode = 1 }
  else {
    // Unexpected failure: the terminal gets the class and an SQLSTATE at most. The full message may hold names, paths or SQL
    // detail, so it goes only to --private-out when one was given.
    console.error(`ERROR: unexpected failure (${e?.name ?? 'Error'}${e?.sqlstate ? `, SQLSTATE ${e.sqlstate}` : ''}).${privateOut ? ' Detail written to --private-out.' : ' Rerun with --private-out <dir> for the detail.'}`)
    if (privateOut) { try { writeOut(privateOut, 'error-detail.json', { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? '') }) } catch { /* nothing more to do */ } }
    process.exitCode = 1
  }
}
