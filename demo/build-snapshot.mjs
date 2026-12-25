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
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { awardBadges } from './award-badges.mjs'
import { buildDemoDatabase } from './database.mjs'

/** Builds the snapshot and schema cache into `outDir` (default demo/.build). Returns the written metadata. */
export async function buildSnapshot({ today, outDir } = {}) {
  const started = performance.now()
  const { db, migrations, migrationsSha256, anchorDay, referenceDay, introspection, root: ROOT, buildStartedAt } = await buildDemoDatabase({ today })
  const OUT = outDir ?? join(ROOT, 'demo/.build')
  const counts = (await db.query(`select (select count(*) from public.shows)::int shows, (select count(*) from public.rsvps)::int rsvps,
    (select count(*) from auth.users)::int users, (select count(*) from demo.changes)::int pending`)).rows[0]
  if (counts.pending !== 0) throw new Error('Demo snapshot: the capture table must start empty')

  mkdirSync(OUT, { recursive: true })
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const meta = {
    format: 1,
    appVersion: pkg.version,
    builtAt: new Date().toISOString(),
    anchorDay,
    referenceDay,
    migrations,
    migrationsSha256,
    snapshotSha256: '',
    counts: { ...counts, badges: 0 },
    ...introspection,
  }
  let dump
  const write = async () => {
    await db.exec('vacuum')
    dump = Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())
    meta.snapshotSha256 = createHash('sha256').update(dump).digest('hex')
    writeFileSync(join(OUT, 'snapshot.tgz'), dump)
    writeFileSync(join(OUT, 'schema.json'), JSON.stringify(meta))
  }
  // Awards are kept for good, and this week's shows come round again next week. So the badges are those of the first moment of
  // the week, whatever day the build runs: the answers for shows from the anchor day on are held back while they are awarded.
  await db.exec(`create table demo.held_rsvps as select r.* from public.rsvps r join public.shows s on s.id = r.show_id
      where s.date_time >= ('${anchorDay}'::date)::timestamp at time zone 'America/New_York';
    set session_replication_role = 'replica';
    delete from public.rsvps r using demo.held_rsvps h where h.id = r.id;
    set session_replication_role = 'origin';`)
  await write()

  // Members' badges, awarded by the application's own backfill through the demo engine (demo/award-badges.mjs), which
  // reads the snapshot just written; the result is then made part of the final snapshot.
  if (basename(OUT) === '.build' && basename(dirname(OUT)) === 'demo') {
    const awarded = await awardBadges(db, ROOT, dirname(dirname(OUT)))
    if (awarded) {
      if ((await db.query('select count(*)::int n from demo.changes')).rows[0].n !== 0) throw new Error('Demo snapshot: badge awards left captured changes')
      meta.counts.badges = awarded.awards
    }
  }
  await db.exec(`set session_replication_role = 'replica';
    insert into public.rsvps select * from demo.held_rsvps;
    set session_replication_role = 'origin';
    drop table demo.held_rsvps;`)
  // Clock-stamped rows move to the anchor day (demo.settle_build_time), so the weekly shift never dates them ahead.
  await db.query(`select demo.settle_build_time($1, clock_timestamp(), ($2::date)::timestamp at time zone 'America/New_York')`, [buildStartedAt, anchorDay])
  await write()
  await db.close()

  return { ...meta, snapshotBytes: dump.length, elapsedMs: Math.round(performance.now() - started) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const todayArg = process.argv.indexOf('--today')
  const meta = await buildSnapshot({ today: todayArg !== -1 ? process.argv[todayArg + 1] : undefined })
  console.log(`Demo snapshot: ${meta.migrations.length} migrations, ${meta.counts.users} accounts, ${meta.counts.shows} shows, ${meta.counts.rsvps} RSVPs, ${meta.counts.badges} badges; anchor ${meta.anchorDay}; ${(meta.snapshotBytes / 1e6).toFixed(1)} MB; ${meta.elapsedMs} ms`)
}
