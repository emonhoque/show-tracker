// SQL for the Demo Mode snapshot (TD-01b), used only by demo/build-snapshot.mjs and the demo tests.

/**
 * The parts of a Supabase project the migrations depend on: API roles, the auth schema with the two platform tables the
 * application's triggers touch, and auth.uid() / auth.jwt() reading the claims each request sets (as PostgREST does).
 * Mirrors the stubs of tests/db/baseline.test.mjs.
 */
export const FIXTURE_SQL = `
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
  create schema extensions; create schema auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz, banned_until timestamptz, encrypted_password text,
    created_at timestamptz default now(), updated_at timestamptz default now(),
    raw_app_meta_data jsonb default '{}'::jsonb, raw_user_meta_data jsonb default '{}'::jsonb, is_anonymous boolean default false);
  create table auth.identities (
    provider text not null, provider_id text not null,
    user_id uuid not null references auth.users (id) on delete cascade, identity_data jsonb not null, id uuid not null default gen_random_uuid(), created_at timestamptz default now(),
    primary key (provider, provider_id)
  );
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);
  grant select, insert, update on auth.users, auth.identities to supabase_auth_admin;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), auth.jwt() ->> 'sub')::uuid $$;
  grant usage on schema auth, extensions, public to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`

/**
 * Change capture: an AFTER row trigger on every application table (public, private) and auth.users records each row
 * change in demo.changes. The demo runtime reads these rows at the end of a request transaction, then rolls back.
 * The demo schema is not exposed: the translator serves only public relations, and no API role has any privilege here.
 */
export const CAPTURE_SQL = `
  create schema demo;
  revoke all on schema demo from public;
  create table demo.changes (
    seq bigint generated always as identity primary key,
    schema_name text not null, table_name text not null, op "char" not null, old_row jsonb, new_row jsonb
  );
  revoke all on demo.changes from public;
  create function demo.capture() returns trigger language plpgsql security definer set search_path = '' as $$
  begin
    insert into demo.changes (schema_name, table_name, op, old_row, new_row)
    values (tg_table_schema, tg_table_name, left(tg_op, 1)::"char",
      case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
    return null;
  end $$;
  revoke all on function demo.capture() from public;
  do $$ declare r record; begin
    for r in select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and not c.relispartition
        and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname = 'users'))
    loop
      execute format('create trigger zz_demo_capture after insert or update or delete on %I.%I for each row execute function demo.capture()', r.nspname, r.relname);
    end loop;
  end $$;
`

/**
 * The demo's bundled artist portraits and covers (demo/art, served from /demo-art in demo builds only). Production
 * accepts artist artwork only from Spotify's image host and the application's Blob store (artists_image_url_trusted), and a
 * music reference's only from Spotify's (music_references_image_trusted);
 * the demo database alone also accepts these local paths. The production rule is read from the migrated schema and
 * kept as it is, so it cannot drift from the migrations. Venue, group and other artwork rules are unchanged.
 *
 * The same for a show's poster (/demo-art/posters): private.check_show_fields asks for an http(s) link, and in the demo database alone it
 * skips a poster that is exactly such a path. Every other link, and every other poster, is held to the production rule.
 */
export const ARTWORK_SQL = `
  do $$ declare v_def text; v_table text; v_rule text; begin
    foreach v_table in array array['artists', 'music_references'] loop
      v_rule := v_table || case v_table when 'artists' then '_image_url_trusted' else '_image_trusted' end;
      select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = v_rule and conrelid = format('public.%I', v_table)::regclass;
      if v_def is null or v_def !~ '^CHECK \\(.*\\)$' then raise exception '% not found', v_rule; end if;
      execute format('alter table public.%I drop constraint %I', v_table, v_rule);
      execute format('alter table public.%I add constraint %I check ((%s) or (image_url ~ %L))', v_table, v_rule,
        substring(v_def from '^CHECK \\((.*)\\)$'), '^/demo-art/(artists|covers)/[a-z0-9-]{1,60}\\.webp$');
    end loop;
  end $$;
  do $$ declare
    v_def text := pg_get_functiondef('private.check_show_fields()'::regprocedure);
    v_rule constant text := 'case when v_new or new.poster_url is distinct from old.poster_url then new.poster_url end';
  begin
    if array_length(string_to_array(v_def, v_rule), 1) is distinct from 2 then raise exception 'the poster rule of private.check_show_fields not found'; end if;
    execute replace(v_def, v_rule, format(
      'case when (v_new or new.poster_url is distinct from old.poster_url) and new.poster_url !~ %L then new.poster_url end', '^/demo-art/posters/[a-z0-9-]{1,60}\\.webp$'));
  end $$;
`

