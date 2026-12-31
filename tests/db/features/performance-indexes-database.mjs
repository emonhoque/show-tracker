// MIG-057: IMP-P01 covers discord_release_posts.release_id, IMP-P02 drops the duplicate idx_shows_past.
// A step passes only when it returns exactly true (as in session-gate-database.mjs).
const INDEXES = `select indexrelid::regclass::text as name from pg_index where indrelid in ('public.shows'::regclass, 'public.discord_release_posts'::regclass) order by 1`

/** On a database built from the whole chain. */
export async function performanceIndexChecks(db, ok) {
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { ok(title, false, e.stack ?? e.message) } }
  const q = async (sql) => (await db.query(sql)).rows
  await step('discord_release_posts.release_id has a plain, non-unique, non-partial btree index', async () => {
    const [r] = await q(`select i.indisunique u, i.indpred is null as full, am.amname a, i.indnatts n, (select attname from pg_attribute where attrelid = i.indrelid and attnum = i.indkey[0]) c
      from pg_index i join pg_class ic on ic.oid = i.indexrelid join pg_am am on am.oid = ic.relam where ic.relname = 'discord_release_posts_release_id_idx'`)
    return (r && r.u === false && r.full === true && r.a === 'btree' && r.n === 1 && r.c === 'release_id') || JSON.stringify(r)
  })
  await step('idx_shows_past is gone and idx_shows_upcoming remains (the duplicate, not the covering index, was dropped)', async () => {
    const names = (await q(INDEXES)).map((r) => r.name)
    return (!names.includes('idx_shows_past') && names.includes('idx_shows_upcoming')) || JSON.stringify(names)
  })
  await step('discord_release_posts has one index on release_spotify_id, not two (MIG-111)', async () => {
    const names = (await q(INDEXES)).map((r) => r.name)
    return (names.includes('discord_release_posts_spotify_idx') && !names.includes('idx_drp_spotify_release')) || JSON.stringify(names)
  })
  await step('the foreign key and the post ledger constraints are untouched', async () => {
    const r = await q(`select conname from pg_constraint where conrelid = 'public.discord_release_posts'::regclass order by 1`)
    return (r.some((x) => x.conname === 'discord_release_posts_release_id_fkey') && r.some((x) => x.conname === 'discord_release_posts_pkey')) || JSON.stringify(r)
  })
  await step('deleting a release still nulls its posts (ON DELETE SET NULL is unchanged)', async () => {
    await db.query(`insert into public.artists (id, artist_name, spotify_id) values ('b5000000-0000-4000-8000-0000000000a1', 'Perf Artist', 'PERF000000000000000001') on conflict do nothing`)
    await db.query(`insert into public.releases (id, artist_id, spotify_id, name, release_type, release_date) values ('b5000000-0000-4000-8000-0000000000b1', 'b5000000-0000-4000-8000-0000000000a1', 'PERFREL0000000000000001', 'Perf', 'album', '2026-01-01')`)
    await db.query(`insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, release_id) values ('1', '2', 'PERFREL0000000000000001', 'b5000000-0000-4000-8000-0000000000b1')`)
    await db.query(`delete from public.releases where id = 'b5000000-0000-4000-8000-0000000000b1'`)
    const [r] = await q(`select release_id from public.discord_release_posts where release_spotify_id = 'PERFREL0000000000000001'`)
    await db.exec(`delete from public.discord_release_posts where release_spotify_id = 'PERFREL0000000000000001'; delete from public.artists where id = 'b5000000-0000-4000-8000-0000000000a1'`)
    return r?.release_id === null || JSON.stringify(r)
  })
}
