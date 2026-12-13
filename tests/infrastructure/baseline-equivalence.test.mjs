// Baseline revision r1 against the historical chain: the same application schema and the same initialization rows (docs:
// supabase/README.md). PGlite stands in for PostgreSQL here; the comparison on the real PostgreSQL 17 stack, with the full catalog
// inventory and the policy chain-001-vs-baseline-r1, is recorded in the Bundle 4 verification evidence and repeated at every baseline refresh.
//
// The one intentional difference: four artists constraints that the chain added NOT VALID (the table could hold legacy rows) are validated
// on an empty installation. Everything else in the compared catalog is identical, including every function body, grant and policy.
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { BASELINE_FILE, baselineDir, chainDir } from '../helpers/database/migration-source.mjs'

const NOT_VALID = ['public.artists.artists_name_length', 'public.artists.artists_spotify_id_format', 'public.artists.artists_spotify_url_format', 'public.artists.artists_image_url_trusted']

const INVENTORY = `
  select 'constraint' k, conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) x from pg_constraint where contype <> 'n' and connamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select 'index', schemaname || '.' || indexname || ':' || indexdef from pg_indexes where schemaname in ('public', 'private')
  union all select 'function', p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, '') || ':' || md5(replace(pg_get_functiondef(p.oid), E'\\r', ''))
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select 'relation', relnamespace::regnamespace::text || '.' || relname || ':' || relkind::text || ':' || relrowsecurity::text || ':' || relforcerowsecurity::text || ':' || coalesce(relacl::text, '') || ':' || coalesce(reloptions::text, '') || ':' || coalesce(obj_description(oid, 'pg_class'), '')
    from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('r', 'v', 'm', 'S', 'p')
  union all select 'comment', c.relname || '.' || a.attname || ':' || coalesce(col_description(c.oid, a.attnum), '')
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
  union all select 'column', table_schema || '.' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') from information_schema.columns where table_schema in ('public', 'private')
  union all select 'column_acl', c.relnamespace::regnamespace::text || '.' || c.relname || '.' || a.attname || ':' || a.attacl::text
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and a.attnum > 0 and not a.attisdropped and a.attacl is not null
  union all select 'policy', schemaname || '.' || tablename || '.' || policyname || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname in ('public', 'private')
  union all select 'trigger', tgrelid::regclass::text || '.' || tgname || ':' || pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
  union all select 'sequence', sequencename || ':' || increment_by::text || ':' || start_value::text from pg_sequences where schemaname in ('public', 'private')
  union all select 'seed', 'registration_policy:' || mode || ':' || revision::text from private.registration_policy
  union all select 'seed', 'badge_input_epoch:' || singleton::text || ':' || epoch::text from private.badge_input_epoch
  union all select 'seed', 'apple_music_release_matching:' || id::text || ':' || enabled::text from private.apple_music_release_matching`
const inventory = async (db) => new Set((await db.query(INVENTORY)).rows.map((r) => `${r.k}|${r.x}`))

test('baseline r1 and the 41-file chain build the same application schema and the same initialization rows (four validated constraints aside)', async () => {
  const chain = await buildV2Target(chainDir())
  // The three baseline files only: incremental migrations after it (MIG-061 onward) are not part of the chain comparison.
  const baseline = await buildV2Target(baselineDir(), (f) => BASELINE_FILE.test(f))
  try {
    const a = await inventory(chain), b = await inventory(baseline)
    const onlyChain = [...a].filter((x) => !b.has(x)), onlyBaseline = [...b].filter((x) => !a.has(x))
    assert.equal(a.size, b.size)
    // Every difference is one of the four constraints: NOT VALID in the chain, validated in the baseline, same definition otherwise.
    assert.deepEqual(onlyChain.map((x) => x.replace(/ NOT VALID$/, '')).sort(), onlyBaseline.sort(), 'the differing facts are the same facts, minus NOT VALID')
    assert.equal(onlyChain.length, 4)
    for (const name of NOT_VALID) assert.ok(onlyChain.some((x) => x.startsWith(`constraint|${name.replace('public.artists.', 'artists.')}:`) && x.endsWith(' NOT VALID')), `${name} is NOT VALID in the chain`)
    // The seeds exist exactly once in each.
    for (const set of [a, b]) assert.equal([...set].filter((x) => x.startsWith('seed|')).length, 3)
    for (const db of [chain, baseline]) {
      const counts = (await db.query(`select (select count(*) from private.registration_policy) p, (select count(*) from private.badge_input_epoch) e, (select count(*) from private.apple_music_release_matching) m,
        (select count(*) from public.profiles) members, (select count(*) from public.app_admins) admins, (select count(*) from public.invitations) invitations, (select count(*) from public.shows) shows`)).rows[0]
      assert.deepEqual(Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Number(v)])), { p: 1, e: 1, m: 1, members: 0, admins: 0, invitations: 0, shows: 0 })
    }
  } finally { await chain.close(); await baseline.close() }
})
