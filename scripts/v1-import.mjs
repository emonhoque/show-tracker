#!/usr/bin/env node
// V1 -> V2 historical import (WP-10). Authorized targets: isolated LOCAL databases only (see scripts/lib/v1-import/executors.mjs).
//
//   node scripts/v1-import.mjs inventory --snapshot <dir>
//   node scripts/v1-import.mjs plan      --snapshot <dir> [--artist-decisions f] [--venue-decisions f] [--member-mappings f] [--artist-report f] [--out dir] [--private-out dir]
//   node scripts/v1-import.mjs preflight --snapshot <dir> --target docker:<container> --expect-target-id <id>
//   node scripts/v1-import.mjs dry-run   --snapshot <dir> --target docker:<container> --expect-target-id <id> [plan options]   (loads, verifies, ROLLS BACK)
//   node scripts/v1-import.mjs load      --snapshot <dir> --target docker:<container> --expect-target-id <id> --commit [plan options]
//   node scripts/v1-import.mjs verify    --snapshot <dir> --target docker:<container> --expect-target-id <id> [plan options]
//
// The snapshot is only read. Manifests are private files kept outside Git. Output on the terminal and in --out is
// sanitized (counts, digests, rule names); --private-out receives the name-bearing review detail.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildPlan, runLoad, sanitizedEvidence, StopRun } from './lib/v1-import/index.mjs'
import { loadSnapshot } from './lib/v1-import/snapshot.mjs'
import { openExecutor, parseTarget, TargetRefused } from './lib/v1-import/executors.mjs'
import { preflightTarget } from './lib/v1-import/target.mjs'
import { verifyImport } from './lib/v1-import/verify.mjs'

const [command, ...rest] = process.argv.slice(2)
const opts = {}
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) throw new Error(`unexpected argument ${rest[i]}`)
  const key = rest[i].slice(2)
  opts[key] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true
}
const print = (value) => console.log(JSON.stringify(value, null, 2))
const planOptions = () => ({
  snapshotDir: opts.snapshot, artistDecisions: opts['artist-decisions'], venueDecisions: opts['venue-decisions'],
  memberMappings: opts['member-mappings'], artistReport: opts['artist-report'], allowFixture: !!opts['allow-fixture'],
})
const writeOut = (dir, name, value) => { if (!dir || dir === true) return; mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), JSON.stringify(value, null, 2)) }

try {
  if (!opts.snapshot) throw new Error('--snapshot <directory> is required')
  if (command === 'inventory') {
    const s = loadSnapshot(opts.snapshot)
    print({ manifestVerified: s.manifest.ok, files: s.manifest.files.map((f) => ({ path: f.path, ok: f.ok })), unlisted: s.manifest.unlisted.length, issues: s.issues, fingerprint: s.snapshotFingerprint, tables: s.inventory })
    process.exitCode = s.issues.some((i) => i.severity === 'error') ? 1 : 0
  } else if (command === 'plan') {
    const built = buildPlan(planOptions())
    const evidence = sanitizedEvidence(built)
    print(evidence)
    writeOut(opts.out, 'plan-evidence.json', evidence)
    writeOut(opts['private-out'], 'review-items.json', built.plan.report.privateDetail)
  } else if (['preflight', 'dry-run', 'load', 'verify'].includes(command)) {
    const target = parseTarget(opts.target) // refuses anything that is not an isolated local target before any work starts
    const built = buildPlan(planOptions())
    const executor = await openExecutor(target)
    if (command === 'preflight') {
      const pf = await preflightTarget(executor, { expectTargetId: opts['expect-target-id'], sourceEnums: built.snapshot.schema.enums })
      print(pf); process.exitCode = pf.ok ? 0 : 1
    } else if (command === 'verify') {
      const v = await verifyImport(executor, built.plan, built.snapshot, { venueMergesApplied: (built.manifests.venueDecisions?.applied ?? []).some((d) => d.kind === 'merge_groups'), asOf: opts['as-of'] || null })
      print(v); process.exitCode = v.ok ? 0 : 1
    } else {
      if (command === 'load' && !opts.commit) throw new Error('load changes the target. Add --commit to confirm, or use dry-run.')
      const result = await runLoad(built, executor, { mode: command === 'load' ? 'commit' : 'rollback', expectTargetId: opts['expect-target-id'], asOf: opts['as-of'] || null })
      const evidence = sanitizedEvidence(built, { run: { command, scriptDigest: result.scriptDigest, preflightInfo: result.preflight.info, warnings: result.preflight.warnings, evidence: result.evidence, verification: result.verification } })
      print(evidence)
      writeOut(opts.out, `${command}-evidence.json`, evidence)
      if (result.verification && !result.verification.ok) process.exitCode = 1
    }
  } else {
    throw new Error('Commands: inventory, plan, preflight, dry-run, load, verify. See the header of this file.')
  }
} catch (e) {
  if (e instanceof StopRun) { console.error(JSON.stringify({ stopped: e.stage, problems: e.problems }, null, 2)); process.exitCode = 2 }
  else if (e instanceof TargetRefused) { console.error(`REFUSED: ${e.message}`); process.exitCode = 3 }
  else { console.error(`ERROR: ${e.message}`); process.exitCode = 1 }
}
