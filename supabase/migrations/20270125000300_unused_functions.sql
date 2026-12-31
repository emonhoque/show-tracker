-- MIG-183 (V2.3.9): removes functions that no released application calls any more.
--   the bulk importer of 2.2.4 (the application imports with public.run_show_package since 2.2.5): three functions;
--   the five answers kept for 2.3.5 (2.3.6 and later ask public.my_features and change with public.apply_feature_changes);
--   the switch of the export name, whose control left the application in 2.2.1.
-- No table, column or row changes. The column private.feature_settings.enabled stays: it is generated from "audience".
-- Compatibility: 2.3.6 to 2.3.8 call none of these. 2.3.5 and earlier can no longer be brought back (MIG-176).
-- Rollback: create the functions again from the migrations that define them.
begin;
set local lock_timeout = '5s';

drop function public.run_show_import(uuid, text, jsonb);
drop function public.begin_mixed_show_import(uuid, jsonb, text[]);
drop function private.append_show_import_lineup(uuid, jsonb, integer);
drop function public.feature_enabled(text);
drop function public.set_feature_enabled(text, boolean);
drop function public.journal_access(boolean);
drop function public.studio_access(boolean);
drop function public.venue_guide_access(boolean);
drop function public.set_my_export_brand_name(boolean);

-- Carriage-return guard (DR-144). Every incremental migration ends with this block, unchanged, just before its `commit;`.
-- It refuses the whole migration if a function this transaction created or replaced holds a carriage return: from a file
-- saved with CRLF endings, or from a paste into the SQL editor (how MIG-061 reached V2 Prod, DR-336). Functions written
-- by earlier transactions are not looked at.
do $guard$
declare
  v_functions text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into v_functions
    from pg_catalog.pg_proc p
   where p.xmin = pg_catalog.pg_current_xact_id()::xid
     and position(pg_catalog.chr(13) in p.prosrc) > 0;
  if v_functions is not null then
    raise exception 'carriage returns in function bodies, nothing was applied: %', v_functions;
  end if;
end;
$guard$;

commit;
