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
// Exit codes: 0 only for a committed and independently verified load, a dry run whose rollback was confirmed, or a passing read-only check;
//             1 usage error, or failed and rolled back with the rollback proved clean (a retry is safe: failed verification, COMMIT rejected
//               by the server, a lost session before COMMIT); 2 stopped before any write; 3 target refused;
//             4 COMMITTED import whose independent verification failed or could not complete (investigate); 5 rollback left state behind;
//             6 the outcome is NOT established (a COMMIT may or may not have happened, or the rollback check could not be completed, or
//               the result was unknown or inconsistent): do not retry, run `verify` or inspect the target first.
// The mapping is explicit and exhaustive (scripts/lib/v1-import/outcome.mjs); anything it does not recognise fails closed.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCli } from './lib/v1-import/run-cli.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
process.exitCode = await runCli(process.argv.slice(2), { repoRoot })
