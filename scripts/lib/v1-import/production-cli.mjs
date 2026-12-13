// The PRODUCTION command of the historical import (AB-2, Bundle 8, EX-1): scripts/v1-import-production.mjs calls `runProductionCli`.
//
// It is a separate entry point from scripts/v1-import.mjs on purpose: the isolated-target command line still cannot import the production
// door (tests/import/v1-import-production.test.mjs pins that). The ONLY way this module reaches a database is openProductionExecutor
// (remote-executor.mjs), which applies every gate of the authorization (and, were PRODUCTION_EXECUTOR_ENABLED false again, refuses every
// target) before any password is read or any process starts. This module adds no gate and removes none: it loads the owner's files, builds the plan, opens the door, and runs the rehearsed
// sequence through it.
//
//   preflight  read-only: the target is the approved, empty `V2 Prod` (any valid authorization record)
//   dry-run    the full load and verification in ONE transaction that always rolls back (authorization mode "dry-run"); writes
//              dry-run-evidence.json into --out with the `productionBinding` observed through the door's own session, and prints its SHA-256
//              (the value the owner puts in the commit authorization as dryRunEvidenceSha256)
//   load       --commit only, with a commit authorization and --dry-run-evidence <that file>; the importer's own post-commit verification runs
//   verify     read-only, after a commit (independent check in a fresh session)
//
// Exit codes are the importer's (outcome.mjs), with 3 for every refusal of the target or the authorization (ProductionRefused, TargetRefused).
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildPlan, runLoad, sanitizedEvidence, verifyCommitted, StopRun } from './index.mjs'
import { preflightTarget } from './target.mjs'
import { TargetRefused } from './executors.mjs'
import { UsageError, assertPrivateOutLocation } from './cli.mjs'
import { exitForLoad, exitForFailure, exitAfterEvidenceFailure } from './outcome.mjs'
import { openProductionExecutor } from './remote-executor.mjs'
import { observeTarget } from './production-observation.mjs'
import { ProductionRefused, buildProductionBinding, projectRefFromConnection, projectRefHash, sha256Text } from './production-authorization.mjs'

const PLAN_OPTIONS = ['snapshot', 'artist-decisions', 'venue-decisions', 'member-mappings', 'artist-report']
const COMMON = [...PLAN_OPTIONS, 'connection', 'authorization', 'out', 'private-out', 'as-of']
export const PRODUCTION_COMMANDS = {
  preflight: { options: COMMON, flags: [] },
  'dry-run': { options: COMMON, flags: [], required: ['out'] },
  load: { options: [...COMMON, 'dry-run-evidence'], flags: ['commit'], required: ['commit', 'dry-run-evidence'] },
  verify: { options: COMMON, flags: [] },
}
// The connection file names the target and where the password comes from. It never holds the password itself.
export const CONNECTION_KEYS = ['host', 'port', 'user', 'database', 'passwordVariable', 'sslMode', 'sslRootCert']

/** Strict parsing, as cli.mjs does for the isolated door: unknown, repeated or valueless options are refused; `--commit` takes no value. */
export function parseProductionArgs(argv) {
  const [command, ...rest] = argv
  const spec = PRODUCTION_COMMANDS[command]
  if (!spec) throw new UsageError(`Commands: ${Object.keys(PRODUCTION_COMMANDS).join(', ')}.`)
  const opts = {}
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]
    if (!token.startsWith('--')) throw new UsageError('Unexpected argument (a value must follow its option).')
    const eq = token.indexOf('=')
    const name = token.slice(2, eq === -1 ? undefined : eq)
    if (name in opts) throw new UsageError(`--${name} is given twice.`)
    if (spec.flags.includes(name)) {
      if (eq !== -1) throw new UsageError(`--${name} is a flag and takes no value.`)
      opts[name] = true
    } else if (spec.options.includes(name)) {
      const value = eq !== -1 ? token.slice(eq + 1) : rest[i + 1]
      if (value === undefined || value === '' || (eq === -1 && value.startsWith('--'))) throw new UsageError(`--${name} needs a value.`)
      if (eq === -1) i++
      opts[name] = value
    } else throw new UsageError(`--${name} is not an option of "${command}".`)
  }
  for (const k of ['snapshot', 'connection', 'authorization']) if (!opts[k]) throw new UsageError(`--${k} is required.`)
  for (const k of spec.required ?? []) if (!opts[k]) throw new UsageError(k === 'commit' ? '"load" writes to production: add --commit to confirm, or use dry-run.' : `--${k} is required for "${command}".`)
  if (opts['as-of'] && Number.isNaN(Date.parse(opts['as-of']))) throw new UsageError('--as-of must be a timestamp.')
  return { command, opts }
}

