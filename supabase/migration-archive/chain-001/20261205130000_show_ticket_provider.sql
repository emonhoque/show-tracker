-- Phase 4A (DEC-096, MIG-021): optional official ticketing provider on a show.
--
-- One additive, nullable column holding a provider KEY (for example 'ticketmaster'). The list of supported
-- providers and their verified HTTPS destinations lives in application code (lib/ticket-providers.ts), so a new
-- provider never needs a migration. The database only guarantees the key's shape (lowercase letters, digits and
-- underscores, 1 to 32 characters, starting with a letter); an unknown key is treated as "unspecified" by the
-- application. Existing shows keep NULL, ticket_url is untouched, and the Discord bot's reads of `shows` are
-- unaffected (an added nullable column).
--
-- Privileges: shows insert and update are granted by column, so the new column is granted explicitly. Nothing
-- else changes (no new policy; members already insert and update shows, administrators delete).
--
-- Each migration file is one multi-statement batch, applied atomically by the migration runner and by the SQL
-- editor: if any statement fails nothing is applied.
--
-- Recovery (forward migration): revoke the two column grants, then `alter table public.shows drop column
-- ticket_provider` (drops the constraint with it). Do this only before any show has been given a provider, or
-- accept losing those values.
alter table public.shows add column ticket_provider text;

alter table public.shows add constraint shows_ticket_provider_format
  check (ticket_provider is null or ticket_provider ~ '^[a-z][a-z0-9_]{0,31}$');

comment on column public.shows.ticket_provider is
  'Key of the show''s official ticketing provider (application registry, lib/ticket-providers.ts); NULL means unspecified.';

grant insert (ticket_provider) on public.shows to authenticated;
grant update (ticket_provider) on public.shows to authenticated;
