-- Catalog equivalence inventory (read-only). Bundle 4, WP-09.
--
-- Returns one row per application-owned catalog object: (sec, key, payload).
--   sec     the object class (see the list below)
--   key     a stable identity for the object, independent of OIDs and ordinal numbers
--   payload everything about the object that matters for behaviour, privilege or security, as one canonical line
--
-- Two databases are equivalent when their (sec, key, payload) sets are equal, apart from differences that are listed, with a
-- reason, in scripts/lib/schema-equivalence/intentional-differences.mjs. The comparison itself is scripts/lib/schema-equivalence/.
--
-- The result contains NO row data and no secret: only structure, privileges, comments and function source. Safe to run read-only
-- on any development or production database that the caller is authorised to inspect (AGENT-RULES section 9 still applies).
--
-- Scope: every non-platform schema (`public`, `private`, and any left-over schema such as hosted `_v1_import_backup`), plus the application's bindings into platform schemas: triggers on
-- `auth.users` / `auth.identities`, the migration-created objects in `storage`, and the extensions and event triggers of the
-- database. Objects that belong to an extension (pg_depend deptype 'e') are excluded. Platform-managed schemas are not inventoried.
--
-- Sections: extension, schema, relation, column, constraint, index, trigger, policy, function, type, sequence, defacl,
-- eventtrigger, view, publication, pubtable, statsobject, dbsetting, platformbinding.
--
-- Comparison is exact. Nothing is normalised by pattern: no comment stripping, no whitespace collapsing, no case folding. Text
-- reaches the comparison character for character, so a difference inside a string literal, a default, a policy expression or a
-- comment is a difference. The only transformations are structural and reversible:
--   * the payload is written on one line by escaping backslash, line feed, carriage return and tab (\\, \n, \r, \t), which loses nothing;
--   * a function definition is hashed after replacing each CARRIAGE RETURN + LINE FEED pair by a line feed (md5 of pg_get_functiondef;
--     a lone carriage return is kept). Bodies applied from a Windows working copy carry CRLF (105 of 155 functions on hosted
--     development at 2026-12-11) while the fresh production build is made from LF files. The line-ending counts of the stored body
--     (`lf`, `crlf`) are listed beside the hash so a whole-file conversion can be told from a partial one; comparing policies
--     decide whether to accept it (policies.mjs), and the application digest drops them only when the conversion is complete.
-- Ordinal column positions are kept (they decide COPY order and the importer's column contract); OIDs are never used.

with
-- Application scope: every schema that is not PostgreSQL's own and not a Supabase platform schema. That is `public`, `private` and any
-- other schema an operation left behind (hosted development holds `_v1_import_backup`); a schema nobody expected shows up as objects.
ns as (select oid, nspname from pg_namespace
        where nspname not like 'pg\_%' and nspname <> 'information_schema'
          and nspname not in ('auth', 'storage', 'realtime', 'extensions', 'graphql', 'graphql_public', 'vault', 'pgbouncer', 'supabase_functions',
                              'supabase_migrations', 'net', 'cron', 'pgsodium', 'pgsodium_masks', '_realtime', '_analytics')),
ext_owned as (select objid from pg_depend where deptype = 'e' and classid = 'pg_class'::regclass),
ext_owned_proc as (select objid from pg_depend where deptype = 'e' and classid = 'pg_proc'::regclass),
ext_owned_type as (select objid from pg_depend where deptype = 'e' and classid = 'pg_type'::regclass),
rels as (
  select c.oid, n.nspname, c.relname, c.relkind, c.relowner, c.relrowsecurity, c.relforcerowsecurity, c.relpersistence,
         c.reloptions, c.relreplident, c.relacl, c.relispartition, c.reltablespace
    from pg_class c join ns n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and c.oid not in (select objid from ext_owned)
),
x(sec, key, payload) as (
  -- Every key and payload is explicitly text: a `name` in the first branch would otherwise truncate every key at 63 characters.
  -- extensions: name, version and schema (the platform may carry more than the application needs; the comparison policy decides)
  select 'extension', e.extname::text, concat_ws('|', 'version=' || e.extversion, 'schema=' || n.nspname)
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace
  union all
  select 'schema', n.nspname::text, concat_ws('|', 'owner=' || pg_get_userbyid(n.nspowner),
         'acl=' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(n.nspacl) a), 'NULL'),
         'cmt=' || coalesce(obj_description(n.oid, 'pg_namespace'), ''))
    from pg_namespace n where n.oid in (select oid from ns)
  union all
  select 'relation', r.nspname || '.' || r.relname,
         concat_ws('|', 'kind=' || r.relkind::text, 'owner=' || pg_get_userbyid(r.relowner), 'persist=' || r.relpersistence::text,
           'rls=' || r.relrowsecurity, 'force=' || r.relforcerowsecurity, 'replident=' || r.relreplident::text,
           'opts=' || coalesce(array_to_string(r.reloptions, ','), ''), 'partition=' || r.relispartition,
           'tablespace=' || r.reltablespace::text,
           'acl=' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(r.relacl) a), 'NULL'),
           'cmt=' || coalesce(obj_description(r.oid, 'pg_class'), ''))
    from rels r
  union all
  select 'column', r.nspname || '.' || r.relname || '.' || a.attname,
         concat_ws('|', 'pos=' || a.attnum, 'type=' || format_type(a.atttypid, a.atttypmod), 'notnull=' || a.attnotnull,
           'default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), 'identity=' || a.attidentity::text,
           'generated=' || a.attgenerated::text, 'collation=' || coalesce((select collname from pg_collation where oid = a.attcollation and a.attcollation <> 0), ''),
           'storage=' || a.attstorage::text, 'compression=' || a.attcompression::text,
           'cacl=' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(a.attacl) x), 'NULL'),
           'cmt=' || coalesce(col_description(r.oid, a.attnum), ''))
    from rels r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  union all
  select 'constraint', r.nspname || '.' || r.relname || '.' || co.conname,
         concat_ws('|', 'type=' || co.contype::text, pg_get_constraintdef(co.oid), 'validated=' || co.convalidated,
           'deferrable=' || co.condeferrable, 'deferred=' || co.condeferred, 'inherit=' || co.conislocal,
           'cmt=' || coalesce(obj_description(co.oid, 'pg_constraint'), ''))
    from rels r join pg_constraint co on co.conrelid = r.oid
  union all
  select 'index', n.nspname || '.' || t.relname || '.' || i.relname,
         concat_ws('|', pg_get_indexdef(i.oid), 'valid=' || x.indisvalid, 'ready=' || x.indisready, 'live=' || x.indislive,
           'unique=' || x.indisunique, 'primary=' || x.indisprimary, 'immediate=' || x.indimmediate,
           'cmt=' || coalesce(obj_description(i.oid, 'pg_class'), ''))
    from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class t on t.oid = x.indrelid join ns n on n.oid = t.relnamespace
   where t.oid not in (select objid from ext_owned)
  union all
  select 'trigger', tn.nspname || '.' || c.relname || '.' || t.tgname,
         concat_ws('|', 'enabled=' || t.tgenabled::text, pg_get_triggerdef(t.oid),
           'fn=' || pn.nspname || '.' || p.proname, 'cmt=' || coalesce(obj_description(t.oid, 'pg_trigger'), ''))
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace tn on tn.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid join pg_namespace pn on pn.oid = p.pronamespace
   where not t.tgisinternal and (tn.oid in (select oid from ns) or (tn.nspname = 'auth' and c.relname in ('users', 'identities')))
  union all
  select 'policy', r.nspname || '.' || r.relname || '.' || pl.polname,
         concat_ws('|', 'cmd=' || pl.polcmd::text, 'permissive=' || pl.polpermissive,
           'roles=' || coalesce((select string_agg(case when o = 0 then 'public' else pg_get_userbyid(o) end, ',' order by case when o = 0 then 'public' else pg_get_userbyid(o) end) from unnest(pl.polroles) o), ''),
           'using=' || coalesce(pg_get_expr(pl.polqual, pl.polrelid), ''), 'check=' || coalesce(pg_get_expr(pl.polwithcheck, pl.polrelid), ''),
           'cmt=' || coalesce(obj_description(pl.oid, 'pg_policy'), ''))
    from rels r join pg_policy pl on pl.polrelid = r.oid
  union all
  select 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         -- free text (the comment) comes last so that no later field can be forged from inside it
         concat_ws('|', 'kind=' || p.prokind::text, 'owner=' || pg_get_userbyid(p.proowner), 'lang=' || l.lanname,
           'secdef=' || p.prosecdef, 'volatile=' || p.provolatile::text, 'strict=' || p.proisstrict, 'leakproof=' || p.proleakproof,
           'parallel=' || p.proparallel::text, 'cost=' || p.procost, 'rows=' || p.prorows,
           'returns=' || pg_get_function_result(p.oid), 'config=' || coalesce(array_to_string(p.proconfig, ';'), ''),
           'acl=' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), 'NULL'),
           'def_md5=' || md5(replace(case when p.prokind in ('f', 'p') then pg_get_functiondef(p.oid) else p.prosrc end, chr(13) || chr(10), chr(10))),
           'lf=' || (length(p.prosrc) - length(replace(p.prosrc, chr(10), ''))),
           'crlf=' || ((length(p.prosrc) - length(replace(p.prosrc, chr(13) || chr(10), ''))) / 2),
           'cmt=' || coalesce(obj_description(p.oid, 'pg_proc'), ''))
    from pg_proc p join ns n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
   where p.oid not in (select objid from ext_owned_proc)
  union all
  select 'type', n.nspname || '.' || t.typname,
         concat_ws('|', 'kind=' || t.typtype::text, 'owner=' || pg_get_userbyid(t.typowner),
           'labels=' || coalesce((select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid), ''),
           'domain=' || coalesce(format_type(t.typbasetype, t.typtypmod), '') || ' notnull=' || t.typnotnull || ' default=' || coalesce(t.typdefault, ''),
           'acl=' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(t.typacl) a), 'NULL'),
           'cmt=' || coalesce(obj_description(t.oid, 'pg_type'), ''))
    from pg_type t join ns n on n.oid = t.typnamespace
   where t.typtype in ('e', 'd', 'c', 'r', 'm') and t.oid not in (select objid from ext_owned_type)
     and not exists (select 1 from pg_class c where c.reltype = t.oid) and t.typname not like '\_%'
  union all
  select 'sequence', r.nspname || '.' || r.relname,
         concat_ws('|', 'type=' || format_type(s.seqtypid, null), 'start=' || s.seqstart, 'incr=' || s.seqincrement, 'min=' || s.seqmin,
           'max=' || s.seqmax, 'cache=' || s.seqcache, 'cycle=' || s.seqcycle,
           'ownedby=' || coalesce((select d.refobjid::regclass::text || '.' || d.refobjsubid from pg_depend d where d.objid = r.oid and d.deptype in ('a', 'i') and d.refclassid = 'pg_class'::regclass limit 1), ''))
    from rels r join pg_sequence s on s.seqrelid = r.oid
  union all
  select 'defacl', coalesce(pg_get_userbyid(d.defaclrole), '') || ' ns=' || coalesce(nullif(d.defaclnamespace, 0)::regnamespace::text, '*') || ' kind=' || d.defaclobjtype::text,
         'acl=' || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(d.defaclacl) a), 'NULL')
    from pg_default_acl d
  union all
  select 'eventtrigger', et.evtname::text, concat_ws('|', 'event=' || et.evtevent, 'enabled=' || et.evtenabled::text,
         'fn=' || et.evtfoid::regproc::text, 'tags=' || coalesce(array_to_string(et.evttags, ','), ''), 'owner=' || pg_get_userbyid(et.evtowner))
    from pg_event_trigger et
  union all
  select 'view', r.nspname || '.' || r.relname, 'def_md5=' || md5(pg_get_viewdef(r.oid, true)) || '|kind=' || r.relkind::text
    from rels r where r.relkind in ('v', 'm')
  union all
  select 'publication', pu.pubname::text, concat_ws('|', 'all=' || pu.puballtables, 'insert=' || pu.pubinsert, 'update=' || pu.pubupdate,
         'delete=' || pu.pubdelete, 'truncate=' || pu.pubtruncate, 'viaroot=' || pu.pubviaroot)
    from pg_publication pu
  union all
  -- One row per application table that any publication (including FOR ALL TABLES and FOR TABLES IN SCHEMA) actually publishes, with
  -- its column list and row filter. The publication itself is platform state; what it publishes from our schemas is not.
  select 'pubtable', pt.pubname || ' ' || pt.schemaname || '.' || pt.tablename,
         concat_ws('|', 'columns=' || coalesce(array_to_string(pt.attnames, ','), ''), 'filter=' || coalesce(pt.rowfilter, ''))
    from pg_publication_tables pt where pt.schemaname in (select nspname from ns)
  union all
  select 'statsobject', n.nspname || '.' || se.stxname, concat_ws('|', 'kinds=' || se.stxkind::text, 'owner=' || pg_get_userbyid(se.stxowner))
    from pg_statistic_ext se join ns n on n.oid = se.stxnamespace
  union all
  -- per-database and per-role settings, for instance the importer's target identity (show_tracker.import_target). Environment-specific.
  -- Values are never printed (a setting can hold a secret): each setting is its name and the md5 of its value, except the importer's own
  -- identity setting, which is a non-secret label and is kept readable.
  select 'dbsetting', coalesce((select datname from pg_database where oid = s.setdatabase), '*') || ' role=' || coalesce((select rolname from pg_roles where oid = s.setrole), '*'),
         (select string_agg(split_part(c, '=', 1) || '=' || case when split_part(c, '=', 1) like 'show\_tracker.%' then substr(c, length(split_part(c, '=', 1)) + 2) else md5(substr(c, length(split_part(c, '=', 1)) + 2)) end, ';' order by c) from unnest(s.setconfig) c)
    from pg_db_role_setting s
  union all
  -- the application's own policies and objects in the platform schemas created by migrations (none expected at present)
  select 'platformbinding', 'storage.policy:' || pl.polname, 'table=' || c.relname || '|cmd=' || pl.polcmd::text
    from pg_policy pl join pg_class c on c.oid = pl.polrelid join pg_namespace sn on sn.oid = c.relnamespace
   where sn.nspname = 'storage' and pl.polname like 'show\_tracker\_%'
)
-- The payload is one line: backslash, line feed, carriage return and tab are escaped, nothing else is touched.
select sec, key,
       replace(replace(replace(replace(payload, chr(92), chr(92) || chr(92)), chr(10), chr(92) || 'n'), chr(13), chr(92) || 'r'), chr(9), chr(92) || 't') as payload
  from x order by sec, key;
