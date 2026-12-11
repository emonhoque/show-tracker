-- MAINT-09.3a (MIG-033): the existing server-only badge evaluator now reads normalized lineups.
-- BYPASSRLS does not confer table privileges. No member/anonymous grant, write privilege or policy changes.
-- Safe to replay when the owner has already granted SELECT manually; history registration is separate.
begin;
grant select on table public.show_lineup to service_role;
commit;