/**
 * demo.shift_dates(days): moves every date and timestamp in the application tables by whole days, triggers off. The
 * days are counted on the community's calendar (America/New_York, set for the function call only), so a show keeps its
 * local start time when the shift crosses a daylight-saving change. Three things are not a plain "add the days":
 *   - a show at a venue with its own time zone, and its timetable, keep the clock of that venue;
 *   - a goal for a calendar year stays one (January 1 to December 31, which the table requires): its year is the one the
 *     goal was made in, so "this year's" goal becomes the new year's when the demo's calendar turns;
 *   - an award's text date (metadata.achievedOn) and its year move with the show that earned it.
 */
export const SHIFT_SQL = `
  create function demo.shift_dates(p_days integer) returns void language plpgsql
  set search_path = '' set timezone = 'America/New_York' as $$
  declare r record;
  begin
    if p_days = 0 then return; end if;
    perform set_config('session_replication_role', 'replica', true);
    -- Shows and their timetables, on the venue's own clock.
    update public.show_schedule_items i set
        starts_at = ((i.starts_at at time zone z.zone) + make_interval(days => p_days)) at time zone z.zone,
        ends_at = ((i.ends_at at time zone z.zone) + make_interval(days => p_days)) at time zone z.zone
      from (select s.id, coalesce(v.time_zone, 'America/New_York') as zone from public.shows s left join public.venues v on v.id = s.venue_id) z
      where z.id = i.show_id;
    update public.shows s set date_time = ((s.date_time at time zone z.zone) + make_interval(days => p_days)) at time zone z.zone
      from (select x.id, coalesce(v.time_zone, 'America/New_York') as zone from public.shows x left join public.venues v on v.id = x.venue_id) z
      where z.id = s.id;
    for r in
      select n.nspname, c.relname,
        string_agg(format('%I = %I + %s', a.attname, a.attname,
          case when t.typname = 'date' then p_days::text else format('make_interval(days => %s)', p_days) end), ', ') as sets
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_type t on t.oid = a.atttypid
      where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
        and t.typname in ('date', 'timestamptz', 'timestamp')
        and (c.relname, a.attname) not in (('shows', 'date_time'), ('show_schedule_items', 'starts_at'), ('show_schedule_items', 'ends_at'),
          ('member_goals', 'period_start'), ('member_goals', 'period_end'))
        and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname = 'users'))
      group by n.nspname, c.relname
    loop
      execute format('update %I.%I set %s', r.nspname, r.relname, r.sets);
    end loop;
    -- Goals: created_at has moved above, and a calendar-year goal is for the year it was made in.
    update public.member_goals set
      period_start = case period_kind when 'year' then make_date(extract(year from created_at)::integer, 1, 1) else period_start + p_days end,
      period_end = case period_kind when 'year' then make_date(extract(year from created_at)::integer, 12, 31) else period_end + p_days end;
    -- Awards: the date they were earned, and for a yearly award its year. Two editions that land in one year become one.
    update public.user_badges set metadata = jsonb_set(metadata, '{achievedOn}', to_jsonb(to_char((metadata ->> 'achievedOn')::date + p_days, 'YYYY-MM-DD')))
      where metadata ->> 'achievedOn' ~ '^\\d{4}-\\d{2}-\\d{2}$';
    delete from public.user_badges b using public.user_badges other
      where b.user_id = other.user_id and b.badge_key = other.badge_key and b.ctid <> other.ctid
        and b.scope_year is not null and other.scope_year is not null
        and extract(year from (b.metadata ->> 'achievedOn')::date) = extract(year from (other.metadata ->> 'achievedOn')::date)
        and b.scope_year < other.scope_year;
    -- Two passes (negative first), so an award for 2026 can become 2027 while the one for 2025 becomes 2026.
    update public.user_badges set scope_year = -extract(year from (metadata ->> 'achievedOn')::date)::integer
      where scope_year is not null and metadata ->> 'achievedOn' is not null
        and scope_year <> extract(year from (metadata ->> 'achievedOn')::date)::integer;
    update public.user_badges set scope_year = -scope_year where scope_year < 0;
    -- A journal card keeps the day of its show. The lines printed on it are set from that day when it is read (lib/journal/server/cards.server.ts).
    update public.journal_cards set facts = jsonb_set(facts, '{day}', to_jsonb(to_char((facts ->> 'day')::date + p_days, 'YYYY-MM-DD')));
    -- So does a ticket stub.
    update public.studio_creations set facts = jsonb_set(facts, '{day}', to_jsonb(to_char((facts ->> 'day')::date + p_days, 'YYYY-MM-DD'))) where kind = 'stub';
    -- A show's readable address carries its local date (private.entity_slug_candidates): move it with the show. Two
    -- passes, so two same-title shows a whole number of weeks apart never collide on the unique slug mid-update.
    update public.entity_slugs set slug = slug || '-zshiftz' where entity_type = 'show' and slug ~ '\\d{4}-\\d{2}-\\d{2}';
    update public.entity_slugs set slug = regexp_replace(replace(slug, '-zshiftz', ''), '\\d{4}-\\d{2}-\\d{2}',
      to_char(substring(slug from '\\d{4}-\\d{2}-\\d{2}')::date + p_days, 'YYYY-MM-DD')) where entity_type = 'show' and slug like '%-zshiftz';
    update public.shows set slug = slug || '-zshiftz' where slug ~ '\\d{4}-\\d{2}-\\d{2}';
    update public.shows set slug = regexp_replace(replace(slug, '-zshiftz', ''), '\\d{4}-\\d{2}-\\d{2}',
      to_char(substring(slug from '\\d{4}-\\d{2}-\\d{2}')::date + p_days, 'YYYY-MM-DD')) where slug like '%-zshiftz';
    perform set_config('session_replication_role', 'origin', true);
  end $$;
  revoke all on function demo.shift_dates(integer) from public;

  -- Values the database stamped with the clock while the snapshot was built (audit events, invitations, job checks,
  -- account creation) move to the start of the anchor day, keeping their order: the weekly shift then never carries them
  -- past "now". Seeded dates are whole minutes relative to the reference day and never fall inside the build window.
  create function demo.settle_build_time(p_from timestamptz, p_to timestamptz, p_base timestamptz) returns void
  language plpgsql set search_path = '' as $$
  declare r record;
  begin
    perform set_config('session_replication_role', 'replica', true);
    for r in
      select n.nspname, c.relname, a.attname
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_type t on t.oid = a.atttypid
      where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
        and t.typname = 'timestamptz'
        and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname = 'users'))
    loop
      execute format('update %I.%I set %I = $3 + (%I - $1) where %I between $1 and $2', r.nspname, r.relname, r.attname, r.attname, r.attname)
        using p_from, p_to, p_base;
    end loop;
    perform set_config('session_replication_role', 'origin', true);
  end $$;
  revoke all on function demo.settle_build_time(timestamptz, timestamptz, timestamptz) from public;
`