const readJson = (path, what) => {
  let text
  try { text = readFileSync(path, 'utf8') } catch { throw new UsageError(`The ${what} file cannot be read.`) }
  try { return JSON.parse(text) } catch { throw new UsageError(`The ${what} file is not valid JSON.`) }
}

/** The connection description: known keys only, so a password or a URL cannot be smuggled in through the file. */
export function readConnectionFile(path) {
  const c = readJson(path, 'connection')
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new UsageError('The connection file must hold one JSON object.')
  const extra = Object.keys(c).filter((k) => !CONNECTION_KEYS.includes(k))
  if (extra.length) throw new UsageError(`The connection file has keys that are not allowed (${extra.length}); it may name only ${CONNECTION_KEYS.join(', ')}. Never put a password in it.`)
  return c
}

/** The project hash the connection address names (the door derives the same value itself and compares it with the record and the pin). */
const projectHashOf = (connection) => { const ref = projectRefFromConnection(connection); return ref ? projectRefHash(ref) : null }

const quietly = (fn) => { try { fn() } catch { /* output after a settled outcome is best effort */ } }
const writeJsonFile = (dir, name, value) => { mkdirSync(dir, { recursive: true }); const text = JSON.stringify(value, null, 2); writeFileSync(join(dir, name), text); return text }

/**
 * @param {string[]} argv
 * @param {{ repoRoot: string, env?: object, io?: { log: Function, error: Function }, openDoor?: Function, deriveProjectHash?: Function, runOptions?: object }} options
 *   `openDoor` and `deriveProjectHash` are library parameters for the loopback rehearsal tests only; the command line never sets them, so the
 *   default door (openProductionExecutor with no `enabled` and no rehearsal flag) is the only one a real run can use.
 * @returns {Promise<number>} the exit code
 */
