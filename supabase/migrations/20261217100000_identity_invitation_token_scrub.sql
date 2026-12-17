-- Show Tracker V2 · MIG-066 · no plaintext invitation token in Auth identity records (SEC-042, DR-381)
--
-- Auth copies the sign-up data, including the invitation token, into auth.identities.identity_data. strip_invite_token only cleans
-- auth.users, so the token stayed readable by the account owner and held in database backups. No misuse was found; this closes it.
--
-- 1. A trigger on auth.identities removes the key from every identity record as it is written (insert, or an update of identity_data).
-- 2. The key is removed from the rows that already hold it.
--
-- The proof that an account was created with an invitation (private.invitation_proofs, MIG-065) is recorded from auth.users before
-- the token is stripped there and does not read identity_data, so it is unaffected. No signature, privilege or result shape changes.
-- The new function is revoked from PUBLIC and the API roles (DATABASE §2, DEC-081) and granted to nobody.

-- One transaction: a failure leaves nothing applied.
begin;

-- SECURITY INVOKER on purpose: it only rewrites the row being written, so it needs no privilege of its own. A trigger function is
-- checked for EXECUTE when the trigger is created, not each time it fires.
create function private.strip_identity_invite_token()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.identity_data := new.identity_data - 'invite_token';
  return new;
end;
$$;

revoke all on function private.strip_identity_invite_token() from public, anon, authenticated, service_role;

-- The condition keeps every other identity write (sign-in refreshes of Google and Discord data included) untouched.
create trigger strip_invite_token_on_identity before insert or update of identity_data on auth.identities
  for each row
  when (new.identity_data ? 'invite_token')
  execute function private.strip_identity_invite_token();

-- Rows written before this migration. The trigger above also fires for this update; the explicit expression keeps it readable.
update auth.identities
   set identity_data = identity_data - 'invite_token'
 where identity_data ? 'invite_token';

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
