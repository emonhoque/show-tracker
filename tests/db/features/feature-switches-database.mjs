// V2.3.6 (FT-0407, DEC-1079, DEC-1080): a switch really stops its feature, for everybody at once, and gives it back as it was. Real roles and functions on
// PostgreSQL; all data is synthetic. The rules of who has a feature: feature-availability-database.mjs. The addresses: administration/feature-switches.test.mjs.
import { EVERYDAY_FEATURES } from '../../../lib/feature-access.ts'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { ACCESS, seedAccessRoles } from '../../helpers/database/access-roles.mjs'

const id = (n) => `efb10000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ARTIST, OTHER_ARTIST, PAST, SOON, LATER, SERIES, SET_A, SET_B, SHOW_NEW, PAST_TOO] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id)
const DIGEST = 'e'.repeat(64)

export async function featureSwitchChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`feature switches: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  await seedAccessRoles(db)
  const { admin, second, member: ada, other: ben, manager: cal } = ACCESS
  const revision = async () => (await one('select private.features_revision() r')).r
  const apply = (who, changes, seen) => member(who, async () => (await one('select public.apply_feature_changes($1, $2::jsonb) r', [seen, JSON.stringify(changes)])).r)
  const change = async (...changes) => apply(admin, changes, await revision())
  const turn = (feature, on) => change({ feature, audience: on ? 'everyone' : 'nobody' })
  const mine = async (who, feature) => (await member(who, () => one('select public.my_features() r'))).r[feature]
  const code = async (fn) => { const e = await failure(fn); return e && [e.code, e.hint ?? null] }

  // What there is before anything is turned off.
  const rows = await q("select feature, audience, part_of, changed_at from private.feature_settings where feature <> 'corrections' and audit_id > '00000000-0000-4000-8000-000000000106' order by feature")
  check('the update takes nothing away: every feature members have today is for everyone', rows.every((r) => r.audience === 'everyone' && r.changed_at === null)
    && same(rows.map((r) => r.feature), EVERYDAY_FEATURES.toSorted()) && same(rows.filter((r) => r.part_of).map((r) => [r.feature, r.part_of]), [['festival_mode', 'concert_day'], ['help_me_choose', 'top_picks']]), rows)
  check('corrections are new and wait for the owner', await mine(ada, 'corrections') === 'off' && same(await code(() => member(ada, () => q("select public.send_correction('artist', gen_random_uuid(), 'name', null, 'It is spelled differently')"))), ['PT403', 'feature_off']))

  await db.query("insert into public.artists (id, artist_name, is_active) values ($1, 'Switch Band', false), ($2, 'Other Switch Band', false)", [ARTIST, OTHER_ARTIST])
  await db.query("insert into public.show_series (id, name, type, slug) values ($1, 'Switch Fest', 'festival', 'switch-fest')", [SERIES])
  const show = async (sid, title, when) => {
    await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, $2, ${when}, '20:00', 'Hall', 'City')`, [sid, title])
    await db.query("insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values ($1, 0, 'Switch Band', 'Headliner', $2)", [sid, ARTIST])
  }
  await show(PAST, 'Past', "now() - interval '20 days'"); await show(SOON, 'Soon', "now() + interval '3 hours'"); await show(LATER, 'Later', "now() + interval '30 days'")
  for (const who of [ada, ben]) for (const sid of [PAST, SOON]) await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [sid, who])
  await db.query(`insert into public.show_schedule_items (id, show_id, kind, label, stage, starts_at) values ($1, $3, 'set', 'First', 'North', now() + interval '1 hour'), ($2, $3, 'set', 'Second', 'South', now() + interval '2 hours')`, [SET_A, SET_B, SOON])
  const entry = (await one('select id e from public.show_lineup where show_id = $1', [PAST])).e

  // Everything a member writes themselves, by feature: a first record, a change of it, and what is read back.
  const WRITES = {
    spending: [
      ["insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 5000)", (u) => [PAST, u], "update public.show_costs set amount_minor = amount_minor + 1 where user_id = $1 returning 1", 'public.show_costs'],
      ["insert into public.festival_costs (series_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 7000)", (u) => [SERIES, u], "update public.festival_costs set amount_minor = amount_minor + 1 where user_id = $1 returning 1", 'public.festival_costs'],
    ],
    merch: [["insert into public.merch_items (artist_name, name, user_id) values ('Switch Band', 'Shirt', $1)", (u) => [u], "update public.merch_items set name = name || '!' where user_id = $1 returning 1", 'public.merch_items']],
    goals: [["insert into public.member_goals (kind, target, period_kind) values ('shows', 10, 'lifetime')", () => [], 'update public.member_goals set target = target + 1 where user_id = $1 returning 1', 'public.member_goals']],
    bucket_list: [['insert into public.artist_bucket_list (artist_id) values ($1)', () => [OTHER_ARTIST], 'update public.artist_bucket_list set alerts = not alerts where user_id = $1 returning 1', 'public.artist_bucket_list']],
    concert_day: [["insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'Earplugs')", (u) => [u, SOON], 'update public.companion_checklist_items set done = not done where user_id = $1 returning 1', 'public.companion_checklist_items']],
    festival_mode: [['insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', (u) => [u, SET_A], null, 'public.companion_set_picks']],
  }
  const refusedByPolicy = async (who, sql, params) => (await failure(() => member(who, () => q(sql, params))))?.code
  for (const [feature, tables] of Object.entries(WRITES)) for (const [insert, params, update, table] of tables) {
    const first = await failure(() => member(ada, () => q(insert, params(ada))))
    const kept = async () => JSON.stringify(await member(ada, () => q(`select * from ${table} where user_id = $1`, [ada])))
    const before = await kept()
    await turn(feature, false)
    const added = await refusedByPolicy(ben, insert, params(ben))
    const changed = update ? await failure(() => member(ada, () => q(update, [ada]))) : { code: '42501' }
    const after = await kept(), byAdmin = await failure(() => member(admin, () => q(insert, params(admin))))
    const gone = await member(ada, () => q(`delete from ${table} where user_id = $1 returning 1`, [ada]))
    await turn(feature, true)
    const again = await failure(() => member(ada, () => q(insert, params(ada))))
    check(`${feature}, ${table}: off, nothing is added or changed, everything is read and can be deleted, an administrator may try; on again, as before`,
      !first && added === '42501' && changed?.code === '42501' && before === after && before.length > 2 && !byAdmin && gone.length > 0 && !again, { first: first?.message, added, changed: changed?.message, byAdmin: byAdmin?.message, gone: gone.length, again: again?.message, same: before === after })
  }
  const photo = 'insert into public.merch_item_images (merch_item_id, image_url) select id, $1 from public.merch_items where user_id = $2'
  await turn('merch', false)
  check('merch: no picture is added to a kept item either', (await failure(() => member(ada, () => q(photo, ['https://example.test/x.jpg', ada]))))?.code === '42501')
  await turn('merch', true)

  // A part goes with what it belongs to.
  await turn('concert_day', false)
  check('Concert Day off takes Festival Mode along and leaves its own setting', await mine(ada, 'festival_mode') === 'off' && (await one("select audience a from private.feature_settings where feature = 'festival_mode'")).a === 'everyone'
    && await refusedByPolicy(ben, 'insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [ben, SET_A]) === '42501')
  await turn('concert_day', true)
  await member(ada, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2) on conflict do nothing', [ada, SET_B]))
  await turn('festival_mode', false)
  check('Festival Mode off leaves Concert Day', await mine(ada, 'concert_day') === 'on' && !(await failure(() => member(ben, () => q("insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'Water')", [ben, SOON])))))
  await turn('festival_mode', true)

  // The functions that write for a member, and the choices in their one row of preferences.
  const rpc = (who, sql, params) => code(() => member(who, () => q(sql, params)))
  const concerts = JSON.stringify({ concerts: [{ show: PAST }] })
  await member(ada, () => q('select public.save_set_of_the_night($1, $2)', [PAST, [entry]]))
  await member(ada, () => q("select public.set_my_hall_of_fame($1::jsonb, '{}'::jsonb)", [concerts]))
  const off = []
  for (const [feature, sql, params] of [
    ['top_picks', "select public.set_my_hall_of_fame($1::jsonb, '{}'::jsonb)", [JSON.stringify({ concerts: [{ show: PAST }], artists: [{ artist: ARTIST }] })]], ['set_of_the_night', 'select public.save_set_of_the_night($1, $2)', [PAST, [entry]]],
    ['bucket_list', 'select public.relist_bucket_artist($1)', [ARTIST]], ['bucket_list', "select public.restore_bucket_artist($1, now() - interval '1 day', false)", [ARTIST]],
    ['calendar_feed', 'select public.rotate_my_calendar_feed($1)', [DIGEST]],
  ]) {
    await turn(feature, false)
    off.push([feature, await rpc(ada, sql, params)])
    if (feature === 'set_of_the_night') off.push(['its reader', (await member(ben, () => q('select * from public.show_sets_of_the_night($1)', [PAST]))).filter((row) => JSON.stringify(row).includes(ada)).length === 0 ? ['PT403', 'feature_off'] : 'shown'])
    await turn(feature, true)
  }
  check('every function that writes for a member asks first, with one answer the application knows; what others chose is not read out', off.every(([, answer]) => same(answer, ['PT403', 'feature_off'])), off)
  // For selected members: whoever is not among them shows nothing to those who are, keeps it, and can take it away.
  const picks = (who, of) => member(who, async () => JSON.stringify((await one('select public.member_hall_of_fame($1) r', [of])).r ?? {})), nights = (who) => member(who, async () => (await q('select user_id u from public.show_sets_of_the_night($1)', [PAST])).map((r) => r.u))
  await db.query("insert into public.user_badges (user_id, badge_key, metadata) select $1, r.key, '{\"v\": \"1\"}' from private.badge_registry() r where r.status = 'active' order by r.key limit 1", [ada])
  const badges = (who, of) => member(who, async () => (await q('select badge_key from public.member_badges($1)', [of])).length)
  const seenBefore = [(await picks(ben, ada)).includes(PAST), await nights(ben), await badges(ben, ada)]
  await change({ feature: 'top_picks', audience: 'selected', add: [ben] }, { feature: 'set_of_the_night', audience: 'selected', add: [ben] }, { feature: 'badges', audience: 'selected', add: [ben] })
  const seenAfter = [(await picks(ben, ada)).includes(PAST), await nights(ben), await badges(ben, ada)], byAdministrator = [(await picks(admin, ada)).includes(PAST), await nights(admin), await badges(admin, ada)]
  check('selected members do not see what somebody without the feature chose or earned; an administrator does', same(seenBefore, [true, [ada], 1]) && same(seenAfter, [false, [], 0]) && same(byAdministrator, seenBefore), { seenBefore, seenAfter, byAdministrator })
  const whileOff = await member(ada, async () => (await one('select public.claim_badge_notifications() r')).r)
  await change({ feature: 'top_picks', audience: 'everyone', remove: [ben] }, { feature: 'set_of_the_night', audience: 'everyone', remove: [ben] }, { feature: 'badges', audience: 'everyone', remove: [ben] })
  const later = await member(ada, async () => (await one('select public.claim_badge_notifications() r')).r)
  check('a new badge is not announced and not counted as seen while badges are off; it is announced once they are there', whileOff.items.length === 0 && later.items.length === 1, { whileOff, later })
  // Off for everybody, with one badge that waits to be revealed, a new one, and a secret one.
  await db.query("insert into public.secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_switch', $1, 'Hidden Switch', 'Kept from everybody', 'lifetime')", ['S'.repeat(22)])
  const seenState = async () => JSON.stringify(await one('select badges_acknowledged_through a, badges_to_reveal r from public.member_preferences where user_id = $1', [ada])), acknowledged = await seenState()
  await turn('badges', false)
  await db.query(`insert into public.user_badges (user_id, badge_key, metadata, unlocked_at) values ($1, 'secret_switch', '{"v": "1"}', now() + interval '1 second')`, [ada])
  const none = [await badges(ben, ada), await badges(ada, ada), await badges(admin, ada)]
  const quietClaims = await member(ada, async () => [(await one('select public.claim_badge_notifications() r')).r, (await one('select public.claim_badge_notifications() r')).r])
  const ownRows = await member(ada, async () => (await q('select badge_key from public.user_badges')).length)
  check('badges off: nobody but an administrator reads what somebody earned, the record itself stays with its member', same(none, [0, 0, 2]) && ownRows === 2, { none, ownRows })
  check('badges off: no announcement and no name of a secret badge, however often it is asked, and what waits is not touched', quietClaims.every((r) => same(r, { items: [], through: null, to_reveal: [] })) && await seenState() === acknowledged && JSON.parse(acknowledged).r.length === 1, { quietClaims, acknowledged })
  await turn('badges', true)
  const told = await member(ada, async () => [(await one('select public.claim_badge_notifications() r')).r, (await one('select public.claim_badge_notifications() r')).r])
  check('badges on again: the one earned meanwhile is announced once, and both wait to be revealed', same(told.map((r) => r.items.map((i) => i.secret_name)), [['Hidden Switch'], []]) && told[1].to_reveal.length === 2 && await badges(ben, ada) === 2, told)
  await turn('top_picks', false); await turn('set_of_the_night', false)
  const taken = await rpc(ada, "select public.set_my_hall_of_fame('{\"concerts\": []}'::jsonb, $1::jsonb)", [JSON.stringify((await one('select hall_of_fame h from public.member_preferences where user_id = $1', [ada])).h)])
  await turn('top_picks', true); await turn('set_of_the_night', true)
  check('without the feature a member can still take their choices away', taken === null && !(await picks(ben, ada)).includes(PAST), taken)
  // One choice of several, also when the one that stays was renamed since, and through a save that would also make the row.
  const nightOf = async (sid) => (await one('select id e from public.show_lineup where show_id = $1 order by slot limit 1', [sid])).e
  await show(PAST_TOO, 'Past too', "now() - interval '40 days'"); await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [PAST_TOO, ada])
  const setsOf = async (...shows) => JSON.stringify({ sets: await Promise.all(shows.map(async (sid) => ({ show: sid, entries: [await nightOf(sid)] }))) })
  const storedPicks = async () => JSON.stringify((await one('select hall_of_fame h from public.member_preferences where user_id = $1', [ada])).h)
  const choose = async (value) => rpc(ada, 'select public.set_my_hall_of_fame($1::jsonb, $2::jsonb)', [value, await storedPicks()])
  const both = await choose(await setsOf(PAST, PAST_TOO))
  await db.query("update public.show_lineup set billed_name = 'Switch Band Live' where show_id = $1", [PAST])
  await turn('top_picks', false)
  const fewerPicks = await choose(await setsOf(PAST)), back = await choose(await setsOf(PAST, PAST_TOO)), left = JSON.parse(await storedPicks()).sets.map((s) => s.show)
  await turn('top_picks', true)
  check('one Top Pick can be taken away without the feature, also beside one that was renamed since; none can be put back', both === null && fewerPicks === null && same(back, ['PT403', 'feature_off']) && same(left, [PAST]), { both, fewerPicks, back, left })
  const upsert = (value) => failure(() => member(ada, () => q('insert into public.member_preferences (user_id, passport_stamped) values ($1, $2) on conflict (user_id) do update set passport_stamped = excluded.passport_stamped', [ada, value])))
  const stampedBefore = await upsert(['a', 'b'])
  await turn('passport', false)
  const fewer = await upsert(['a']), more = await upsert(['a', 'c'])
  const stranger = await failure(() => member(ben, () => q('insert into public.member_preferences (user_id, passport_stamped) values ($1, $2) on conflict (user_id) do nothing', [ada, ['a']])))
  await turn('passport', true)
  const stamped = (await one('select passport_stamped s from public.member_preferences where user_id = $1', [ada])).s
  check('the same for a stamp through a save that would also make the row; what another member has stamped is not told', !stampedBefore && !fewer && more?.code === 'PT403' && same(stamped, ['a']) && stranger?.code === 'PT403', { stampedBefore: stampedBefore?.message, fewer: fewer?.message, more: more?.code, stamped, stranger: stranger?.code })
  await db.query("update public.member_preferences set passport_stamped = '{}' where user_id = $1", [ada])
  await rpc(ada, "select public.set_my_hall_of_fame('{\"sets\": []}'::jsonb, $1::jsonb)", [await storedPicks()])
  // Who is there and who wants to see what is read by others too.
  await member(ada, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2) on conflict do nothing', [ada, SET_B]))
  await db.query('insert into public.companion_arrivals (user_id, show_id) values ($1, $2) on conflict do nothing', [ada, SOON])
  const others = (who, table) => member(who, async () => (await q(`select user_id u from public.${table} where user_id = $1`, [ada])).length)
  const plans = [await others(ben, 'companion_set_picks'), await others(ben, 'companion_arrivals')]
  await turn('concert_day', false)
  const hiddenPlans = [await others(ben, 'companion_set_picks'), await others(ben, 'companion_arrivals'), await others(ada, 'companion_set_picks'), await others(ada, 'companion_arrivals')]
  await turn('concert_day', true)
  check('with Concert Day off nobody reads another member’s arrival or planned sets; their own stay', same(plans, [2, 1]) && same(hiddenPlans, [0, 0, 2, 1]), { plans, hiddenPlans })
  check('on again, others see the kept choice', JSON.stringify(await member(ben, () => q('select public.show_sets_of_the_night($1) r', [PAST]))).includes(ada))

  await member(ada, () => q("insert into public.member_preferences (user_id) values ($1) on conflict do nothing", [ada])).catch(() => db.query('insert into public.member_preferences (user_id) values ($1) on conflict do nothing', [ada]))
  // The shapes differ, and the rule is about the column: any change of it is asked about before its own checks.
  const choices = []
  for (const [feature, column, value] of [['passport', 'passport_stamped', ['x']], ['recap', 'recap_posters', '{"x":1}'], ['help_me_choose', 'showdown', '{"x":1}']]) {
    const own = async () => JSON.stringify((await one(`select ${column} v from public.member_preferences where user_id = $1`, [ada])).v), had = await own()
    await turn(feature, false)
    const refused = await failure(() => member(ada, () => q(`update public.member_preferences set ${column} = $2 where user_id = $1`, [ada, value])))
    choices.push([feature, refused?.code, refused?.hint, await own() === had]); await turn(feature, true)
  }
  await turn('spending', false); await turn('recap', false)
  const elsewhere = await failure(() => member(ada, () => q('update public.member_preferences set show_expenses_by_default = true where user_id = $1', [ada])))
  await turn('spending', true); await turn('recap', true)
  check('a member’s choices for a feature that is off are kept and cannot be changed; all others can', choices.every(([, c, hint, kept]) => c === 'PT403' && hint === 'feature_off' && kept) && !elsewhere, [choices, elsewhere?.message])

  // The calendar feed: no show leaves the database, and the address stays the member's.
  await member(ada, () => q('select public.rotate_my_calendar_feed($1)', [DIGEST]))
  const feed = async () => (await server(() => one('select public.calendar_feed_events($1) v', [DIGEST]))).v
  const fetched = async () => (await one('select last_fetched_at f from private.calendar_feed_credentials where token_hash = $1', [DIGEST])).f
  const live = await feed(); await db.query('update private.calendar_feed_credentials set last_fetched_at = null')
  await turn('calendar_feed', false)
  const quiet = await feed(), noted = await fetched()
  await turn('calendar_feed', true)
  check('the calendar feed says that it is off, so that no calendar empties itself, and the same address works afterwards', Array.isArray(live) && live.length > 0 && same(quiet, { off: true }) && noted === null && same((await feed()).map((s) => s.id), live.map((s) => s.id)), { live, quiet })

  // The jobs: nothing is prepared, nothing planned is sent, and nothing that happened meanwhile is told afterwards.
  await member(ada, () => q('insert into public.artist_bucket_list (artist_id) values ($1) on conflict do nothing', [ARTIST]))
  await member(ada, () => q('update public.artist_bucket_list set alerts = true where artist_id = $1', [ARTIST]))
  const candidates = async () => (await server(() => q('select * from public.notification_bucket_list_candidates(now())'))).filter((c) => c.user_id === ada).map((c) => c.show_id)
  const festival = async () => (await server(() => q("select * from public.notification_festival_candidates(now(), now() + interval '6 hours')"))).filter((c) => c.user_id === ada).length
  await member(ada, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2) on conflict do nothing', [ada, SET_A]))
  const due = await candidates(), stages = await festival()
  const subscription = (await one("insert into public.push_subscriptions (user_id, endpoint, endpoint_digest, p256dh, auth) values ($1, 'https://push.example.test/1', repeat('a', 64), $2, $3) returning id", [ada, 'p'.repeat(87), 'a'.repeat(22)]))
  const plan = async (category, key, when) => {
    const n = (await one(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key, visible_at) values ($1, $2, 'test.sent', 'Test', 'Because', $3, now() + $4::interval) returning id`, [ada, category, key, when])).id
    await db.query('insert into public.notification_deliveries (notification_id, user_id, subscription_id, scheduled_for) values ($1, $2, $3, now() + $4::interval)', [n, ada, subscription.id, when])
    return n
  }
  const seenOne = await plan('bucket_list', 'bucket:seen', '-1 minute'), waiting = await plan('bucket_list', 'bucket:waiting', '2 hours'), otherOne = await plan('shows', 'other:1', '-1 minute')
  const crashed = await plan('achievements', 'award:1', '-1 minute')
  await db.query("update public.notification_deliveries set status = 'sending', attempts = 1, leased_until = now() - interval '1 minute' where notification_id = $1", [crashed])
  await change({ feature: 'bucket_list', audience: 'nobody' }, { feature: 'festival_mode', audience: 'nobody' }, { feature: 'badges', audience: 'nobody' })
  const state = async (n) => (await one('select status s from public.notification_deliveries where notification_id = $1', [n]))?.s ?? 'gone'
  check('off: what waited is called off at once, a message nobody saw yet is taken back, one that was seen stays', await state(seenOne) === 'cancelled' && await state(waiting) === 'gone' && (await one('select count(*)::int n from public.notifications where id = $1', [seenOne])).n === 1, [await state(seenOne), await state(waiting)])
  check('off: the jobs find nobody', due.length > 0 && stages > 0 && (await candidates()).length === 0 && await festival() === 0, { due, stages })
  const claimed = (await server(() => one('select public.claim_notification_deliveries(50, 60) r'))).r.map((c) => c.notification.id)
  check('off: the sender leaves out what is off, also one that a stopped run had begun, and sends all others', same(claimed, [otherOne]) && await state(crashed) === 'cancelled', [claimed, await state(crashed)])
  await show(SHOW_NEW, 'Added meanwhile', "now() + interval '60 days'")
  await change({ feature: 'bucket_list', audience: 'everyone' }, { feature: 'festival_mode', audience: 'everyone' }, { feature: 'badges', audience: 'everyone' })
  check('on again: no flood of what was added meanwhile, nothing is sent twice', (await candidates()).length === 0 && await state(seenOne) === 'cancelled' && (await server(() => one('select public.claim_notification_deliveries(50, 60) r'))).r.length === 0)
  await show(id(20), 'Added afterwards', "now() + interval '70 days'")
  check('on again: the next show is told as always, and the stage changes are found again', same(await candidates(), [id(20)]) && await festival() === stages)
  await turn('merch', false); await turn('merch', true)
  check('a change of another feature settles nothing here', same(await candidates(), [id(20)]))

  // One confirmed step.
  const before = await revision(), audit = async () => (await one("select count(*)::int n from private.audit_events")).n, events = await audit()
  const failed = await code(() => apply(admin, [{ feature: 'merch', audience: 'nobody' }, { feature: 'goals', audience: 'nobody' }, { feature: 'recap', audience: 'selected' }], before))
  check('one refused change refuses all of them, and nothing is written', same(failed, ['55000', 'empty']) && await revision() === before && await mine(ada, 'merch') === 'on' && await audit() === events, failed)
  const saved = await apply(admin, [{ feature: 'merch', audience: 'nobody' }, { feature: 'goals', audience: 'selected', add: [ada, cal] }, { feature: 'recap', audience: 'nobody' }], before)
  check('several changes are one step and one entry of the audit log', saved.status === 'updated' && await audit() === events + 1 && await mine(ada, 'merch') === 'off' && await mine(ada, 'goals') === 'on' && await mine(ben, 'goals') === 'off' && await mine(ada, 'recap') === 'off', saved)
  check('two administrators at once: the second is told, and what the first saved stays', same(await code(() => apply(second, [{ feature: 'merch', audience: 'everyone' }], before)), ['PT409', 'stale']) && await mine(ada, 'merch') === 'off')
  check('sent twice, the second is told as well and changes nothing', same(await code(() => apply(admin, [{ feature: 'recap', audience: 'nobody' }], before)), ['PT409', 'stale']) && await revision() === saved.revision)
  check('a member on both sides, a feature twice, an unknown feature or word: refused as a whole', (await Promise.resolve().then(async () => {
    const out = []
    for (const wrong of [[{ feature: 'goals', add: [ben], remove: [ben] }], [{ feature: 'goals', audience: 'everyone' }, { feature: 'goals', audience: 'nobody' }], [{ feature: 'accounts', audience: 'nobody' }],
      [{ feature: 'goals', audience: 'all' }], [{ feature: 'goals', extra: 1 }], [{ feature: 'goals', add: ['nobody'] }], [], {}, null]) out.push((await code(() => apply(admin, wrong, saved.revision)))?.[0])
    return out
  })).every((c) => c === '22023') && await revision() === saved.revision)
  await change({ feature: 'merch', audience: 'everyone' }, { feature: 'goals', audience: 'everyone', remove: [ada, cal] }, { feature: 'recap', audience: 'everyone' })
  check('put back, it is as it was', await revision() === before)

  // What can never be turned off has no row, and nobody else has a way in.
  check('accounts, administration, the export, shows and notifications have no switch', (await q("select feature from private.feature_settings where feature ~ '(account|sign|admin|export|show|notif|member|search)'")).length === 0)
  const direct = await code(() => member(admin, () => q("update private.feature_settings set audience = 'nobody'")))
  check('there is no way around the function, and members cannot ask for another member', direct?.[0] === '42501' && (await code(() => member(ada, () => q("select private.member_has_feature('merch', $1)", [ben]))))?.[0] === '42501' && (await code(() => as('anon', null, () => q("select private.feature_open('merch')"))))?.[0] === '42501')
}
