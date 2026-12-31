-- PROVISIONAL, without a MIG number: the file name and the number are given when the branch is integrated.
--
-- "Remove member" waits for the review of a planned deletion: public.admin_remove_member refuses while the deletion of that account is on hold
-- (private.deletion_held, MIG-178), as it already does while an appeal is open. A full administrator reviews the deletion, or stops it, first.
--
-- The function is the one of MIG-174 with only this check added, after its locks, so that a suspension of the same moment counts.
-- Everybody else is removed as before. Its grants and every row stay as they are.
-- Order: this file, then the application, which only adds the words for the refusal. Either works with the other's earlier version.
-- Way back: create the function again from MIG-174.
begin;
set local lock_timeout = '5s';

create or replace function public.admin_remove_member(p_user uuid, p_confirm text, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_avatar text;
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can remove a member.';
  end if;
  -- One removal at a time, so two administrators can never remove each other and leave none. Authorization is checked again
  -- after the wait, because the previous removal may have been this actor.
  perform pg_advisory_xact_lock(hashtextextended('show_tracker.member_removal', 0));
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can remove a member.';
  end if;

  if private.function_is_on('deletion') then
    raise exception using errcode = '55000', message = 'An account is deleted after 14 days now. Reload the page.', hint = 'planned_only';
  end if;
  if p_user is null then
    raise exception using errcode = 'P0002', message = 'Member not found.', hint = 'not_found';
  end if;
  if p_user = v_actor then
    raise exception using errcode = '23503', message = 'You cannot remove your own account.', hint = 'self';
  end if;
  -- Locks in the documented order (section 4); everything below, the plan included, is read after them.
  perform private.lock_member_for_removal(p_user);

  if private.appeal_is_open(p_user) then
    raise exception using errcode = '23503', message = 'This member has appealed. Answer the appeal first.', hint = 'appeal_open';
  end if;
  if private.deletion_held(p_user) is not null then
    raise exception using errcode = '23503', message = 'The deletion of this account waits for a review. Review it first.', hint = 'deletion_held';
  end if;
  select p.avatar_url into v_avatar from public.profiles p where p.id = p_user;
  v_result := private.remove_member_data(p_user, v_actor, p_confirm, p_digest);

  perform set_config('show_tracker.member_removal', p_user::text, true);
  perform private.note_joined_deletions(p_user, false);
  delete from auth.users where id = p_user;
  if not found then
    raise exception using errcode = 'PT409', hint = 'stale', message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
  perform set_config('show_tracker.member_removal', '', true);
  -- A backup from before knows this person: the record says to delete them again.
  perform private.note_deletion(p_user, 'done', false, null);

  return (v_result - 'status' - 'confirm_with' - 'has_username') || jsonb_build_object('status', 'removed', 'profile_photo_url', v_avatar);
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

