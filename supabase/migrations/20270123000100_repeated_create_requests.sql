-- MIG-172: a request that creates a record can be sent again without creating a second one.
--
-- When the answer to a request is lost, the member is told to try again. The form gives each new record a key and sends the same key again;
-- the server passes it on in the header `idempotency-key`. Here the key becomes the id of the new row, so the primary key refuses the second
-- one, and the application answers with the row that is there.
--
-- A caller still cannot choose an id (no INSERT right on `id` is granted): the id is a hash of the account, the table and the key, so a key
-- leads only to rows of the caller's own making. A request without the header, and the service role, get a random id as before.
--
-- Compatibility: additive. The previous application sends no key; the new one works without this file, only without the protection.
-- Rollback: drop the seven triggers `aa_created_once` and private.name_created_record().
begin;
set local lock_timeout = '5s';

create function private.name_created_record()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_key text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'idempotency-key';
  v_hash text;
begin
  if v_user is not null and v_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_hash := md5(v_user::text || ':' || tg_table_name || ':' || v_key);
    -- The version and variant digits of a random UUID, which the application's own checks expect.
    new.id := (left(v_hash, 12) || '4' || substr(v_hash, 14, 3) || '8' || substr(v_hash, 18))::uuid;
  end if;
  return new;
end;
$$;
comment on function private.name_created_record() is
  'BEFORE INSERT: gives a record the id that belongs to this account, table and idempotency key, so the same request sent twice is refused by the primary key.';
revoke all on function private.name_created_record() from public, anon, authenticated, service_role;

-- Named to run first: the readable address of a show, group or venue is made from the id by a later trigger.
create trigger aa_created_once before insert on public.shows for each row execute function private.name_created_record();
create trigger aa_created_once before insert on public.show_series for each row execute function private.name_created_record();
create trigger aa_created_once before insert on public.venues for each row execute function private.name_created_record();
create trigger aa_created_once before insert on public.merch_items for each row execute function private.name_created_record();
create trigger aa_created_once before insert on public.festival_info_items for each row execute function private.name_created_record();
create trigger aa_created_once before insert on public.companion_checklist_items for each row execute function private.name_created_record();
-- A presale is announced and reminded of, so a second one is told to everybody. It is added by functions that keep the caller's session.
create trigger aa_created_once before insert on public.presales for each row execute function private.name_created_record();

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
