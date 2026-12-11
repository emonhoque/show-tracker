// The command line behind scripts/v1-import.mjs, as a function: `runCli(argv, options)` returns the process exit code and writes to `io`.
// scripts/v1-import.mjs calls it with the real executor opener and the console. Tests call it with an injected `open` (an executor over a
// test database) to exercise the real command, including the exit-code mapping (outcome.mjs), without a Docker target. The injection
// is a library parameter only: the command line cannot reach it.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildPlan, runLoad, sanitizedEvidence, verifyCommitted, StopRun } from './index.mjs'
import { loadSnapshot } from './snapshot.mjs'
import { openExecutor, TargetRefused, parseTarget } from './executors.mjs'
import { preflightTarget } from './target.mjs'
import { parseCliArgs, assertPrivateOutLocation, UsageError } from './cli.mjs'
import { exitForLoad, exitForFailure, exitAfterEvidenceFailure } from './outcome.mjs'

// Output is best effort once an outcome is known: a closed pipe or a full disk must not replace the outcome.
const quietly = (fn) => { try { fn() } catch { /* nothing more can be done */ } }
const writeOut = (dir, name, value) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), JSON.stringify(value, null, 2)) }

/**
 * @param {string[]} argv
 * @param {{ repoRoot: string, open?: (target: object) => Promise<object>|object, io?: { log: Function, error: Function }, runOptions?: object }} options
 *   `runOptions` is passed to runLoad (library tests only; the command line never sets it).
 * @returns {Promise<number>} the exit code
 */
export async function runCli(argv, { repoRoot, open = openExecutor, io = { log: console.log, error: console.error }, runOptions = {} }) {
  const print = (value) => io.log(JSON.stringify(value, null, 2))
  let privateOut = null
  let code = 0
  try {
    const { command, opts } = parseCliArgs(argv)
    if (opts['private-out']) { assertPrivateOutLocation(opts['private-out'], repoRoot); privateOut = opts['private-out'] }
    const planOptions = () => ({
      snapshotDir: opts.snapshot, artistDecisions: opts['artist-decisions'], venueDecisions: opts['venue-decisions'],
      memberMappings: opts['member-mappings'], artistReport: opts['artist-report'], allowFixture: opts['allow-fixture'] === true,
    })
    if (command === 'inventory') {
      const s = loadSnapshot(opts.snapshot)
      print({ manifestVerified: s.manifest.ok, manifestProblems: s.manifest.problems.map((p) => p.rule), files: s.manifest.files.map((f) => ({ path: f.path, ok: f.ok })), unlisted: s.manifest.unlisted.length, issues: s.issues, fingerprint: s.snapshotFingerprint, tables: s.inventory })
      code = s.issues.some((i) => i.severity === 'error') ? 1 : 0
    } else if (command === 'plan') {
      const built = buildPlan(planOptions())
      const evidence = sanitizedEvidence(built)
      print(evidence)
      if (opts.out) writeOut(opts.out, 'plan-evidence.json', evidence)
      if (privateOut) writeOut(privateOut, 'review-items.json', built.plan.report.privateDetail)
    } else {
      const target = parseTarget(opts.target) // refuses anything that is not an isolated local target before any work starts
      const built = buildPlan(planOptions())
      const executor = await open(target)
      const expectTargetId = opts['expect-target-id']
      const asOf = opts['as-of'] || null
      try {
        if (command === 'preflight') {
          const pf = await preflightTarget(executor, { expectTargetId, sourceEnums: built.snapshot.schema.enums })
          print(pf); code = pf.ok ? 0 : 1
        } else if (command === 'verify') {
          const v = await verifyCommitted(built, executor, { expectTargetId, asOf, identity: true })
          print({ phase: 'post-commit, read-only', ...v, digestResults: undefined })
          if (opts.out) writeOut(opts.out, 'verify-evidence.json', { ...v, digestResults: undefined })
          code = v.ok ? 0 : 1
          if (!v.ok) io.error('VERIFICATION FAILED on the target. If this target holds a committed import, it needs investigation.')
        } else {
          const result = await runLoad(built, executor, { mode: command === 'load' ? 'commit' : 'rollback', expectTargetId, asOf, ...runOptions })
          // The outcome is settled FIRST, from the result alone. Nothing that follows (building or printing the evidence, writing it
          // to disk, closing the session) may change a known outcome, least of all turn a COMMIT that happened into an ordinary failure.
          const outcome = exitForLoad(command, result)
          code = outcome.code
          if (outcome.message) quietly(() => io.error(outcome.message))
          try {
            const evidence = sanitizedEvidence(built, { run: { command, status: result.status, committed: result.committed, retryAllowed: result.retryAllowed, commitConfirmation: result.commitConfirmation ?? null, interruption: result.interruption ?? null, scriptDigest: result.scriptDigest, attempt: result.attempt, preflightInfo: result.preflight.info, warnings: result.preflight.warnings, evidence: result.evidence, verification: result.verification, postCommitVerification: result.postCommit, rollbackCheck: result.rollbackCheck ?? null } })
            print(evidence)
            if (opts.out) writeOut(opts.out, `${command}-evidence.json`, evidence)
          } catch (evidenceError) {
            const after = exitAfterEvidenceFailure(outcome)
            code = after.code
            quietly(() => io.error(`${after.message} (${evidenceError?.name ?? 'Error'}${evidenceError?.sqlstate ? `, SQLSTATE ${evidenceError.sqlstate}` : ''}). The outcome reported above stands.`))
          }
        }
      } finally { try { await executor.close() } catch { /* closing cannot change a settled outcome; the session is already unusable */ } }
    }
  } catch (e) {
    if (e instanceof StopRun) { io.error(JSON.stringify({ stopped: e.stage, problems: e.problems }, null, 2)); code = 2 }
    else if (e instanceof TargetRefused) { io.error(`REFUSED: ${e.message}`); code = 3 }
    else if (e instanceof UsageError) { io.error(`USAGE: ${e.message}`); code = 1 }
    else {
      // Unexpected failure: the terminal gets the class and an SQLSTATE at most. The full message may hold names, paths or SQL
      // detail, so it goes only to --private-out when one was given.
      io.error(`ERROR: unexpected failure (${e?.name ?? 'Error'}${e?.sqlstate ? `, SQLSTATE ${e.sqlstate}` : ''}).${privateOut ? ' Detail written to --private-out.' : ' Rerun with --private-out <dir> for the detail.'}`)
      if (privateOut) { try { writeOut(privateOut, 'error-detail.json', { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? '') }) } catch { /* nothing more to do */ } }
      code = 1
    }
    // A failure that carries a rollback check whose result is not "clean" (or that could not be obtained) is never an ordinary
    // failure, whatever stopped the run: it takes precedence, with the investigation warning.
    const override = exitForFailure(e)
    if (override) { io.error(override.message); code = override.code }
  }
  return code
}
