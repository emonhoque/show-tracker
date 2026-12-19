-- Show Tracker V2 · show reminders: the database default and the stored default timing agree with the application (MIG-084)
--
-- STATUS: QUEUED. NOT PUSHED, NOT APPLIED. This file exists only on the local branch fix/reminder-timing-default. It has not been
-- pushed to any remote and has not been applied to hosted development or V2 Production. The owner pushes it later, together with a
-- later migration, after the backup the release gates require (a pin in tests/infrastructure/incremental-migrations.test.mjs is added
-- in the commit that is applied to hosted development, never before).
--
-- What was observed (production, 2026-12-18): a member whose reminder timing was never chosen on purpose was reminded at 6:00 PM the
-- evening before a show instead of 9:00 AM on the day. Two causes, both removed here for members who have not chosen:
--   1. notification_settings.reminder_lead defaulted to 'evening_before' in the database, while the application default became
--      'morning_of' in 2.1.1 (lib/notifications/preferences.ts, DEFAULT_SETTINGS). A member with no row takes the application default,
--      but every save of any notification setting writes the whole row, so a member who only changed quiet hours stored 'evening_before'
--      without ever choosing it, and that stored value beats the new default for good.
--   2. A reminder is created up to 36 hours ahead with the timing in force at that moment and is never re-timed (its dedup key is the show
--      and its start). Reminders already created are NOT touched by this file: they arrive when they were scheduled.
--
-- What changes:
--   * The column default becomes 'morning_of', so a row created without a timing agrees with the application.
--   * One-time repair: a row that still says 'evening_before' and was last saved before the 9:00 AM default existed is set to
--     'morning_of'. The cut-off is 2026-12-18 13:34:54 -05:00, the moment the application default was committed (21c25a6); nothing could
--     have shown or saved a 9:00 AM default before then, so before it 'evening_before' was only ever the pre-selected value.
--     A row saved after the cut-off is left alone, because from the deployed change on the page pre-selects 'morning_of' and an
--     'evening_before' written afterwards is a choice.
--
-- Known limit: a member who deliberately chose 'evening_before' BEFORE the cut-off is moved too (nothing in the table separates a chosen
-- value from a pre-selected one) and picks it again in Settings > Notifications. If the production deploy of 21c25a6 is known to be later
-- than the cut-off, move the cut-off to that time BEFORE this file is applied (it is one literal below, and the file is unpinned until then).
--
-- Not touched: notifications already created (a reminder keeps its time), the quiet hours, the time zone, the lock-screen choice, any
-- row set to 'morning_of' or 'off', and every grant and policy. Re-running changes nothing further: a repaired row has a newer updated_at.
-- Roll forward only.

begin;

alter table public.notification_settings alter column reminder_lead set default 'morning_of';

comment on column public.notification_settings.reminder_lead is
  'When a show reminder arrives: off, evening_before (6:00 PM the day before) or morning_of (9:00 AM on the day, or two hours before an earlier start). MIG-084: defaults to morning_of, as the application does.';

update public.notification_settings
   set reminder_lead = 'morning_of'
 where reminder_lead = 'evening_before'
   and updated_at < timestamptz '2026-12-18 13:34:54-05';

commit;
