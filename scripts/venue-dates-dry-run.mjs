#!/usr/bin/env node
// The dry run of the venue-date rule (FT-0404, DEC-957 step 2; what it counts: lib/venue-dates/dry-run.server.ts). Owner-run. It changes
// nothing: every request that is not a plain read is refused here, before it leaves this computer.
//
//   node --env-file=<private file> scripts/venue-dates-dry-run.mjs --out <new folder outside the repository>
//
// The private file is the one scripts/verify-supabase-env.mjs describes; the same guard decides which project may be read. The screen shows
// numbers only. The folder gets report.txt (titles of shows and names of members) and holds.sql (the held badges and fixed badge dates of
// step 3, for the owner to read, shorten and store after MIG-127, or nothing when there are none). Keep it private.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readOnlyFetch } from './lib/read-only-fetch.mjs'
import './lib/app-modules.mjs'

const repository = join(dirname(fileURLToPath(import.meta.url)), '..')
const place = process.argv.indexOf('--out')
const out = place > 0 && process.argv[place + 1] ? resolve(process.argv[place + 1]) : null
const inside = out && !relative(repository, out).startsWith('..') && !isAbsolute(relative(repository, out))
if (!out || inside || existsSync(out)) {
  console.error(!out ? 'Name a new folder for the report: --out <folder>' : inside ? 'The report names people and shows: choose a folder outside the repository.' : 'That folder exists already: name a new one.')
  process.exit(1)
}

globalThis.fetch = readOnlyFetch(globalThis.fetch, ['goal_terms_of'])
const { venueDateDryRun } = await import('../lib/venue-dates/dry-run.server.ts')
const { dryRunReport, holdsSql } = await import('../lib/venue-dates/dry-run-report.ts')
const run = await venueDateDryRun(new Date())
const { summary, details } = dryRunReport(run)
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'report.txt'), `${summary}\n\n${details}\n`)
writeFileSync(join(out, 'holds.sql'), holdsSql(run))
console.log(`${summary}\n\nNothing was changed. The list is in ${out}`)
