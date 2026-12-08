-- MAINT-15 part C (MIG-042): achieved dates of held awards can be corrected from current records.
--
--   public.correct_badge_dates(uuid, text, jsonb)  updates only metadata.achievedOn, metadata.evidence and
--                                                  metadata.rule of awards the member already holds, or withdraws
--                                                  a stored achieved date that current records no longer support.
--
-- The rules reconstruct the earliest date on which the member met an achievement's current criteria. When current
-- records support a different known date for a held edition (an older show entered later, a corrected date, a late
-- legacy claim), the evaluator sends the new date here. Never written: user_id, badge_key, scope_year, unlocked_at (the
-- recorded date, kept for audit) or any row of another member. No row is created or deleted. A null or malformed date
-- is refused unless the entry is an explicit withdrawal ("withdraw": true with "achievedOn": null), which the evaluator
-- sends only after a complete evaluation shows that the records with known dates no longer give the stored date (the
-- edition no longer qualifies, or its dated evidence was removed or re-dated). A withdrawal applies only to a version 1
-- award that has a date; it sets achievedOn to null and keeps origin, so the award shows its recorded date and is never
-- announced again. A date merely awaiting evidence (an undated item added since) is never sent. Awards stay permanent.
--
-- Notifications: an award that had no version 1 metadata (recorded before MAINT-12, imported or claimed) gains it with
-- origin 'backfill', which public.claim_badge_notifications already excludes, so dating history never announces it.
-- An award with version 1 metadata keeps its origin; unlocked_at does not change, so it is never delivered again.
--
-- Concurrency: the same badge input epoch as public.award_badges, checked under the writer lock. The update bumps the
-- epoch (statement trigger on user_badges), so the function returns the epoch after its own write for the award call
-- that follows in the same evaluation; null means an input changed and nothing was written.
--
-- SECURITY DEFINER: user_badges is not writable by any API role since MIG-035. Executable by service_role only, which
-- the server reaches only after verifying the member's session or an operator; the member must have a profile.
-- Recover by dropping the function; awards keep whatever dates were written, which are valid metadata.

begin;

create function public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_epoch text;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Badges belong to members only.';
  end if;
  if p_corrections is null or jsonb_typeof(p_corrections) <> 'array' then
    raise exception using errcode = '22023', message = 'The corrections must be a list.';
  end if;
  if jsonb_array_length(p_corrections) > 1000 then
    raise exception using errcode = '22023', message = 'At most 1000 corrections can be written at once.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_corrections) c
     where jsonb_typeof(c.value) <> 'object'
        or jsonb_typeof(c.value -> 'badge_key') is distinct from 'string'
        or coalesce(jsonb_typeof(c.value -> 'scope_year'), 'null') not in ('null', 'number')
        or coalesce(jsonb_typeof(c.value -> 'withdraw'), 'absent') not in ('absent', 'boolean')
        or case when (c.value -> 'withdraw') = 'true'::jsonb
                then jsonb_typeof(c.value -> 'achievedOn') is distinct from 'null'
                else coalesce(c.value ->> 'achievedOn', '') !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
           end
        or jsonb_typeof(c.value -> 'evidence') is distinct from 'object'
        or jsonb_typeof(c.value -> 'rule') is distinct from 'string'
        or char_length(c.value ->> 'rule') > 200
        or pg_column_size(c.value -> 'evidence') > 4096
  ) then
    raise exception using errcode = '22023', message = 'Each correction needs a key, a scope year, a known date (or an explicit withdrawal), evidence and a rule.';
  end if;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  if v_epoch is distinct from p_badge_epoch then
    return null;
  end if;
  if jsonb_array_length(p_corrections) = 0 then
    return v_epoch;
  end if;

  update public.user_badges b
     set metadata = case
           when (c.value -> 'withdraw') = 'true'::jsonb then b.metadata
           when b.metadata ->> 'v' = '1' then b.metadata
           else coalesce(b.metadata, '{}'::jsonb) || jsonb_build_object('v', 1, 'origin', 'backfill')
         end
         || jsonb_build_object('achievedOn', c.value -> 'achievedOn', 'evidence', c.value -> 'evidence',
                               'rule', c.value ->> 'rule')
    from jsonb_array_elements(p_corrections) c
   where b.user_id = p_user
     and b.badge_key = c.value ->> 'badge_key'
     and b.scope_year is not distinct from (c.value ->> 'scope_year')::integer
     and case
           when (c.value -> 'withdraw') = 'true'::jsonb
             then b.metadata ->> 'v' = '1' and b.metadata ->> 'achievedOn' is not null
           else b.metadata ->> 'v' is distinct from '1'
             or b.metadata ->> 'achievedOn' is distinct from c.value ->> 'achievedOn'
             or b.metadata -> 'evidence' is distinct from c.value -> 'evidence'
         end;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton;
  return v_epoch;
end;
$$;

revoke all on function public.correct_badge_dates(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.correct_badge_dates(uuid, text, jsonb) to service_role;

commit;
