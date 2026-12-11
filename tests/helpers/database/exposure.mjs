// What the API roles can reach in the application schemas, measured as effective privileges (docs: supabase/README.md, "Applying migrations").
//
// One SQL statement, shared by the install-safety test (PGlite) and by the runs on the real PostgreSQL 17 stack, so both measure the same thing.
// It lists one line `role|kind|object|privilege` for every privilege that anon, authenticated or service_role holds in `public` or `private`,
// and every privilege PUBLIC holds, on:
//   - tables, views and the like: select, insert, update, delete, truncate, references, trigger and (PostgreSQL 17 and later) maintain,
//     plus any column-level select, insert, update or references privilege;
//   - sequences: usage, select, update;
//   - functions: execute;
//   - the private schema: usage, create.
// "Effective" means what has_*_privilege answers: a grant to the role, a grant through role membership and a grant to PUBLIC (the built-in
// execute privilege of a new function included). Row-level security is deliberately not consulted: it does not restrict TRUNCATE, REFERENCES,
// TRIGGER or MAINTAIN and the service role bypasses it, so a privilege held is an exposure whether or not a policy exists.
// Objects that belong to an extension are skipped. The statement reads the catalog only.
export const EXPOSURE_SQL = `
with roles(r) as (values ('anon'), ('authenticated'), ('service_role')),
ver as (select current_setting('server_version_num')::int as v),
rel as (
  select c.oid, n.nspname || '.' || c.relname as name, c.relkind, c.relacl, c.relowner
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
),
fn as (
  select p.oid, p.oid::regprocedure::text as name, p.proacl, p.proowner
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
)
select x from (
  select r.r || '|table|' || rel.name || '|' || p.p as x
  from roles r cross join rel cross join ver
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'), ('maintain')) p(p)
  where rel.relkind <> 'S'
    and case when p.p = 'maintain' and ver.v < 170000 then false else has_table_privilege(r.r, rel.oid, p.p) end
  union all
  select r.r || '|column|' || rel.name || '|' || p.p
  from roles r cross join rel cross join (values ('select'), ('insert'), ('update'), ('references')) p(p)
  where rel.relkind <> 'S' and has_any_column_privilege(r.r, rel.oid, p.p)
  union all
  select r.r || '|sequence|' || rel.name || '|' || p.p
  from roles r cross join rel cross join (values ('usage'), ('select'), ('update')) p(p)
  where rel.relkind = 'S' and has_sequence_privilege(r.r, rel.oid, p.p)
  union all
  select r.r || '|function|' || fn.name || '|execute'
  from roles r cross join fn where has_function_privilege(r.r, fn.oid, 'execute')
  union all
  select r.r || '|schema|private|' || p.p
  from roles r cross join (values ('usage'), ('create')) p(p)
  where to_regnamespace('private') is not null and has_schema_privilege(r.r, 'private', p.p)
  union all
  select 'PUBLIC|' || case when rel.relkind = 'S' then 'sequence' else 'table' end || '|' || rel.name || '|' || a.privilege_type
  from rel cross join lateral aclexplode(coalesce(rel.relacl, acldefault((case when rel.relkind = 'S' then 's' else 'r' end)::"char", rel.relowner))) a
  where a.grantee = 0
  union all
  select 'PUBLIC|function|' || fn.name || '|' || a.privilege_type
  from fn cross join lateral aclexplode(coalesce(fn.proacl, acldefault('f'::"char", fn.proowner))) a
  where a.grantee = 0
  union all
  select 'PUBLIC|schema|private|' || a.privilege_type
  from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n'::"char", n.nspowner))) a
  where n.nspname = 'private' and a.grantee = 0
) s order by x`

/** The exposure lines of a database (a PGlite session or anything with `query`), sorted. */
export async function exposure(db) {
  return (await db.query(EXPOSURE_SQL)).rows.map((r) => r.x)
}