/** The schema cache (lib/demo/postgrest.ts SchemaCache) and journal metadata, as one jsonb value. */
export const INTROSPECT_SQL = `
with rels as (
  select c.oid, n.nspname, c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'v', 'm', 'p') and not c.relispartition
    and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname = 'users'))
),
cols as (
  select r.oid, json_agg(json_build_object(
    'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'generated', a.attgenerated <> '', 'identity', a.attidentity::text,
    'sequence', pg_get_serial_sequence(format('%I.%I', r.nspname, r.relname), a.attname)
  ) order by a.attnum) as columns
  from rels r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped group by r.oid
),
pks as (
  select x.conrelid as oid, json_agg(a.attname order by k.ord) as pk
  from pg_constraint x cross join lateral unnest(x.conkey) with ordinality k(attnum, ord)
  join pg_attribute a on a.attrelid = x.conrelid and a.attnum = k.attnum
  where x.contype = 'p' group by x.conrelid
),
uniques as (
  select i.indrelid as oid, json_agg(cols order by i.indexrelid) as unique_sets
  from pg_index i cross join lateral (
    select json_agg(a.attname order by k.ord) as cols from unnest(i.indkey) with ordinality k(attnum, ord)
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
  ) u
  where i.indisunique and i.indpred is null and not (0 = any (i.indkey::int2[])) group by i.indrelid
),
fks as (
  select json_agg(json_build_object(
    'name', x.conname, 'table', src.relname, 'refTable', dst.relname,
    'columns', (select json_agg(a.attname order by k.ord) from unnest(x.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = x.conrelid and a.attnum = k.attnum),
    'refColumns', (select json_agg(a.attname order by k.ord) from unnest(x.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = x.confrelid and a.attnum = k.attnum)
  ) order by x.conname) as list
  from pg_constraint x
  join pg_class src on src.oid = x.conrelid join pg_namespace sn on sn.oid = src.relnamespace
  join pg_class dst on dst.oid = x.confrelid join pg_namespace dn on dn.oid = dst.relnamespace
  where x.contype = 'f' and sn.nspname = 'public' and dn.nspname = 'public'
),
fns as (
  select json_object_agg(p.proname, json_build_object(
    'name', p.proname,
    'args', coalesce((
      select json_agg(json_build_object('name', u.nm, 'type', format_type(u.typ, null), 'hasDefault', u.i > p.pronargs - p.pronargdefaults) order by u.i)
      from unnest(p.in_names, p.proargtypes::oid[]) with ordinality u(nm, typ, i)
    ), '[]'::json),
    'returns', case when p.prorettype = 'void'::regtype then 'void' when p.proretset then 'set'
                    when rt.typtype = 'c' or p.prorettype = 'record'::regtype then 'composite' else 'scalar' end,
    'returnTable', case when rt.typtype = 'c' and rc.relkind in ('r', 'v', 'm', 'p') and rcn.nspname = 'public' then rc.relname end,
    'outColumns', coalesce((select json_agg(nm order by i) from unnest(p.proargnames, p.proargmodes) with ordinality u(nm, md, i) where md in ('o', 't', 'b')), '[]'::json)
  )) as map
  from (
    select p.*, case when p.proargnames is null then null when p.proargmodes is null then p.proargnames
      else (select array_agg(nm order by i) from unnest(p.proargnames, p.proargmodes) with ordinality u(nm, md, i) where md in ('i', 'b', 'v')) end as in_names
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  ) p
  join pg_type rt on rt.oid = p.prorettype
  left join pg_class rc on rc.oid = rt.typrelid left join pg_namespace rcn on rcn.oid = rc.relnamespace
)
select json_build_object(
  'relations', (select json_object_agg(r.relname, json_build_object('name', r.relname, 'columns', c.columns, 'pk', coalesce(p.pk, '[]'::json), 'unique', coalesce(u.unique_sets, '[]'::json)))
                from rels r join cols c using (oid) left join pks p using (oid) left join uniques u using (oid) where r.nspname = 'public'),
  'foreignKeys', coalesce((select list from fks), '[]'::json),
  'functions', coalesce((select map from fns), '{}'::json),
  'captured', (select json_object_agg(r.nspname || '.' || r.relname, json_build_object('columns', c.columns, 'pk', coalesce(p.pk, '[]'::json)))
               from rels r join cols c using (oid) left join pks p using (oid) where r.relkind = 'r')
) as schema
`

