-- MAINT-19A (MIG-047, DEC-296): save a member's expenses for one show in one transaction.
--
--   public.save_show_costs(show, expected, changes)   SECURITY INVOKER: the member's own session, the existing
--                                                      show_costs grants and owner-only policies apply unchanged.
--                                                      Additions, edits and removals are applied together or not at
--                                                      all. The editor sends the rows it loaded (id, updated_at); if
--                                                      the member's expenses for the show differ, nothing is written
--                                                      (PT409 expenses_changed, HTTP 409). Unchanged rows keep their
--                                                      id and updated_at. Returns the member's rows for the show.
--   private.stamp_show_cost_created()                  An expense whose created_at was left to its default gets its
--                                                      own clock time, so expenses saved together keep the order in
--                                                      which they were entered. An explicit created_at is kept.
--
-- No table, column, grant or policy changes. No data is written by this migration.
-- Apply before deploying the MAINT-19 application (it calls save_show_costs). The application deployed before it keeps
-- working: the single-expense routes are unchanged.
-- Recovery (forward): drop function public.save_show_costs(uuid, jsonb, jsonb); drop trigger stamp_show_cost_created on
-- public.show_costs; drop function private.stamp_show_cost_created().

begin;

-- A row-level BEFORE trigger sees the rows already inserted by the same statement, so each expense of a batch is
-- stamped after the one before it even when the clock has not moved. Runs as the caller: the owner policy limits the
-- read to the caller's own rows, which are the ones that matter for their order.
create function private.stamp_show_cost_created() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.created_at = now() then
    new.created_at := greatest(clock_timestamp(), (
      select max(c.created_at) + interval '1 microsecond' from public.show_costs c
       where c.show_id = new.show_id and c.user_id is not distinct from new.user_id
         and c.legacy_user_name is not distinct from new.legacy_user_name));
  end if;
  return new;
end;
$$;
revoke all on function private.stamp_show_cost_created() from public, anon, authenticated, service_role;
create trigger stamp_show_cost_created before insert on public.show_costs
  for each row execute function private.stamp_show_cost_created();

create function public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb)
returns setof public.show_costs
language plpgsql security invoker set search_path = ''
as $$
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
                  or (x.value ->> 'amount_minor')::numeric not between 1 and 1000000000
              end) then
    raise exception using errcode = '22023', message = 'Each expense needs a category and a positive whole amount in cents.';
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
$$;
comment on function public.save_show_costs(uuid, jsonb, jsonb) is
  'MAINT-19A (MIG-047): saves the caller''s additions, edits and removals of their own expenses for one show atomically, refusing a stale list (PT409 expenses_changed).';
revoke all on function public.save_show_costs(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_show_costs(uuid, jsonb, jsonb) to authenticated;

commit;
