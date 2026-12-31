// What the migrations expect of a Supabase database, for the in-process test database.
export const STUBS = `
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
  create schema extensions; create schema auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz, banned_until timestamptz, encrypted_password text,
    raw_app_meta_data jsonb default '{}'::jsonb,
    raw_user_meta_data jsonb default '{}'::jsonb, is_anonymous boolean default false);
  create table auth.identities (
    provider text not null, provider_id text not null,
    user_id uuid not null references auth.users (id) on delete cascade, identity_data jsonb not null, id uuid not null default gen_random_uuid(), created_at timestamptz default now(),
    primary key (provider, provider_id)
  );
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);
  grant select, insert, update on auth.users, auth.identities to supabase_auth_admin;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  -- A fixture that sets only a subject, or claims without amr, is an ordinary password sign-in, as every session these checks
  -- stand for is (MIG-056 requires a primary credential in amr). A check of a link session sets its own amr, which wins.
  create function auth.jwt() returns jsonb language sql stable as
    $$ select jsonb_build_object('amr', jsonb_build_array(jsonb_build_object('method', 'password')))
         || coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth, extensions, public to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`
