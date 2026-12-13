#!/usr/bin/env node
// V1 -> V2 historical import INTO V2 PROD (AB-2, runbook R-28). Owner-run, inside the authorized cutover window only.
//
// ACTIVATED by AB-1 (PRODUCTION_EXECUTOR_ENABLED in scripts/lib/v1-import/production-authorization.mjs, a reviewed source change, never
// an option). Every gate still applies: the owner's pin, the authorization record, the identity marker, verify-full TLS and the rest.
//
//   node scripts/v1-import-production.mjs preflight --snapshot <dir> --connection <file> --authorization <file> [plan options] [--out dir]
//   node scripts/v1-import-production.mjs dry-run   --snapshot <dir> --connection <file> --authorization <dry-run record> --out <new dir> [plan options]
//   node scripts/v1-import-production.mjs load      --snapshot <dir> --connection <file> --authorization <commit record> --dry-run-evidence <file> --commit [plan options] [--out dir]
//   node scripts/v1-import-production.mjs verify    --snapshot <dir> --connection <file> --authorization <file> [plan options] [--out dir]
// Plan options: --artist-decisions, --venue-decisions, --member-mappings, --artist-report (the approved private manifests); --private-out <dir>.
//
// --connection: a private JSON file with host, port (5432: session pooler or direct), user, database, passwordVariable (the NAME of the
//   environment variable holding the password), sslRootCert (the project's CA file; verify-full is required). It never holds the password.
// --authorization: the owner's private record for ONE run (format show-tracker-v1-import/production-authorization, at most 24 hours).
// The environment must also hold SUPABASE_PRODUCTION_PROJECT_REF_SHA256 (the owner's pin of V2 Prod).
// Exit codes as scripts/v1-import.mjs (0 success, 1 usage or clean failure, 2 stopped before any write, 3 refused, 4 committed but not verified,
// 5 rollback left state, 6 outcome not established).
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runProductionCli } from './lib/v1-import/production-cli.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
process.exitCode = await runProductionCli(process.argv.slice(2), { repoRoot })
