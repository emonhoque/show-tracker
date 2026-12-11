-- Read-only probe for scripts/check-migration-history.mjs (docs: supabase/README.md, "Applying migrations").
--
--   set -o pipefail
--   psql "<connection>" -X -At -v ON_ERROR_STOP=1 -f supabase/diagnostics/migration-state.sql | node scripts/check-migration-history.mjs -
--
-- ONE statement, so it either answers completely or prints nothing: a failed connection, a failed query or a permission error produces no
-- output (the error goes to stderr), and the planner refuses an empty answer. The answer is, in this order:
--
--   state:empty | state:populated      `empty` means the database holds no application object: no private schema and no table, view,
--                                       sequence or foreign table in public (a platform function in public, such as the automatic-RLS
--                                       helper of a hosted project, does not count)
--   version:<14 digits>                every registered migration version, one per line, ascending (none when the history table is absent)
--   probe:complete versions=<n>        the closing line, with the number of version lines above it
--
-- The closing line is how the planner knows that nothing was cut off; it accepts no answer without it, or whose count does not match.
-- The probe changes nothing and prints no data.
with s as (
  select case
    when to_regnamespace('private') is null
      and not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S'))
    then 'empty' else 'populated' end as state
),
v as (
  -- The history table does not exist in a database that never had a migration; the case expression never runs the inner query then.
  select x from unnest(case
    when to_regclass('supabase_migrations.schema_migrations') is null then array[]::text[]
    else (xpath('/table/row/version/text()', query_to_xml('select version from supabase_migrations.schema_migrations', false, false, '')))::text[]
  end) as x
)
select line from (
  select 0 as o, 'state:' || state as line from s
  union all select 1, 'version:' || x from v
  union all select 2, 'probe:complete versions=' || (select count(*) from v)
) t
order by o, line;
