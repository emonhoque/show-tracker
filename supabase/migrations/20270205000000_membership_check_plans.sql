-- Provisional (V2.3.9, E-01): no number and no pin until it is integrated. It depends on none of the provisional files before it.
--
-- The check whether the caller is a member keeps its plan. Every policy and nearly every function asks it, 50 to 100 times for one page. In the language SQL
-- PostgreSQL 17 plans it, and the functions in it, again at every call, and that took most of its time (PostgreSQL 18 and later do not). In plpgsql a
-- connection keeps the plan.
--
-- Four functions with the same signatures, owners, grants, volatility and search_path, and word for word the same questions. No answer is remembered: a
-- suspension, a planned deletion or an ended session counts at the next question, as before. Whoever replaces one of them later keeps the language
-- (tests/db/membership-check.test.mjs).
--
-- Compatibility: the application works with either form. Rollback: create the four functions again from 20270103000100 (has_primary_session) and
-- 20270123000200 (the others).
begin;
set local lock_timeout = '5s';

create or replace function private.has_primary_session()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end
    ) as entry(value)
    where coalesce(
      case jsonb_typeof(entry.value)
        when 'object' then entry.value ->> 'method'
        when 'string' then entry.value #>> '{}'
      end, '') in ('password', 'oauth')
  );
end;
$function$;

create or replace function private.account_is_active(p_user uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return not exists (select 1 from auth.users u where u.id = p_user and u.banned_until > statement_timestamp())
     and not exists (select 1 from private.account_consolidations c
                      where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'))
     and not exists (select 1 from private.account_suspensions s where s.user_id = p_user)
     and not exists (select 1 from private.account_deletions d where d.user_id = p_user);
end;
$function$;

create or replace function private.is_account_holder()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and private.has_primary_session()
     and exists (select 1 from public.profiles p where p.id = auth.uid())
     and not exists (select 1 from auth.users u where u.id = auth.uid() and u.banned_until > statement_timestamp())
     and not exists (select 1 from private.account_suspensions s where s.user_id = auth.uid())
     and not exists (select 1 from private.account_consolidations c where c.secondary_sha256 = encode(sha256(convert_to(auth.uid()::text, 'UTF8')), 'hex'))
     and (not exists (select 1 from private.session_cutoffs c where c.user_id = auth.uid())
          or private.session_is_open(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid));
end;
$$;

create or replace function private.is_member()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return private.is_account_holder() and (private.account_is_active(auth.uid()) or private.export_is_open());
end;
$function$;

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