export async function runProductionCli(argv, { repoRoot, env = process.env, io = { log: console.log, error: console.error }, openDoor = openProductionExecutor, deriveProjectHash = projectHashOf, runOptions = {} }) {
  const print = (value) => io.log(JSON.stringify(value, null, 2))
  let privateOut = null
  let code = 0
  try {
    const { command, opts } = parseProductionArgs(argv)
    if (opts['private-out']) { assertPrivateOutLocation(opts['private-out'], repoRoot); privateOut = opts['private-out'] }
    if (opts.out && existsSync(join(opts.out, `${command}-evidence.json`))) throw new UsageError(`--out already holds ${command}-evidence.json; give a new folder (evidence is never overwritten).`)
    const connection = readConnectionFile(opts.connection)
    const authorization = readJson(opts.authorization, 'authorization')
    let dryRunEvidence = null
    if (command === 'load') { try { dryRunEvidence = readFileSync(opts['dry-run-evidence'], 'utf8') } catch { throw new UsageError('The dry-run evidence file cannot be read.') } }
    const built = buildPlan({
      snapshotDir: opts.snapshot, artistDecisions: opts['artist-decisions'], venueDecisions: opts['venue-decisions'],
      memberMappings: opts['member-mappings'], artistReport: opts['artist-report'], allowFixture: false,
    })
    // Every observation of the target goes through the door's own session; the last one (taken inside the transaction at BEGIN for a load or a
    // dry run) is what the production binding records.
    let last = null
    const observe = async (executor) => { const seen = await observeTarget(executor); last = { seen, at: new Date() }; return seen }
    const executor = await openDoor({ authorization, connection, observe, dryRunEvidence, env })
    const asOf = opts['as-of'] || null
    try {
      if (command === 'preflight') {
        const pf = await preflightTarget(executor, { sourceEnums: built.snapshot.schema.enums, readOnly: true })
        print(pf); code = pf.ok ? 0 : 1
        if (opts.out) writeJsonFile(opts.out, 'preflight-evidence.json', pf)
      } else if (command === 'verify') {
        const v = await verifyCommitted(built, executor, { asOf, identity: true })
        print({ phase: 'post-commit, read-only', ...v, digestResults: undefined })
        if (opts.out) writeJsonFile(opts.out, 'verify-evidence.json', { ...v, digestResults: undefined })
        code = v.ok ? 0 : 1
        if (!v.ok) io.error('VERIFICATION FAILED on V2 Prod. If it holds a committed import, it needs investigation (runbook §9 Z2).')
      } else {
        const result = await runLoad(built, executor, { ...runOptions, mode: command === 'load' ? 'commit' : 'rollback', asOf })
        // As in run-cli.mjs: the outcome is settled from the result alone, before anything is printed or written.
        const outcome = exitForLoad(command, result)
        code = outcome.code
        if (outcome.message) quietly(() => io.error(outcome.message))
        try {
          const run = { command, status: result.status, committed: result.committed, retryAllowed: result.retryAllowed, commitConfirmation: result.commitConfirmation ?? null, interruption: result.interruption ?? null, scriptDigest: result.scriptDigest, attempt: result.attempt, preflightInfo: result.preflight.info, warnings: result.preflight.warnings, evidence: result.evidence, verification: result.verification, postCommitVerification: result.postCommit, rollbackCheck: result.rollbackCheck ?? null }
          const evidence = sanitizedEvidence(built, { run })
          // The binding is written only for a dry run that verified and rolled back clean, from the observation made through this run's own session.
          if (command === 'dry-run' && result.status === 'dry-run-ok-rolled-back' && last) {
            evidence.productionBinding = buildProductionBinding({ projectRefSha256: deriveProjectHash(connection), applicationSchemaDigest: last.seen.applicationSchemaDigest, migrationVersions: last.seen.migrationVersions, observedAt: last.at })
          }
          // The terminal shows a 12-character prefix of the project hash; the private evidence file keeps the full binding the commit check needs.
          print(evidence.productionBinding ? { ...evidence, productionBinding: { ...evidence.productionBinding, projectRefSha256: `${evidence.productionBinding.projectRefSha256.slice(0, 12)}…` } } : evidence)
          if (opts.out) {
            const text = writeJsonFile(opts.out, `${command}-evidence.json`, evidence)
            if (evidence.productionBinding) io.log(`dryRunEvidenceSha256 ${sha256Text(text)}  (for the commit authorization; the file must be supplied unchanged)`)
          }
        } catch (evidenceError) {
          const after = exitAfterEvidenceFailure(outcome)
          code = after.code
          quietly(() => io.error(`${after.message} (${evidenceError?.name ?? 'Error'}). The outcome reported above stands.`))
        }
      }
    } finally { try { await executor.close() } catch { /* the outcome is settled */ } }
  } catch (e) {
    if (e instanceof StopRun) { io.error(JSON.stringify({ stopped: e.stage, problems: e.problems }, null, 2)); code = 2 }
    else if (e instanceof ProductionRefused) { io.error(`REFUSED: ${e.violations.map((v) => v.rule).join(', ')}`); code = 3 }
    else if (e instanceof TargetRefused) { io.error(`REFUSED: ${e.message}`); code = 3 }
    else if (e instanceof UsageError) { io.error(`USAGE: ${e.message}`); code = 1 }
    else {
      io.error(`ERROR: unexpected failure (${e?.name ?? 'Error'}${e?.sqlstate ? `, SQLSTATE ${e.sqlstate}` : ''}).${privateOut ? ' Detail written to --private-out.' : ' Rerun with --private-out <dir> for the detail.'}`)
      if (privateOut) { try { writeJsonFile(privateOut, 'error-detail.json', { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? '') }) } catch { /* nothing more to do */ } }
      code = 1
    }
    const override = exitForFailure(e)
    if (override) { io.error(override.message); code = override.code }
  }
  return code
}