/** Whole weeks from day `from` to day `to` (YYYY-MM-DD), rounded down (negative before `from`). */
export function weeksBetween(from, to) {
  return Math.floor((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / (7 * 86400000))
}

/**
 * Builds the demo database in this process: fixture, every migration in filename order, the synthetic seed, the capture
 * triggers and the date-shift function, moved forward in whole weeks from the seed's reference day to `today`.
 * Shared by demo/build-snapshot.mjs and the demo tests. The caller closes `db`.
 */
export async function buildDemoDatabase({ today } = {}) {
  const [{ PGlite }, { pgcrypto }, { uuid_ossp }, { unaccent }, fs, path, url, crypto, seed] = await Promise.all([
    import('@electric-sql/pglite'), import('@electric-sql/pglite/contrib/pgcrypto'),
    import('@electric-sql/pglite/contrib/uuid_ossp'), import('@electric-sql/pglite/contrib/unaccent'),
    import('node:fs'), import('node:path'), import('node:url'), import('node:crypto'), import('./seed.mjs'),
  ])
  const root = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..')
  const day = today ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' })
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('today must be YYYY-MM-DD')

  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
  const buildStartedAt = (await db.query('select clock_timestamp() as t')).rows[0].t
  await db.exec(FIXTURE_SQL)
  const migrationsDir = path.join(root, 'supabase/migrations')
  const migrations = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()
  const fingerprint = crypto.createHash('sha256')
  for (const file of migrations) {
    const text = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    fingerprint.update(file).update('\0').update(text).update('\0')
    try { await db.exec(text) } catch (error) { throw new Error(`Demo database: ${file} failed: ${error.message}`) }
  }
  await db.exec(ARTWORK_SQL)
  await db.exec(seed.seedSql())
  // The journal cards are made by the application's own designs, so its TypeScript must be readable first.
  await import(url.pathToFileURL(path.join(root, 'tests/helpers/app/load-app-typescript.mjs')).href)
  await (await import('./journal-cards.mjs')).seedJournalCards(db)
  await (await import('./studio-creations.mjs')).seedStudio(db)
  await db.exec(CAPTURE_SQL)
  await db.exec(SHIFT_SQL)
  // What the clock stamped while the seed was written counts as the reference day, so the shift below carries it to the anchor day
  // and never past it. demo/build-snapshot.mjs does the same afterwards for the badge step.
  await db.query(`select demo.settle_build_time($1, clock_timestamp(), ($2::date)::timestamp at time zone 'America/New_York')`, [buildStartedAt, seed.REFERENCE_DAY])
  const shiftDays = weeksBetween(seed.REFERENCE_DAY, day) * 7
  if (shiftDays) await db.query('select demo.shift_dates($1)', [shiftDays])
  const anchorDay = new Date(Date.parse(`${seed.REFERENCE_DAY}T12:00:00Z`) + shiftDays * 86400000).toISOString().slice(0, 10)
  const introspection = (await db.query(INTROSPECT_SQL)).rows[0].schema
  return { db, migrations, migrationsSha256: fingerprint.digest('hex'), anchorDay, referenceDay: seed.REFERENCE_DAY, introspection, root, buildStartedAt }
}
