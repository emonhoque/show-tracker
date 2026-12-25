// MIG-057: IMP-P01 covers discord_release_posts.release_id, IMP-P02 drops the duplicate idx_shows_past.
// A step passes only when it returns exactly true (as in session-gate-database.mjs).
const INDEXES = `select indexrelid::regclass::text as name from pg_index where indrelid in ('public.shows'::regclass, 'public.discord_release_posts'::regclass) order by 1`
const PUBLIC_INDEXES = `select count(*)::int n, md5(string_agg(indexdef, '|' order by indexname)) h from pg_indexes where schemaname in ('public', 'private')`
const ACLS = `select md5(string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), '|' order by c.relname)) h from pg_class c where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'S')`

async function snapshot(db) {
  const rows = async (sql) => (await db.query(sql)).rows
  return {
    indexes: (await rows(PUBLIC_INDEXES))[0], all: (await rows(`select indexname as n, indexdef as d from pg_indexes where schemaname in ('public','private') order by 1`)),
    acls: (await rows(ACLS))[0].h,
    counts: (await rows(`select (select count(*) from public.shows)::int s, (select count(*) from public.discord_release_posts)::int p, (select count(*) from public.releases)::int r`))[0],
    policies: (await rows(`select md5(string_agg(tablename || policyname || coalesce(qual,'') || coalesce(with_check,''), '|' order by tablename, policyname)) h from pg_policies`))[0].h,
  }
}

/** On the upgraded database: apply the migration and prove exactly one index was added and one dropped, nothing else changed. */
export async function performanceIndexUpgradeChecks(db, ok, apply) {
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { ok(title, false, e.stack ?? e.message) } }
  const before = await snapshot(db)
  await apply()
  const after = await snapshot(db)
  await step('MIG-057 adds exactly the release_id index and drops exactly idx_shows_past (no other index changes)', async () => {
    const was = new Map(before.all.map((r) => [r.n, r.d])), now = new Map(after.all.map((r) => [r.n, r.d]))
    const added = [...now.keys()].filter((k) => !was.has(k)), dropped = [...was.keys()].filter((k) => !now.has(k))
    const changed = [...now.keys()].filter((k) => was.has(k) && was.get(k) !== now.get(k))
    return (JSON.stringify(added) === JSON.stringify(['discord_release_posts_release_id_idx']) && JSON.stringify(dropped) === JSON.stringify(['idx_shows_past']) && changed.length === 0) || JSON.stringify({ added, dropped, changed })
  })
  await step('MIG-057 changes no row, privilege or policy', async () =>
    (JSON.stringify(before.counts) === JSON.stringify(after.counts) && before.acls === after.acls && before.policies === after.policies) || JSON.stringify({ before, after }))
  const mid = await snapshot(db)
  await apply()
  await step('running MIG-057 again is a no-op (every statement is idempotent)', async () => JSON.stringify(await snapshot(db)) === JSON.stringify(mid))
}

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
