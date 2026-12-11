-- MIG-056 (candidate, Phase 9 parallel assignment A; not applied anywhere): an email link is not a sign-in.
--
-- Supabase Auth gives every session created from an email link (password recovery, signup confirmation, email change,
-- magic link) the same claims: aal1 with amr [{ "method": "otp" }]. There is no recovery-specific claim, and a recovery
-- token also verifies under the `email` and `magiclink` types, so such a session cannot be recognised by its purpose.
-- It can be recognised by what it is not: a member signs in with a password or an OAuth provider, and those sessions
-- carry the `password` or `oauth` method.
--
-- Rule: membership requires a primary credential in the session's `amr` (the same rule as lib/auth/session-kind.ts).
-- A session that only an email link created is therefore not a member for any table or function that asks
-- private.is_member() or private.is_admin(), which is every row level security policy and every callable function.
-- It matters to the Data API and RPC: the application keeps such a session out of its own routes, and this stops the same
-- token being used directly. Missing or malformed `amr` is refused (fail closed).
--
-- The one callable function that decided on auth.uid() alone, claim_my_legacy_identities(), gets the same rule so a
-- recovery session cannot attach a member's historical records.

begin;

create function private.has_primary_session()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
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
$$;

-- Called only from the security definer functions below (their owner runs it); no API role calls it directly.
revoke all on function private.has_primary_session() from public, anon, authenticated, service_role;

create or replace function private.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and private.has_primary_session()
     and exists (select 1 from public.profiles p where p.id = auth.uid());
$$;

create or replace function public.claim_my_legacy_identities()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select case
    when private.has_primary_session() then private.apply_legacy_claims(auth.uid())
    else jsonb_build_object('status', 'not_authenticated')
  end;
$$;

commit;
