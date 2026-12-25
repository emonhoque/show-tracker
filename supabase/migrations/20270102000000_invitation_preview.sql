-- MIG-108 (V2.2): the invitation page can say who invited the reader, for which address, and what became of the link (FT-0380).
--
-- Why: the page knew nothing about the link it was opened with, so an expired, used or withdrawn invitation was discovered only after
-- the form was filled in, and an account whose address was never confirmed could not be finished from its own invitation.
--
-- public.invitation_preview(p_token text) reads one invitation by the SHA-256 of its link's token and answers one row:
--   state       valid | expired | used | pending | revoked | invalid
--               pending: used by an account whose address is not confirmed yet.
--               invalid: no such link (never issued, replaced by a newer link, or its account was removed). Every other column is null.
--   inviter     the inviting administrator's display name, null when that account is gone
--   email       the invited address
--   expires_at  when the link closes or closed
-- SECURITY DEFINER because a signed-out reader has no grant on public.invitations and gets none here. The token is the authority: 256
-- random bits, known only from the invitation itself, whose email already states the same facts. A malformed token is answered without
-- a lookup. Nothing is written, and nothing is decided: the registration triggers and the Before User Created hook stay the only
-- authority over who may join.
--
-- Compatibility: additive. The previous application never calls it; this one shows its ordinary form when the function is missing.
-- Rollback: drop function public.invitation_preview(text).
begin;

create function public.invitation_preview(p_token text)
returns table (state text, inviter text, email text, expires_at timestamp with time zone)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations%rowtype;
  v_confirmed timestamp with time zone;
begin
  if p_token ~ '^[0-9a-f]{64}$' then
    select * into v_inv from public.invitations i
     where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  end if;
  if v_inv.used_at is not null then
    select u.email_confirmed_at into v_confirmed from auth.users u where u.id = v_inv.used_by;
    -- The account it created is gone: the link opens nothing and names nobody.
    if not found then v_inv := null; end if;
  end if;
  if v_inv.id is null then
    return query select 'invalid'::text, null::text, null::text, null::timestamp with time zone;
    return;
  end if;
  return query select
    case
      when v_inv.used_at is not null and v_confirmed is null then 'pending'
      when v_inv.used_at is not null then 'used'
      when v_inv.revoked_at is not null then 'revoked'
      when v_inv.expires_at <= statement_timestamp() then 'expired'
      else 'valid'
    end,
    (select p.display_name from public.profiles p where p.id = v_inv.created_by),
    v_inv.email,
    v_inv.expires_at;
end;
$$;
comment on function public.invitation_preview(text) is
  'What the invitation page may say about the link it was opened with (MIG-108): state, inviter, address, expiry. Read only; it explains and never decides. Callable signed out: the token is the authority.';

revoke all on function public.invitation_preview(text) from public, anon, authenticated, service_role;
grant execute on function public.invitation_preview(text) to anon, authenticated;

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
