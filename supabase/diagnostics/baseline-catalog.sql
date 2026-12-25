-- Read-only catalog of the application schema, for scripts/generate-baseline.mjs (docs: supabase/README.md, "Rolling baseline convention").
--
--   psql ... -X -q -At -v ON_ERROR_STOP=1 -f supabase/diagnostics/baseline-catalog.sql
--
-- Prints ONE line of JSON: every object of the `public` and `private` schemas that a baseline revision has to recreate (tables and views with columns,
-- constraints, indexes, triggers and privileges, functions, enum types, policies), the application triggers on the Auth tables, and what the
-- generator cannot represent (`unsupported`, which makes it refuse). It reads catalogs and counts the rows of each table (initialization rows are checked against the previous revision); no application value, no secret, no setting.
-- Privileges are listed in the order the database stores them, so that a baseline can store them in the same order.
-- search_path is empty so that every deparsed name is schema-qualified, which is how the baseline files are written.
set search_path = '';
select json_build_object(
  'server_version', current_setting('server_version_num')::int,
  'owner', current_user,
  'extensions', (select coalesce(json_agg(json_build_object('name', e.extname, 'schema', n.nspname) order by e.extname), '[]') from pg_extension e join pg_namespace n on n.oid = e.extnamespace),
  'schemas', (select coalesce(json_agg(json_build_object('name', n.nspname, 'owner', pg_get_userbyid(n.nspowner), 'comment', obj_description(n.oid, 'pg_namespace'),
      'acl', (select coalesce(json_agg(json_build_object('grantee', case when x.grantee = 0 then 'public' else pg_get_userbyid(x.grantee) end, 'privilege', x.privilege_type, 'grantor', pg_get_userbyid(x.grantor), 'grantable', x.is_grantable) order by x.n), '[]') from aclexplode(n.nspacl) with ordinality as x(grantor, grantee, privilege_type, is_grantable, n))) order by n.nspname), '[]')
    from pg_namespace n where n.nspname in ('public', 'private')),
  'types', (select coalesce(json_agg(json_build_object('schema', n.nspname, 'name', t.typname, 'labels', (select json_agg(e.enumlabel order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid),
      'comment', obj_description(t.oid, 'pg_type'), 'acl', t.typacl::text) order by n.nspname, t.typname), '[]')
    from pg_type t join pg_namespace n on n.oid = t.typnamespace where t.typtype = 'e' and n.nspname in ('public', 'private')),
  'relations', (select coalesce(json_agg(json_build_object(
      'schema', n.nspname, 'name', c.relname, 'kind', c.relkind, 'rls', c.relrowsecurity, 'force', c.relforcerowsecurity, 'persistence', c.relpersistence, 'options', c.reloptions,
      'owner', pg_get_userbyid(c.relowner), 'comment', obj_description(c.oid, 'pg_class'), 'rows', case when c.relkind = 'r' then (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::int end,
      'acl', (select coalesce(json_agg(json_build_object('grantee', case when x.grantee = 0 then 'public' else pg_get_userbyid(x.grantee) end, 'privilege', x.privilege_type, 'grantor', pg_get_userbyid(x.grantor), 'grantable', x.is_grantable) order by x.n), '[]') from aclexplode(c.relacl) with ordinality as x(grantor, grantee, privilege_type, is_grantable, n)),
      'columns', (select coalesce(json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'notnull', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid),
          'identity', a.attidentity, 'generated', a.attgenerated, 'collation', a.attcollation <> t.typcollation, 'comment', col_description(c.oid, a.attnum),
          'acl', (select coalesce(json_agg(json_build_object('grantee', case when x.grantee = 0 then 'public' else pg_get_userbyid(x.grantee) end, 'privilege', x.privilege_type, 'grantor', pg_get_userbyid(x.grantor), 'grantable', x.is_grantable) order by x.n), '[]') from aclexplode(a.attacl) with ordinality as x(grantor, grantee, privilege_type, is_grantable, n))) order by a.attnum), '[]')
        from pg_attribute a join pg_type t on t.oid = a.atttypid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
      'constraints', (select coalesce(json_agg(json_build_object('name', co.conname, 'type', co.contype, 'definition', pg_get_constraintdef(co.oid), 'validated', co.convalidated, 'comment', obj_description(co.oid, 'pg_constraint')) order by co.conname), '[]')
        from pg_constraint co where co.conrelid = c.oid and co.contype not in ('n', 't')),
      'indexes', (select coalesce(json_agg(json_build_object('name', i.relname, 'definition', pg_get_indexdef(i.oid), 'comment', obj_description(i.oid, 'pg_class')) order by i.relname), '[]')
        from pg_index x join pg_class i on i.oid = x.indexrelid where x.indrelid = c.oid and not exists (select 1 from pg_constraint k where k.conindid = i.oid and k.conrelid = c.oid)),
      'triggers', (select coalesce(json_agg(json_build_object('name', t.tgname, 'definition', pg_get_triggerdef(t.oid), 'enabled', t.tgenabled, 'comment', obj_description(t.oid, 'pg_trigger')) order by t.tgname), '[]')
        from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal),
      'rules', (select count(*) from pg_rewrite r where r.ev_class = c.oid and r.rulename <> '_RETURN'),
      'definition', case when c.relkind = 'v' then pg_get_viewdef(c.oid) end
    ) order by n.nspname, c.relname), '[]')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')),
  'authTriggers', (select coalesce(json_agg(json_build_object('table', 'auth.' || c.relname, 'name', t.tgname, 'definition', pg_get_triggerdef(t.oid), 'enabled', t.tgenabled, 'comment', obj_description(t.oid, 'pg_trigger')) order by c.relname, t.tgname), '[]')
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where c.relnamespace = 'auth'::regnamespace and not t.tgisinternal and p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)),
  'policies', (select coalesce(json_agg(json_build_object('table', n.nspname || '.' || c.relname, 'name', p.polname, 'command', p.polcmd, 'permissive', p.polpermissive,
      'roles', (select json_agg(case when o = 0 then 'public' else pg_get_userbyid(o) end order by o) from unnest(p.polroles) o),
      'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid), 'comment', obj_description(p.oid, 'pg_policy')) order by n.nspname, c.relname, p.polname), '[]')
    from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace),
  'functions', (select coalesce(json_agg(json_build_object('schema', n.nspname, 'name', p.proname, 'arguments', pg_get_function_identity_arguments(p.oid), 'kind', p.prokind, 'language', l.lanname,
      'definition', pg_get_functiondef(p.oid), 'owner', pg_get_userbyid(p.proowner), 'comment', obj_description(p.oid, 'pg_proc'),
      -- A function that a constraint, a column default or an index calls must exist before the object that calls it, so it is created in the schema file.
      'early', exists (select 1 from pg_depend d where d.refclassid = 'pg_proc'::regclass and d.refobjid = p.oid
          and (d.classid in ('pg_constraint'::regclass, 'pg_attrdef'::regclass) or (d.classid = 'pg_class'::regclass and exists (select 1 from pg_class i where i.oid = d.objid and i.relkind = 'i')))),
      'acl', case when p.proacl is null then null else (select coalesce(json_agg(json_build_object('grantee', case when x.grantee = 0 then 'public' else pg_get_userbyid(x.grantee) end, 'privilege', x.privilege_type, 'grantor', pg_get_userbyid(x.grantor), 'grantable', x.is_grantable) order by x.n), '[]') from aclexplode(p.proacl) with ordinality as x(grantor, grantee, privilege_type, is_grantable, n)) end
    ) order by n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)), '[]')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang where n.nspname in ('public', 'private')
      -- A function that belongs to an extension, or that is a platform event-trigger function (public.rls_auto_enable on a hosted project), is not the application's.
      and p.prorettype <> 'event_trigger'::regtype
      and not exists (select 1 from pg_depend e where e.classid = 'pg_proc'::regclass and e.objid = p.oid and e.deptype = 'e')),
  -- What the generator has no way to write: it refuses rather than leave it out.
  'unsupported', (select coalesce(json_agg(x), '[]') from (
      select 'type ' || n.nspname || '.' || t.typname as x from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname in ('public', 'private') and t.typtype in ('d', 'r', 'm') 
      union all select 'default privileges in schema private' from pg_default_acl a where a.defaclnamespace = to_regnamespace('private')
      union all select 'event trigger ' || evtname from pg_event_trigger where evtfoid in (select oid from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace))
      union all select 'operator, cast or collation in ' || n.nspname from pg_operator o join pg_namespace n on n.oid = o.oprnamespace where n.nspname in ('public', 'private')
      union all select 'statistics object ' || s.stxname from pg_statistic_ext s join pg_namespace n on n.oid = s.stxnamespace where n.nspname in ('public', 'private')
      union all select 'publication ' || pubname from pg_publication where pubname not like 'supabase%'
    ) u)
) as catalog;
