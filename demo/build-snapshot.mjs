// Builds the Demo Mode database snapshot (TD-01b): PGlite (PostgreSQL 17 in WebAssembly) with the Supabase stubs the
// migrations need, every migration in supabase/migrations in filename order, the synthetic seed (demo/seed.mjs), the
// change-capture triggers and date-shift function the demo runtime uses, and the schema cache the PostgREST translator
// reads. Writes demo/.build/snapshot.tgz and demo/.build/schema.json (git-ignored; rebuilt by every demo build).
//
// No network, no credentials, no hosted project: everything runs in this process.
//
// Usage: node demo/build-snapshot.mjs [--today YYYY-MM-DD]
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildDemoDatabase } from './database.mjs'

const todayArg = process.argv.indexOf('--today')
const today = todayArg !== -1 ? process.argv[todayArg + 1] : undefined

const started = performance.now()
const { db, migrations, migrationsSha256, anchorDay, referenceDay, introspection, root: ROOT } = await buildDemoDatabase({ today })
const OUT = join(ROOT, 'demo/.build')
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
  referenceDay,
  migrations,
  migrationsSha256,
  snapshotSha256: createHash('sha256').update(dump).digest('hex'),
  counts,
  ...introspection,
}
writeFileSync(join(OUT, 'schema.json'), JSON.stringify(meta))
console.log(`Demo snapshot: ${migrations.length} migrations, ${counts.users} accounts, ${counts.shows} shows, ${counts.rsvps} RSVPs; anchor ${anchorDay}; ${(dump.length / 1e6).toFixed(1)} MB; ${Math.round(performance.now() - started)} ms`)
