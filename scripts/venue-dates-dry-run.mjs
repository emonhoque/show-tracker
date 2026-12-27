#!/usr/bin/env node
// The dry run of the venue-date rule (FT-0404, DEC-957 step 2; what it counts: lib/venue-dates/dry-run.server.ts). Owner-run. It changes
// nothing: every request that is not a plain read is refused here, before it leaves this computer.
//
//   node --env-file=<private file> scripts/venue-dates-dry-run.mjs --out <new folder outside the repository> [--store-holds]
//
// The private file is the one scripts/verify-supabase-env.mjs describes; the same guard decides which project may be read. The screen shows
// numbers only. The folder gets report.txt (titles of shows and names of members) and holds.sql (the held badges and fixed badge dates of
// step 3, for the owner to read, shorten and store after MIG-127, or nothing when there are none). Keep it private.
//
// --store-holds is the one exception, for the day of the release (after MIG-127, before the application with the new rule goes live): it also
// stores that list with public.record_badge_holds and reads it back. No badge, date or show changes by it; a held badge waits for an administrator.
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

const store = process.argv.includes('--store-holds')
globalThis.fetch = readOnlyFetch(globalThis.fetch, ['goal_terms_of', ...(store ? ['record_badge_holds', 'badge_holds_of'] : [])])
const { venueDateDryRun } = await import('../lib/venue-dates/dry-run.server.ts')
const { dryRunReport, holdsSql } = await import('../lib/venue-dates/dry-run-report.ts')
const run = await venueDateDryRun(new Date())
const { summary, details } = dryRunReport(run)
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'report.txt'), `${summary}\n\n${details}\n`)
writeFileSync(join(out, 'holds.sql'), holdsSql(run))
if (!store) console.log(`${summary}\n\nNothing was changed. The list is in ${out}`)
else {
  if (!run.goalsCounted) throw new Error('This database has no MIG-127 yet: nothing was stored')
  const { holds } = run.effects
  const { createSupabaseAdminClient } = await import('../lib/supabase/admin.ts')
  const db = createSupabaseAdminClient()
  const ask = async (name, args) => { const { data, error } = await db.rpc(name, args); if (error) throw new Error(`${name} failed`, { cause: error }); return data }
  if (holds.length > 0) await ask('record_badge_holds', { p_holds: holds, p_reason: 'The venue-date rule of 2.2.6' })
  const of = ({ badge_key: key, scope_year: year, kind }) => `${key}:${year ?? ''}:${kind}`
  for (const user of new Set(holds.map((hold) => hold.user_id))) {
    const kept = new Set((await ask('badge_holds_of', { p_user: user })).map(of))
    if (holds.some((hold) => hold.user_id === user && !kept.has(of(hold)))) throw new Error('The stored list lacks a hold')
  }
  console.log(`${summary}\n\nHold list stored and read back: ${holds.length}. The list is in ${out}`)
}
