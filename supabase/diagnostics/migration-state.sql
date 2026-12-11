-- Read-only probe for scripts/check-migration-history.mjs (docs: supabase/README.md, "Applying migrations").
--
--   psql "<connection>" -X -At -f supabase/diagnostics/migration-state.sql | node scripts/check-migration-history.mjs -
--
-- Prints one line `state:empty` or `state:populated`, then the registered migration versions, one per line. `empty` means the database holds
-- no application object: no private schema and no table, view, sequence or foreign table in public (a platform function in public, such as the
-- automatic-RLS helper of a hosted project, does not count). It changes nothing and prints no data.
select case
  when to_regnamespace('private') is null
    and not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S'))
  then 'state:empty' else 'state:populated' end;

-- The history table does not exist in a database that never had a migration; the case expression never runs the inner query then.
select v
from unnest(case
  when to_regclass('supabase_migrations.schema_migrations') is null then array[]::text[]
  else (xpath('/table/row/version/text()', query_to_xml('select version from supabase_migrations.schema_migrations', false, false, '')))::text[]
end) as v
order by v;
