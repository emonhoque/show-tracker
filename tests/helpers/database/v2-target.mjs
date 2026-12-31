// A fresh V2 database in PGlite for tests that need the real schema: Supabase role and auth stubs (as in
// tests/db/baseline.test.mjs), then every file of the install source in order (supabase/migrations by default; ST_MIGRATION_SOURCE or the
// `source` argument select the consolidated baseline or the historical chain, see migration-source.mjs). Synthetic only.
// PGlite 0.6.x is PostgreSQL 19, not 17 (the importer accepts it as a test engine and says so); real 17.x is covered by
// the throwaway Supabase stack described in the importer's operator guide.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { installDir } from './migration-source.mjs'

const STUBS = `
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
  -- Same stub as tests/db/baseline.test.mjs: a fixture that claims no amr is an ordinary password sign-in (MIG-056 requires a
  -- primary credential); a check of a link session sets its own amr, which wins.
  create function auth.jwt() returns jsonb language sql stable as
    $$ select jsonb_build_object('amr', jsonb_build_array(jsonb_build_object('method', 'password')))
         || coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth, extensions, public to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`
/**
 * An empty platform: the role and auth stubs and no application object. `defaults` selects the default privileges that new objects in
 * public receive before any explicit statement, as measured on the two Supabase environments (DATABASE.md section 2 "Default privileges:
 * local versus hosted"): `local` (the stock stack: every privilege for the API roles on tables, sequences and functions) or `hosted`
 * (tables get only TRUNCATE, REFERENCES and TRIGGER; sequences and functions get nothing beyond the built-in PUBLIC execute). `global` is a
 * hostile superset used by the install-safety test: the hosted defaults plus owner defaults that are not limited to public (every privilege on
 * tables, sequences and functions of any schema created later, and usage on new schemas).
 */
export async function emptyPlatform(defaults = 'hosted') {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
  await db.exec(STUBS)
  await db.exec(defaults === 'local'
    ? `alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
       alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
       alter default privileges in schema public grant all on functions to anon, authenticated, service_role;`
    : `alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated, service_role;${defaults === 'global' ? `
       -- Hostile variant: the owner's default privileges are not limited to public, so objects of a schema created later (private) receive them too.
       alter default privileges grant all on tables to anon, authenticated, service_role;
       alter default privileges grant all on sequences to anon, authenticated, service_role;
       alter default privileges grant all on functions to anon, authenticated, service_role;
       alter default privileges grant usage on schemas to anon, authenticated, service_role;` : ''}`)
  return db
}

/**
 * @param {string} [source] a directory of migration files; default: the install source (see installDir)
 * @param {(file: string) => boolean} [include] which files of it to apply (default: every .sql file)
 */
export async function buildV2Target(source = installDir(), include = () => true) {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
  await db.exec(STUBS)
  for (const f of readdirSync(source).filter((x) => x.endsWith('.sql') && include(x)).sort()) {
    await db.exec(readFileSync(join(source, f), 'utf8'))
  }
  return db
}
