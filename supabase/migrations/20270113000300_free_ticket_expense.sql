-- MIG-144: a ticket may cost nothing (FT-0062, FT-0093).
--
-- Why: the price of a ticket is now asked when a member says that it is secured, and a guest-list or free ticket has a price: zero. Until now
-- every expense had to be more than zero, so such a ticket could not be recorded and the question came back after the show.
--
-- An expense of 0 is allowed for the category 'ticket' and for no other, on a show and on a whole festival. The two save functions are those
-- of revision r2 with that one condition changed. Who may read or write an expense does not change: owner only, by the same policies and grants
-- (create or replace keeps the privileges of both functions).
--
-- Compatibility: additive. The previous application (2.3.1) works with it: it never sends 0, and it shows an expense of 0 with every total. Its
-- expense editor asks for an amount above zero before it saves a list that holds a free ticket. No row is changed.
-- Rollback: delete or raise the expenses of 0 first, then restore both checks and both functions from 20270103000000 and 20270103000100.
begin;

alter table public.show_costs drop constraint show_costs_amount_minor_check;
alter table public.show_costs add constraint show_costs_amount_minor_check
  check (amount_minor > 0 or (amount_minor = 0 and category = 'ticket'));

alter table public.festival_costs drop constraint festival_costs_amount_minor_check;
alter table public.festival_costs add constraint festival_costs_amount_minor_check
  check (amount_minor between 1 and 1000000000 or (amount_minor = 0 and category = 'ticket'));

