-- MIG-136 (V2.3.0): the private store for the Journal's photos (FT-0079, DEC-995, DEC-999).
--
-- One bucket, "journal": private, JPEG only, 1 MB for a file. A member reads a file when a photo row of their own names it (MIG-135),
-- and may add one only where such a row waits for it. There is no rule for changing or deleting a file, so no signed-in person can:
-- files are deleted by the scheduled job. Administrators have no rule of their own.
--
-- A file's name is a random number with no member in it. Where no Storage service exists (the public Demo, the database tests), this
-- migration does nothing.
--
-- Compatibility: additive. Rollback: drop the two policies; the empty bucket is deleted through the Storage service.
begin;

do $store$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No Storage service here: the Journal has no photo store.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('journal', 'journal', false, 1048576, array['image/jpeg']);
  execute $policy$
    create policy journal_photos_read_own on storage.objects for select to authenticated
      using (bucket_id = 'journal' and (select private.is_member())
             and exists (select 1 from public.journal_photos p where p.user_id = (select auth.uid()) and p.file::text || '.jpg' = objects.name))
  $policy$;
  execute $policy$
    create policy journal_photos_add_reserved on storage.objects for insert to authenticated
      with check (bucket_id = 'journal' and (select private.journal_open())
             and exists (select 1 from public.journal_photos p where p.user_id = (select auth.uid()) and not p.arrived and p.file::text || '.jpg' = objects.name))
  $policy$;
end;
$store$;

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
