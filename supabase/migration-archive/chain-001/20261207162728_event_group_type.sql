-- Add an optional classification to the existing group. Existing groups
-- remain unclassified, and group membership and RLS are unchanged.

begin;

alter table public.show_series
  add column type text
  constraint show_series_type_check check (type in ('tour', 'festival', 'other'));

comment on column public.show_series.type is
  'Member-selected group classification. NULL represents an unclassified group.';

grant insert (type), update (type) on public.show_series to authenticated;

commit;
