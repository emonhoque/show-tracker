-- MIG-060 · Deployment identity marker (Bundle 4, WP-10, BD-5)
-- NOT APPLIED TO ANY HOSTED PROJECT
--
-- A database that can say which deployment it is. The production import executor (disabled, WP-10) reads this row as ONE of several
-- independent channels. It never decides by itself:
--   - the project reference derived from the connection address, the owner's environment pin and the owner-approved authorization
--     record must each agree with what the executor sees, whatever the database claims;
--   - the marker must then agree too: its environment, the SHA-256 of the project reference it was written for, and the SHA-256 of
--     a secret token the owner holds. The database stores only hashes, so reading the table reveals nothing usable.
-- A copy of the production database (a restored backup, a clone, a dump loaded into another project) carries the same marker row, but
-- it is reached through a different project address, so the project reference hash in the row no longer matches the connection and
-- the executor refuses it. The marker is therefore evidence about the database, never a credential, and cannot authorize a target.
--
-- The row is written once, by the reviewed production setup step (a statement run by the owner as the database owner after the
-- migrations), and cannot afterwards be changed through the application, the Data API or the owner's own routine statements:
-- RLS is on, no role holds any privilege on the table, and a statement-level trigger refuses update, delete and truncate for every
-- role (removing it takes a deliberate change to the schema, which the equivalence tooling reports). A table, not a database
-- setting, so the marker is part of the reviewed schema, is visible to the catalog comparison and has a testable write-once rule.
-- Development carries no marker; its identity is the allow-listed project hash.
--
-- No data is written by this file. Recovery (forward): drop the trigger, the function and the table.

begin;

create table private.deployment_identity (
  singleton boolean primary key default true constraint deployment_identity_singleton check (singleton),
  environment text not null constraint deployment_identity_environment check (environment in ('development', 'production')),
  project_ref_sha256 text not null constraint deployment_identity_project check (project_ref_sha256 ~ '^[0-9a-f]{64}$'),
  token_sha256 text not null constraint deployment_identity_token check (token_sha256 ~ '^[0-9a-f]{64}$'),
  recorded_at timestamptz not null default now()
);
comment on table private.deployment_identity is
  'At most one row (MIG-060): which deployment this database is, as hashes (environment, project reference, owner token). Written once by the reviewed setup step; evidence for the production import executor, never a credential.';
alter table private.deployment_identity enable row level security;
revoke all on table private.deployment_identity from public, anon, authenticated, service_role;

create function private.protect_deployment_identity()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  raise exception using errcode = '42501', message = 'The deployment identity is write-once.';
end;
$function$;
revoke all on function private.protect_deployment_identity() from public, anon, authenticated, service_role, supabase_auth_admin;
create trigger deployment_identity_write_once before update or delete or truncate on private.deployment_identity
  for each statement execute function private.protect_deployment_identity();

commit;