create or replace function public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb)
 RETURNS SETOF public.show_costs
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_inserts jsonb := coalesce(p_changes -> 'inserts', '[]'::jsonb);
  v_updates jsonb := coalesce(p_changes -> 'updates', '[]'::jsonb);
  v_deletes jsonb := coalesce(p_changes -> 'deletes', '[]'::jsonb);
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can record expenses.';
  end if;
  if p_show_id is null or p_expected is null or jsonb_typeof(p_expected) <> 'array' or p_changes is null
     or jsonb_typeof(p_changes) <> 'object' or jsonb_typeof(v_inserts) <> 'array' or jsonb_typeof(v_updates) <> 'array'
     or jsonb_typeof(v_deletes) <> 'array' then
    raise exception using errcode = '22023', message = 'The expense changes are incomplete.';
  end if;
  if jsonb_array_length(v_inserts) + jsonb_array_length(v_updates) + jsonb_array_length(v_deletes) > 200
     or jsonb_array_length(p_expected) > 500 then
    raise exception using errcode = '22023', message = 'Too many expense changes at once.';
  end if;
  -- CASE fixes the order of the checks, so an amount is read as a number only once it is one.
  if exists (select 1 from jsonb_array_elements(v_inserts || v_updates) x
              where case
                when jsonb_typeof(x.value) <> 'object' then true
                when jsonb_typeof(x.value -> 'amount_minor') is distinct from 'number' then true
                when coalesce(jsonb_typeof(x.value -> 'note'), 'null') not in ('null', 'string') then true
                when not exists (select 1 from unnest(enum_range(null::public.cost_category)) c
                                  where c::text = x.value ->> 'category') then true
                else (x.value ->> 'amount_minor')::numeric <> trunc((x.value ->> 'amount_minor')::numeric)
                  or (x.value ->> 'amount_minor')::numeric not between (case when x.value ->> 'category' = 'ticket' then 0 else 1 end) and 1000000000
              end) then
    raise exception using errcode = '22023', message = 'Each expense needs a category and a positive whole amount in cents; only a ticket may be free.';
  end if;
  if exists (select 1 from jsonb_array_elements(v_deletes) x where jsonb_typeof(x.value) <> 'string')
     or exists (select 1 from jsonb_array_elements(v_updates) x where jsonb_typeof(x.value -> 'id') is distinct from 'string') then
    raise exception using errcode = '22023', message = 'An expense change names no expense.';
  end if;
  if not exists (select 1 from public.shows s where s.id = p_show_id) then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  -- One save at a time for this member and show, then compare with what the editor loaded.
  perform pg_advisory_xact_lock(hashtextextended('show_costs:' || v_user::text || ':' || p_show_id::text, 0));
  if exists (
       (select c.id, c.updated_at from public.show_costs c where c.show_id = p_show_id and c.user_id = v_user)
       except
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)))
     or exists (
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz))
       except
       (select c.id, c.updated_at from public.show_costs c where c.show_id = p_show_id and c.user_id = v_user)) then
    raise exception using errcode = 'PT409', message = 'expenses_changed';
  end if;

  -- Every edited or removed expense is one of the rows just compared, and none is named twice.
  if exists (
       select 1 from (select x.value #>> '{}' as id from jsonb_array_elements(v_deletes) x
                      union all select x.value ->> 'id' from jsonb_array_elements(v_updates) x) named
        group by named.id
       having count(*) > 1
           or not exists (select 1 from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)
                           where e.id::text = named.id)) then
    raise exception using errcode = '22023', message = 'An expense change names an expense that is not in this list.';
  end if;

  delete from public.show_costs c
   where c.show_id = p_show_id and c.user_id = v_user
     and c.id::text in (select x.value #>> '{}' from jsonb_array_elements(v_deletes) x);

  update public.show_costs c
     set category = u.category, amount_minor = u.amount_minor, note = u.note
    from (select (x.value ->> 'id')::uuid as id, (x.value ->> 'category')::public.cost_category as category,
                 (x.value ->> 'amount_minor')::integer as amount_minor,
                 nullif(left(btrim(x.value ->> 'note'), 200), '') as note
            from jsonb_array_elements(v_updates) x) u
   where c.id = u.id and c.show_id = p_show_id and c.user_id = v_user
     and (c.category, c.amount_minor, c.note) is distinct from (u.category, u.amount_minor, u.note);

  insert into public.show_costs (show_id, user_id, category, amount_minor, currency, note)
  select p_show_id, v_user, (x.value ->> 'category')::public.cost_category, (x.value ->> 'amount_minor')::integer, 'USD',
         nullif(left(btrim(x.value ->> 'note'), 200), '')
    from jsonb_array_elements(v_inserts) with ordinality as x(value, ord)
   order by x.ord;

  return query
    select c.* from public.show_costs c
     where c.show_id = p_show_id and c.user_id = v_user
     order by c.created_at, c.id;
end;
$function$;

create or replace function public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb)
 RETURNS SETOF public.festival_costs
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_type text;
  v_inserts jsonb := coalesce(p_changes -> 'inserts', '[]'::jsonb);
  v_updates jsonb := coalesce(p_changes -> 'updates', '[]'::jsonb);
  v_deletes jsonb := coalesce(p_changes -> 'deletes', '[]'::jsonb);
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can record expenses.';
  end if;
  if p_series_id is null or p_expected is null or jsonb_typeof(p_expected) <> 'array' or p_changes is null
     or jsonb_typeof(p_changes) <> 'object' or jsonb_typeof(v_inserts) <> 'array' or jsonb_typeof(v_updates) <> 'array'
     or jsonb_typeof(v_deletes) <> 'array' then
    raise exception using errcode = '22023', message = 'The expense changes are incomplete.';
  end if;
  if jsonb_array_length(v_inserts) + jsonb_array_length(v_updates) + jsonb_array_length(v_deletes) > 200
     or jsonb_array_length(p_expected) > 500 then
    raise exception using errcode = '22023', message = 'Too many expense changes at once.';
  end if;
  -- CASE fixes the order of the checks, so an amount is read as a number only once it is one.
  if exists (select 1 from jsonb_array_elements(v_inserts || v_updates) x
              where case
                when jsonb_typeof(x.value) <> 'object' then true
                when jsonb_typeof(x.value -> 'amount_minor') is distinct from 'number' then true
                when coalesce(jsonb_typeof(x.value -> 'note'), 'null') not in ('null', 'string') then true
                when not exists (select 1 from unnest(enum_range(null::public.cost_category)) c
                                  where c::text = x.value ->> 'category') then true
                else (x.value ->> 'amount_minor')::numeric <> trunc((x.value ->> 'amount_minor')::numeric)
                  or (x.value ->> 'amount_minor')::numeric not between (case when x.value ->> 'category' = 'ticket' then 0 else 1 end) and 1000000000
              end) then
    raise exception using errcode = '22023', message = 'Each expense needs a category and a positive whole amount in cents; only a ticket may be free.';
  end if;
  if exists (select 1 from jsonb_array_elements(v_deletes) x where jsonb_typeof(x.value) <> 'string')
     or exists (select 1 from jsonb_array_elements(v_updates) x where jsonb_typeof(x.value -> 'id') is distinct from 'string') then
    raise exception using errcode = '22023', message = 'An expense change names no expense.';
  end if;
  select g.type into v_type from public.show_series g where g.id = p_series_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Group not found.';
  end if;
  -- Existing rows can always be edited or removed (a group's type may change later); new ones need a festival.
  if jsonb_array_length(v_inserts) > 0 and v_type is distinct from 'festival' then
    raise exception using errcode = '22023', message = 'Festival-wide expenses belong to a festival.', hint = 'not_festival';
  end if;

  -- One save at a time for this member and festival, then compare with what the editor loaded.
  perform pg_advisory_xact_lock(hashtextextended('festival_costs:' || v_user::text || ':' || p_series_id::text, 0));
  if exists (
       (select c.id, c.updated_at from public.festival_costs c where c.series_id = p_series_id and c.user_id = v_user)
       except
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)))
     or exists (
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz))
       except
       (select c.id, c.updated_at from public.festival_costs c where c.series_id = p_series_id and c.user_id = v_user)) then
    raise exception using errcode = 'PT409', message = 'expenses_changed';
  end if;

  -- Every edited or removed expense is one of the rows just compared, and none is named twice.
  if exists (
       select 1 from (select x.value #>> '{}' as id from jsonb_array_elements(v_deletes) x
                      union all select x.value ->> 'id' from jsonb_array_elements(v_updates) x) named
        group by named.id
       having count(*) > 1
           or not exists (select 1 from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)
                           where e.id::text = named.id)) then
    raise exception using errcode = '22023', message = 'An expense change names an expense that is not in this list.';
  end if;

  delete from public.festival_costs c
   where c.series_id = p_series_id and c.user_id = v_user
     and c.id::text in (select x.value #>> '{}' from jsonb_array_elements(v_deletes) x);

  update public.festival_costs c
     set category = u.category, amount_minor = u.amount_minor, note = u.note
    from (select (x.value ->> 'id')::uuid as id, (x.value ->> 'category')::public.cost_category as category,
                 (x.value ->> 'amount_minor')::integer as amount_minor,
                 nullif(left(btrim(x.value ->> 'note'), 200), '') as note
            from jsonb_array_elements(v_updates) x) u
   where c.id = u.id and c.series_id = p_series_id and c.user_id = v_user
     and (c.category, c.amount_minor, c.note) is distinct from (u.category, u.amount_minor, u.note);

  insert into public.festival_costs (series_id, user_id, category, amount_minor, currency, note)
  select p_series_id, v_user, (x.value ->> 'category')::public.cost_category, (x.value ->> 'amount_minor')::integer, 'USD',
         nullif(left(btrim(x.value ->> 'note'), 200), '')
    from jsonb_array_elements(v_inserts) with ordinality as x(value, ord)
   order by x.ord;

  return query
    select c.* from public.festival_costs c
     where c.series_id = p_series_id and c.user_id = v_user
     order by c.created_at, c.id;
end;
$function$;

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
