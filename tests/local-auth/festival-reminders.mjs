// DR-449 and DR-448 against the throwaway local stack: the stage-change reminder follows the timetable. Called by localreg.mjs with its
// helpers; not run on its own. Real: Postgres, PostgREST, notification_festival_candidates, the member's own schedule save through the Data API,
// the application's store and job. Replaced: the push service, by a recorder, so nothing is sent anywhere. Synthetic members only. The rules
// themselves, with clocks, time zones and delays, are in tests/notifications/festival-reminder-changes.test.mjs.
import { createClient } from '@supabase/supabase-js'

export async function festivalReminders({ rec, psql, rows, API, SEC, rest, member, other }) {
  // The hook that makes 'server-only' importable is registered by notification-job.mjs, which runs before.
  const { createSupabaseNotificationStore } = await import('../../lib/notifications/supabase-store.server.ts')
  const { runNotificationJob } = await import('../../lib/notifications/job.ts')
  const store = createSupabaseNotificationStore(createClient(API, SEC, { auth: { persistSession: false, autoRefreshToken: false } }))
  const sent = []
  const run = () => runNotificationJob(store, { async send(target, message) { sent.push(message); return { status: 'sent' } } }, new Date())
  const inMinutes = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString()

  const show = psql(`insert into public.shows (title, date_time, venue, city, time_local) values ('Reminder Fixture Fest', now() - interval '1 hour', 'Park', 'City', '14:00') returning id`).split('\n')[0]
  const items = () => rows(`select id, label, stage, starts_at from public.show_schedule_items where show_id = '${show}' order by starts_at`)
  /** The member saves the timetable, as the editor does: known entries keep their id, and with it the plans. */
  const save = (list) => rest('/rpc/save_show_schedule', { method: 'POST', token: member.token, body: { p_show_id: show, p_known_ids: items().map((item) => item.id), p_items: list } })
  const mine = () => rows(`select visible_at, cancelled_at is not null cancelled, planned_at is not null planned, title from public.notifications where user_id = '${member.id}' and kind = 'festival.stage_change' and url = '/shows/${show}/day' order by created_at, id`)
  const state = (list) => list.map((n) => (n.cancelled ? 'withdrawn' : n.planned ? 'delivered' : 'standing')).join(',')
  const minutesAhead = (n) => Math.round((new Date(n.visible_at).getTime() - Date.now()) / 60_000)

  const lead = (minutes) => psql(`insert into public.notification_settings (user_id, festival_lead_minutes) values ('${member.id}', ${minutes}) on conflict (user_id) do update set festival_lead_minutes = excluded.festival_lead_minutes`)

  const first = { kind: 'set', label: 'Act One', stage: 'Garden', starts_at: inMinutes(-30) }
  const second = { kind: 'set', label: 'Act Two', stage: 'Main', starts_at: inMinutes(70) }
  const saved = await save([first, second])
  const [one, two] = items()
  psql(`insert into public.companion_set_picks (user_id, item_id) select u, i from unnest(array['${member.id}', '${other.id}']::uuid[]) u, unnest(array['${one.id}', '${two.id}']::uuid[]) i`)
  lead(15)
  const created = await run()
  const atFirst = mine()

  // Later, then removed from the plan and planned again, then a longer lead, then earlier than the reminder was due.
  const later = await save([{ ...first, id: one.id }, { ...second, id: two.id, starts_at: inMinutes(80) }])
  const moved = await run()
  const afterMove = mine()
  psql(`delete from public.companion_set_picks where user_id = '${member.id}' and item_id = '${two.id}'`)
  await run()
  const unplanned = state(mine())
  psql(`insert into public.companion_set_picks (user_id, item_id) values ('${member.id}', '${two.id}')`)
  lead(30)
  const again = await run()
  const longer = mine()
  await save([{ ...first, id: one.id }, { ...second, id: two.id, starts_at: inMinutes(9) }])
  await run()
  await run()
  const earlier = mine()
  // Removed from the timetable: the other member's standing reminder goes too, and nothing of this show is left to deliver.
  await save([{ ...first, id: one.id }])
  await run()
  const left = psql(`select count(*) from public.notifications where kind = 'festival.stage_change' and url = '/shows/${show}/day' and planned_at is null and cancelled_at is null`)
  rec('LR-173', 'the festival stage-change reminder follows the timetable on the real database: a set the member moves later takes the old reminder back and gets one at its new time, a set no longer planned leaves none, planned again with a longer lead it stands again at the new lead, moved close it is delivered once with the real number of minutes, and a removed set leaves nothing standing',
    saved.status < 300 && later.status < 300 && created.status === 'succeeded' && state(atFirst) === 'standing' && Math.abs(minutesAhead(atFirst[0]) - 55) <= 1 &&
    moved.counts.festival_withdrawn === 2 && state(afterMove) === 'withdrawn,standing' && Math.abs(minutesAhead(afterMove[1]) - 65) <= 1 &&
    unplanned === 'withdrawn,withdrawn' && again.counts.festival_updated === 1 && state(longer) === 'withdrawn,standing' && Math.abs(minutesAhead(longer[1]) - 50) <= 1 &&
    state(earlier) === 'withdrawn,withdrawn,delivered' && sent.filter((m) => m.url === `/shows/${show}/day` && /Act Two/.test(m.title) && /in the next [89] minutes/.test(m.body)).length >= 1 && left === '0',
    `saved ${saved.status}/${later.status}, first ${state(atFirst)} ${JSON.stringify(created.counts)}, moved ${state(afterMove)} ${moved.counts.festival_withdrawn}, unplanned ${unplanned}, longer ${state(longer)}, earlier ${state(earlier)}, pushes ${JSON.stringify(sent.map((m) => m.body))}, left ${left}`)

  // The database API answers 1,000 rows at a time: 1,198 planned walks in one window must all be read, and none twice.
  const big = psql(`insert into public.shows (title, date_time, venue, city, time_local) select 'Reminder Fixture Big ' || n, now(), 'Park', 'City', '14:00' from generate_series(1, 2) n returning id`).split('\n').filter((line) => /^[0-9a-f-]{36}$/.test(line))
  psql(`delete from public.companion_set_picks where user_id in ('${member.id}', '${other.id}')`)
  psql(`insert into public.show_schedule_items (show_id, kind, label, stage, starts_at)
    select ('{${big.join(',')}}'::uuid[])[1 + n / 300], 'set', 'Act ' || n, case when n % 2 = 0 then 'Garden' else 'Main' end, now() + interval '5 minutes' + n * interval '8 seconds' from generate_series(0, 599) n`)
  psql(`insert into public.companion_set_picks (user_id, item_id) select u, i.id from public.show_schedule_items i, unnest(array['${member.id}', '${other.id}']::uuid[]) u where i.show_id = any ('{${big.join(',')}}')`)
  const candidates = await store.festivalCandidates(new Date(), new Date(Date.now() + 90 * 60_000))
  const distinct = new Set(candidates.map((c) => c.user_id + c.item_id)).size
  psql(`delete from public.shows where id = any ('{${[show, ...big].join(',')}}')`)
  rec('LR-174', 'more planned walks than the database API answers at once are all read, each once', candidates.length === 1198 && distinct === 1198, `read ${candidates.length}, distinct ${distinct}`)
}
