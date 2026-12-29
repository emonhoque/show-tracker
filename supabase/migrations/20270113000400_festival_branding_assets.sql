-- MIG-145 (FT-0174): a festival's logo, banner and stage colours.
--
-- festival_branding (MIG-091) held one accent colour. It now also holds, each optional:
--   logo_url      a small mark shown beside the festival's name in Festival Mode and on its group page
--   banner_url    a wide picture across the top of Festival Mode; without one the page keeps the group artwork it shows today
--   stage_colors  {"Stage name": "#rrggbb"}: one colour per stage, used on every timetable surface. The page fits each colour to the
--                 member's own theme exactly as it fits the accent (lib/companion/accent.ts), so no colour can make text unreadable,
--                 and every surface keeps the stage's name, so colour is never the only way to tell stages apart.
-- Pictures are stored like every other picture: uploaded through /api/upload-poster to the trusted store, and accepted only from it
-- (the same rule as show_series_artwork_trusted). No other image provider is used.
--
-- Who may change it: administrators only, through the existing policies (unchanged); members read it. Stage names are the free text of
-- the schedule items; a colour for a stage no day uses any more is simply not drawn. Schedules, set times, attendance, reminders and
-- notifications are not touched.
--
-- Compatibility: additive. The previous application selects only accent and writes only accent; its "no accent" delete removes the
-- row, and with it any logo, banner or stage colours (the new application never does that: it deletes the row only when nothing is
-- left). Rollback: drop the three constraints and columns, and revoke the added column grants.
begin;

alter table public.festival_branding add column logo_url text;
alter table public.festival_branding add column banner_url text;
alter table public.festival_branding add column stage_colors jsonb default '{}'::jsonb not null;

alter table public.festival_branding add constraint festival_branding_logo_trusted
  check (logo_url is null or (char_length(logo_url) <= 2048 and logo_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'));
alter table public.festival_branding add constraint festival_branding_banner_trusted
  check (banner_url is null or (char_length(banner_url) <= 2048 and banner_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'));
-- An object of #rrggbb strings, at most about forty stages.
alter table public.festival_branding add constraint festival_branding_stage_colors_shape
  check (jsonb_typeof(stage_colors) = 'object'
     and length(stage_colors::text) <= 4000
     and not jsonb_path_exists(stage_colors, '$.* ? (@.type() != "string" || !(@ like_regex "^#[0-9a-fA-F]{6}$"))'));

comment on table public.festival_branding is
  'Optional look of one festival group (FT-0174, MIG-091, MIG-145): an accent colour, a logo, a banner and one colour per stage. Colours are fitted to each member''s own theme so text stays readable; pictures come only from the trusted store. No row: the member''s own theme and the group''s artwork.';
comment on column public.festival_branding.logo_url is 'Optional logo, from the trusted store (MIG-145).';
comment on column public.festival_branding.banner_url is 'Optional wide banner for Festival Mode, from the trusted store; none: the group artwork (MIG-145).';
comment on column public.festival_branding.stage_colors is 'Stage name to #rrggbb, fitted to the member''s theme where drawn; stage names stay visible beside every colour (MIG-145).';

grant insert (logo_url, banner_url, stage_colors), update (logo_url, banner_url, stage_colors)
  on table public.festival_branding to authenticated;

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
