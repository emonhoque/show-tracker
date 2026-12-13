// Builds the Demo Mode database snapshot (TD-01b): PGlite (PostgreSQL 17 in WebAssembly) with the Supabase stubs the
// migrations need, every migration in supabase/migrations in filename order, the synthetic seed (demo/seed.mjs), the
// change-capture triggers and date-shift function the demo runtime uses, and the schema cache the PostgREST translator
// reads. Writes demo/.build/snapshot.tgz and demo/.build/schema.json (git-ignored; rebuilt by every demo build).
//
// No network, no credentials, no hosted project: everything runs in this process.
//
// Usage: node demo/build-snapshot.mjs [--today YYYY-MM-DD]
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REFERENCE_DAY, seedSql } from './seed.mjs'
import { FIXTURE_SQL, CAPTURE_SQL, SHIFT_SQL, INTROSPECT_SQL, weeksBetween } from './database.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'demo/.build')
const todayArg = process.argv.indexOf('--today')
const today = todayArg !== -1 ? process.argv[todayArg + 1] : new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' })
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('--today must be YYYY-MM-DD')

const started = performance.now()
const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await db.exec(FIXTURE_SQL)

const migrationsDir = join(ROOT, 'supabase/migrations')
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()
const fingerprint = createHash('sha256')
for (const file of migrations) {
  const text = readFileSync(join(migrationsDir, file), 'utf8')
  fingerprint.update(file).update('\0').update(text).update('\0')
  try { await db.exec(text) } catch (error) { throw new Error(`Demo snapshot: ${file} failed: ${error.message}`) }
}

await db.exec(seedSql())
await db.exec(CAPTURE_SQL)
await db.exec(SHIFT_SQL)

// Move the reference-day data forward by whole weeks to the build day (weekdays and every date relationship are kept).
const shiftDays = weeksBetween(REFERENCE_DAY, today) * 7
if (shiftDays) await db.query('select demo.shift_dates($1)', [shiftDays])
const anchorDay = new Date(Date.parse(`${REFERENCE_DAY}T12:00:00Z`) + shiftDays * 86400000).toISOString().slice(0, 10)

const introspection = (await db.query(INTROSPECT_SQL)).rows[0].schema
const counts = (await db.query(`select (select count(*) from public.shows)::int shows, (select count(*) from public.rsvps)::int rsvps,
  (select count(*) from auth.users)::int users, (select count(*) from demo.changes)::int pending`)).rows[0]
if (counts.pending !== 0) throw new Error('Demo snapshot: the capture table must start empty')

await db.exec('vacuum')
const dump = Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())
await db.close()

mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, 'snapshot.tgz'), dump)
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const meta = {
  format: 1,
  appVersion: pkg.version,
  builtAt: new Date().toISOString(),
  anchorDay,
  referenceDay: REFERENCE_DAY,
  migrations,
  migrationsSha256: fingerprint.digest('hex'),
  snapshotSha256: createHash('sha256').update(dump).digest('hex'),
  counts,
  ...introspection,
}
writeFileSync(join(OUT, 'schema.json'), JSON.stringify(meta))
console.log(`Demo snapshot: ${migrations.length} migrations, ${counts.users} accounts, ${counts.shows} shows, ${counts.rsvps} RSVPs; anchor ${anchorDay}; ${(dump.length / 1e6).toFixed(1)} MB; ${Math.round(performance.now() - started)} ms`)
