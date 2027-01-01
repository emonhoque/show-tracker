// V2.2.5 (FT-0250): a member's export of their own data. Two members with something in every place meet at the same shows; the export of one
// must hold everything of theirs and nothing of the other, for a member and for an administrator. Synthetic data only; grants and RLS are real.
import './badge-permissions.mjs' // registers the application loader
import { dbSession } from '../../helpers/database/db-session.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (family, n) => `fe${String(family).padStart(2, '0')}0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0, 1), BEN = id(0, 2), CAL = id(0, 3), OUTSIDER = id(0, 9)
const NIGHT = id(1, 1), DAY = id(1, 2), AHEAD = id(1, 3), ONLY_CAL = id(1, 4), BINNED = id(1, 5)
const HALL = id(2, 1), PARK = id(2, 2), FEST = id(3, 1)
const NOVA = id(4, 1), TIDE = id(4, 2)

/** Ada (administrator), Ben and Cal, with something of Ben and Cal in every place a member can have something. Also for the checks of a deletion. */
export async function seedFullMembers(db) {
  const { q, one, member } = dbSession(db)
  await seedMembers(db, [[ADA, 'pe-ada', 'Ada Admin'], [BEN, 'pe-ben', 'Ben <b>Member</b>'], [CAL, 'pe-cal', 'CALMARK Name']].map(([user, mail, name]) => ({ id: user, email: `${mail}@example.test`, name })), [ADA])
  await q(`insert into public.venues (id, name, city, region, country, time_zone) values ($1, 'Sunset Hall', 'Los Angeles', 'California', 'US', 'America/Los_Angeles'), ($2, 'Lake Park', 'Chicago', 'Illinois', 'US', 'America/Chicago')`, [HALL, PARK])
  await q(`insert into public.show_series (id, name, type) values ($1, 'Lake Fest', 'festival')`, [FEST])
  await q(`insert into public.artists (id, artist_name, is_active) values ($1, 'Nova Lane', false), ($2, 'Low Tide', false)`, [NOVA, TIDE])
  await q(`insert into public.shows (id, title, date_time, time_local, venue, city, venue_id, series_id) values
    ($1, 'Late Night', '2026-03-02T06:00:00Z', '22:00', 'Sunset Hall', 'Los Angeles', $6, null),
    ($2, 'Lake Fest Day', '2026-07-04T18:00:00Z', '13:00', 'Lake Park', 'Chicago', $7, $8),
    ($3, 'Still Ahead', now() + interval '40 days', '20:00', 'Lake Park', 'Chicago', $7, null),
    ($4, 'CALMARK Only Show', '2026-05-01T18:00:00Z', '13:00', 'Lake Park', 'Chicago', $7, null),
    ($5, 'BINNED Show', '2026-06-01T18:00:00Z', '13:00', 'Lake Park', 'Chicago', $7, null)`, [NIGHT, DAY, AHEAD, ONLY_CAL, BINNED, HALL, PARK, FEST])
  const lineup = {}
  for (const show of [NIGHT, DAY]) {
    await member(ADA, () => q('select public.set_show_lineup($1, $2)', [show, JSON.stringify([{ name: 'Nova Lane', position: 'Headliner', artist_id: NOVA }, { name: 'Low Tide', position: 'Support', artist_id: TIDE }])]))
    lineup[show] = (await q('select id, billed_name from public.show_lineup where show_id = $1 order by slot', [show])).map((row) => row.id)
  }
  const set = (await one(`insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at) values ($1, 'set', 'Nova Lane', $2, 'Main', '2026-07-04T20:30:00Z') returning id`, [DAY, lineup[DAY][0]])).id
  const calSet = (await one(`insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at) values ($1, 'set', 'Low Tide', $2, 'CALMARK Stage', '2026-07-04T21:30:00Z') returning id`, [DAY, lineup[DAY][1]])).id

  /** Something in every table that holds rows of members. `mark` is in every text, `n` in every number. */
  const fill = async (user, mark, n, shows, planned) => {
    for (const show of shows) await q(`insert into public.rsvps (show_id, user_id, status, name) values ($1, $2, 'going', null)`, [show, user])
    await q(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, $3)`, [AHEAD, user, n === 5 ? 'not_going' : 'maybe'])
    await q('insert into public.rsvp_guests (show_id, user_id, guests) values ($1, $2, $3)', [NIGHT, user, n])
    await q(`insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, $3)`, [NIGHT, user, n === 5 ? 'not_yet' : 'secured'])
    await q(`insert into public.show_ticket_private (show_id, user_id, question_state, provider_override, access_method) values ($1, $2, 'answered', null, $3)`, [NIGHT, user, n === 5 ? 'guest_list' : 'physical'])
    await q(`insert into public.attendance_reviews (show_id, user_id, status) values ($1, $2, 'confirmed')`, [DAY, user])
    await q(`insert into public.show_costs (show_id, user_id, category, amount_minor, note) values ($1, $2, 'ticket', $3, $4), ($5, $2, 'other', $3, '=1+1')`, [NIGHT, user, n * 1111, `${mark} ticket`, DAY])
    await q(`insert into public.festival_costs (series_id, user_id, category, amount_minor, note) values ($1, $2, 'lodging', $3, $4)`, [FEST, user, n * 10101, `${mark} hotel`])
    const merch = (await one(`insert into public.merch_items (user_id, artist_name, name, category, show_id, quantity, purchase_price_minor, notes, purchase_source) values ($1, 'Nova Lane', $2, 'shirt', $3, $4, $5, $6, 'concert') returning id`,
      [user, `${mark} shirt`, NIGHT, n, n * 1000, `<script>${mark}</script>`])).id
    await q(`insert into public.merch_item_images (merch_item_id, image_url, display_order) values ($1, $2, 0)`, [merch, `https://example.test/${mark}.jpg`])
    await q('insert into public.user_artists (user_id, artist_id) values ($1, $2)', [user, n === 5 ? TIDE : NOVA])
    await q(`insert into public.member_goals (user_id, kind, target, period_kind, period_start, period_end) values ($1, 'shows', $2, 'year', '2026-01-01', '2026-12-31')`, [user, n * 7])
    await q('insert into public.artist_bucket_list (user_id, artist_id, alerts) values ($1, $2, true)', [user, n === 5 ? NOVA : TIDE])
    await q(`insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values ($1, $2, '2025-01-01', '2025-06-01')`, [user, n === 5 ? NOVA : TIDE])
    await q('insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, $3)', [user, DAY, `${mark} earplugs`])
    await q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [user, planned])
    await q('insert into public.companion_arrivals (user_id, show_id, arrived_at) values ($1, $2, $3)', [user, DAY, `2026-07-04T18:0${n}:00Z`])
    await q('insert into public.sets_of_the_night (user_id, show_id, entry_ids, label) values ($1, $2, $3, $4)', [user, DAY, [lineup[DAY][0]], n === 5 ? 'CALMARK set' : 'Nova Lane'])
    await q(`insert into public.notification_settings (user_id, timezone, quiet_start) values ($1, $2, $3)`, [user, n === 5 ? 'Europe/Berlin' : 'America/Denver', n === 5 ? '21:15' : '23:30'])
    await q(`insert into public.notification_preferences (user_id, category, in_app, push) values ($1, 'show_changes', false, false)`, [user])
    await q('insert into public.member_preferences (user_id, show_expenses_by_default, feature_visibility) values ($1, true, $2) on conflict (user_id) do update set show_expenses_by_default = true, feature_visibility = excluded.feature_visibility', [user, JSON.stringify({ merch: false })])
    const other = n === 5 ? ONLY_CAL : NIGHT
    const song = (await one(`insert into public.music_references (kind, spotify_id, name, artists) values ('track', $1, $2, 'Far Act') returning id`, [String(n).repeat(22), `${mark} song`])).id
    await q('update public.member_preferences set hall_of_fame = $2, showdown = $3 where user_id = $1', [user,
      JSON.stringify({ concerts: [{ show: DAY }, { show: other }], sets: [{ show: DAY, entries: ['00000000-0000-4000-8000-00000000dead'], label: `${mark} b2b Gone` }], festivals: [{ series: FEST, show: DAY }], artists: [{ artist: TIDE }], songs: [{ music: song }] }),
      JSON.stringify({ concerts: { a: [[`show:${DAY}`, `show:${other}`, n === 5 ? 't' : 'f'], [`show:${DAY}`, `show:${BINNED}`, 's']], r: 0, l: 10, s: 0, p: 'all' } })])
    await q('insert into public.explore_progress (user_id, guide_key, revision) values ($1, $2, 1)', [user, mark.toLowerCase()])
    await q(`insert into public.studio_creations (id, last_save, user_id, kind, show_id, facts, document) values (gen_random_uuid(), gen_random_uuid(), $1, 'stub', $2, $3, $4), (gen_random_uuid(), gen_random_uuid(), $1, 'festival', null, null, $5)`, [user, NIGHT,
      JSON.stringify({ showName: 'Late Night', day: '2026-03-01', venue: 'Sunset Hall', city: 'Los Angeles', code: 'LAX', artists: ['Nova Lane'], stamp: 3, no: n, visit: 1, again: null, posterUrl: null }),
      JSON.stringify({ format: 1, design: 'club', color: 0, note: `${mark} seat`, printed: ['#120b0e', '#fff1f1', '#ff5a6e', '#2c1b21'] }),
      JSON.stringify({ format: 1, name: `${mark} Fields`, location: `${mark} Quarry`, design: 'tide', color: 1, order: 'billing', days: 1, acts: [{ id: 1, artists: [{ name: 'Low Tide' }], tier: 0, day: 0 }, { id: 2, artists: [{ name: 'Fen' }, { name: 'Low Tide' }], label: 'Vinyl Set', tier: 2, day: 0 }] })])
    await q(`insert into public.user_badges (user_id, badge_key, scope_year) values ($1, 'artist_devotee', $2)`, [user, null])
    await q('update public.profiles set bio = $2, pronouns = $3 where id = $1', [user, `${mark} bio`, `${mark}/they`])
    await q('insert into private.member_activity (user_id, last_active_at) values ($1, $2)', [user, `2026-08-0${n}T10:20:30Z`])
  }
  await fill(CAL, 'CALMARK', 5, [NIGHT, DAY, ONLY_CAL, BINNED], calSet)
  await fill(BEN, 'BENMARK', 2, [NIGHT, DAY, BINNED], set)
  // Ben saw only Nova Lane at the festival.
  await q('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 1)', [BEN, DAY])
  await q('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [BEN, DAY, lineup[DAY][0]])
  await q('update public.shows set recycled_at = now(), recycled_by = $2 where id = $1', [BINNED, ADA])
  // V2.3.6: what each reported, and what an administrator let them look after.
  await q("update private.feature_settings set audience = 'everyone' where feature = 'corrections'")
  for (const [user, mark] of [[BEN, 'BENMARK'], [CAL, 'CALMARK']]) await member(user, () => q("select public.send_correction('artist', $1, 'soundcloud', $3, $2, 'https://example.test/source')", [NOVA, `${mark} report`, '{"value":"https://soundcloud.com/nova-lane"}']))
  await member(ADA, () => q("select public.set_admin_permissions($1, array['venues.manage'], '{}'), public.set_admin_permissions($2, array['badges.manage'], '{}')", [BEN, CAL]))
  return { ADA, BEN, CAL, NIGHT, DAY, AHEAD, NOVA, TIDE }
}

export async function personalExportChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, `${e.stack ?? e.message} ${JSON.stringify(e.cause ?? null)}`) } }
  const { readPersonalExport } = await import('../../../lib/personal-export/read.server.ts')
  const { writePersonalExport } = await import('../../../lib/personal-export/file.ts')

  await seedFullMembers(db)

  const api = pgliteApi(db, { cap: 3 })
  const exportOf = async (user) => {
    const data = await readPersonalExport(api.client('authenticated', user), user)
    const [json, page, zip] = ['json', 'page', 'spreadsheets'].map((format) => writePersonalExport(data, format))
    const text = (file) => (typeof file.body === 'string' ? file.body : new TextDecoder().decode(file.body))
    return { json: JSON.parse(json.body), page: page.body, all: [json, page, zip].map(text).join('\n'), zip: text(zip) }
  }

  let ben
  await step('the export has the member’s own rows of every kind, with the venue’s clock and the artists they really saw', async () => {
    ben = await exportOf(BEN)
    const { json } = ben
    const [night, day, ahead] = json.shows
    const facts = [
      json.show_tracker_personal_export.version === 4, json.profile.name === 'Ben <b>Member</b>', json.profile.bio === 'BENMARK bio', json.profile.last_active?.startsWith('2026-08-02T10:20:30'),
      json.shows.length === 3, night.date === '2026-03-01' && night.time === '22:00' && night.guests === 2 && night.ticket === 'Secured' && night.ticket_access === 'Physical ticket' && night.attended === true,
      night.artists_seen.join() === 'Nova Lane,Low Tide', day.artists_seen.join() === 'Nova Lane' && day.arrived_at.startsWith('2026-07-04T18:02') && Boolean(day.reviewed_at),
      day.set_of_the_night === 'Nova Lane' && night.set_of_the_night === null,
      ahead.answer === 'Maybe' && ahead.attended === false,
      json.planned_sets.length === 1 && json.planned_sets[0].time === '15:30' && json.planned_sets[0].stage === 'Main', json.checklists[0].item === 'BENMARK earplugs',
      json.artists_seen.map((row) => `${row.artist} ${row.shows}`).join() === 'Nova Lane 2,Low Tide 1', json.artists_followed.map((row) => row.artist).join() === 'Nova Lane',
      json.show_expenses.length === 2 && json.show_expenses[0].amount === 22.22, json.festival_expenses[0].amount === 202.02 && json.festival_expenses[0].festival === 'Lake Fest',
      json.merch.length === 1 && json.merch[0].quantity === 2 && json.merch[0].pictures[0] === 'https://example.test/BENMARK.jpg',
      json.badges.length === 1, json.passport.map((row) => `${row.venue} ${row.first_visit} ${row.visits}`).sort().join() === 'Lake Park 2026-07-04 1,Sunset Hall 2026-03-01 1',
      json.hall_of_fame.map((row) => `${row.list} ${row.place} ${row.choice}`).join() === 'Concerts 1 Lake Fest Day,Concerts 2 Late Night,Sets 1 BENMARK b2b Gone at Lake Fest Day,Festivals 1 Lake Fest 2026,Artists 1 Low Tide,Songs 1 BENMARK song'
        && json.hall_of_fame[5].when === 'Far Act'
        && json.hall_of_fame[2].hidden.startsWith('The lineup changed') && json.hall_of_fame[0].hidden === null,
      json.help_me_choose.length === 2 && json.help_me_choose[0].first.startsWith('Lake Fest Day') && json.help_me_choose[0].answer === 'The first' && json.help_me_choose[1].second === 'No longer in your history',
      json.goals.length === 1 && json.goals[0].target === 14 && json.goals[0].counted === 2, json.bucket_list.length === 2 && json.bucket_list.every((row) => row.artist === 'Low Tide'),
      json.settings.time_zone === 'America/Denver' && json.settings.spending_shown === true, json.features.find((row) => row.feature === 'Merch').shown === false && json.features.find((row) => row.feature === 'Goals').shown === true, json.notifications.find((row) => row.about === 'Show changes').push === false, json.guides[0].guide === 'benmark',
      json.corrections.length === 1 && json.corrections[0].record === 'Nova Lane' && json.corrections[0].note === 'BENMARK report' && json.corrections[0].state === 'Pending' && json.administration.map((row) => row.may).join() === 'Manage venues',
      json.ticket_stubs.length === 1 && json.ticket_stubs[0].note === 'BENMARK seat' && json.ticket_stubs[0].number === 2, json.dream_festivals.length === 1 && json.dream_festivals[0].name === 'BENMARK Fields' && json.dream_festivals[0].location === 'BENMARK Quarry' && JSON.stringify(json.dream_festivals[0].lineup) === JSON.stringify(['Low Tide (Headliners)', 'Fen b2b Low Tide (Vinyl Set, Undercard)']),
    ]
    return facts.every(Boolean) || { failed: facts.map((fact, index) => (fact ? null : index)).filter((index) => index !== null), json }
  })
  await step('nothing of the other member is in any of the three files, nor a show in the recycling bin', async () => {
    // The file holds moments of today: a clock that shows 21:15, or 55.55 seconds, is not the other member's quiet hour or amount.
    const found = ['CALMARK', 'calmark', CAL, 'pe-cal', 'BINNED', 'Europe/Berlin', '21:15 to', /(?<![\d:])55\.55/, '505.05', '2026-08-05T10:20', 'Guest list', 'pe-ben@'].filter((text) => (text instanceof RegExp ? text.test(ben.all) : ben.all.includes(text))).map(String)
    return found.length === 0 || found
  })
  await step('an administrator’s export holds only their own data, and asking with another member’s id does not show that member’s private rows', async () => {
    const ada = await exportOf(ADA)
    const empty = ['shows', 'planned_sets', 'show_expenses', 'festival_expenses', 'merch', 'goals', 'bucket_list', 'artists_followed', 'badges', 'hall_of_fame', 'help_me_choose', 'ticket_stubs', 'dream_festivals', 'corrections'].every((key) => ada.json[key].length === 0)
    const forged = await readPersonalExport(api.client('authenticated', ADA), CAL).then((data) => JSON.stringify(data.sections), () => '')
    const leaked = ['CALMARK ticket', 'CALMARK hotel', 'CALMARK shirt', 'CALMARK earplugs', 'CALMARK seat', 'CALMARK Fields', 'CALMARK report'].filter((text) => forged.includes(text))
    return (empty && !/CALMARK|BENMARK/.test(ada.all) && leaked.length === 0) || { empty, leaked }
  })
  await step('every question to a table with rows of members names the member', async () => {
    const owned = new Set((await q(`select c.table_name t from information_schema.columns c where c.table_schema = 'public' and c.column_name = 'user_id'`)).map((row) => row.t))
    api.requests.length = 0
    await readPersonalExport(api.client('authenticated', BEN), BEN)
    const open = []
    for (const { table, params } of api.requests) {
      const mine = (key) => params.get(key) === `eq.${BEN}`
      if (table === 'profiles' ? !mine('id') : owned.has(table) && !mine('user_id')) open.push(table)
      // A joined table of members has its own condition. The pictures of merch belong to an item that is already the member's.
      for (const [, alias, joined] of (params.get('select') ?? '').replace(/\s/g, '').matchAll(/(?:(\w+):)?(\w+)(?:!inner)?\(/g)) {
        if (owned.has(joined) && joined !== 'show_attendance_entries' && ![...params.keys()].some((key) => key.endsWith(`${alias ?? joined}.user_id`) && mine(key))) open.push(`${table} > ${joined}`)
      }
      if (/push_subscriptions|calendar_feed|invitations|app_admins|discord|notifications$/.test(table)) open.push(`not for an export: ${table}`)
    }
    return (api.requests.length > 15 && open.length === 0) || { open, asked: api.requests.length }
  })
  await step('the page shows texts as texts, and the spreadsheets start no formula', async () => {
    const page = !ben.page.includes('<script') && ben.page.includes('&lt;script&gt;BENMARK&lt;/script&gt;') && ben.page.includes('<h1>Ben &lt;b&gt;Member&lt;/b&gt;</h1>') && ben.page.includes(`default-src 'none'`)
    return (page && ben.zip.includes(`,'=1+1,`) && ben.zip.includes('shows.csv') && ben.zip.includes('bucket-list.csv')) || { page, zip: ben.zip.slice(0, 400) }
  })

  // The profile card (FT-0213) reads the same two members: what the picture may be drawn from, under the same grants and RLS.
  const { readProfileCardSource } = await import('../../../lib/artwork/profile-card/source.server.ts')
  const cardOf = (user, asked = user) => readProfileCardSource(api.client('authenticated', user), asked, new Date('2026-12-15T17:00:00Z'))
  await step('a profile card is drawn from the member’s own shows, favorites, artists they really saw, goals and bucket list', async () => {
    api.requests.length = 0
    const card = await cardOf(BEN)
    const asked = api.requests.map(({ table }) => table)
    const facts = [
      card.member.username === null || typeof card.member.username === 'string', card.member.displayName === 'Ben <b>Member</b>', card.figures.shows === 2 && card.figures.artists === 2 && card.figures.venues === 2,
      card.shows.favorites && card.shows.list.map((show) => show.title).join() === 'Lake Fest Day,Late Night', card.artists.map((artist) => `${artist.name} ${artist.times}`).join() === 'Nova Lane 2,Low Tide 1',
      card.passport.places.join() === 'United States' && card.passport.cities === 2, card.goals.length === 1 && card.goals[0].label === 'Attend 14 shows' && card.goals[0].current === 2, card.bucketList.join() === 'Low Tide',
      !/CALMARK|calmark|BINNED|@example|22\.22|2222|secured|physical|earplugs|bio/i.test(JSON.stringify(card)),
      asked.filter((table) => /cost|ticket|merch|guest|journal|companion/.test(table)).length === 0, asked.filter((table) => table === 'show_attendance_selections').length <= 1,
    ]
    return facts.every(Boolean) || { failed: facts.map((fact, index) => (fact ? null : index)).filter((index) => index !== null), card, asked }
  })
  await step('without favorites the card offers the latest shows; another member’s goals and bucket list are never read', async () => {
    await q(`update public.member_preferences set hall_of_fame = '{}' where user_id = $1`, [BEN])
    const card = await cardOf(BEN)
    const forged = await cardOf(ADA, CAL)
    return (card.goals.length === 1 && card.bucketList.join() === 'Low Tide' && !card.shows.favorites && card.shows.list.map((show) => show.title).join() === 'Lake Fest Day,Late Night'
      && forged.goals.length === 0 && forged.bucketList.length === 0) || { card, forged }
  })

  const begin = (user) => member(user, async () => (await one('select public.begin_personal_export() r')).r)
  await step('5 exports in an hour, counted for each member; then the time to wait, and nothing is noted', async () => {
    const first = []
    for (let n = 0; n < 5; n++) first.push(await begin(BEN))
    const wait = await begin(BEN)
    const other = await begin(CAL)
    const kept = (await one('select cardinality(made_at) c from private.personal_exports where user_id = $1', [BEN])).c
    await q(`update private.personal_exports set made_at = array(select t - interval '61 minutes' from unnest(made_at) t) where user_id = $1`, [BEN])
    const later = await begin(BEN)
    const after = (await one('select cardinality(made_at) c from private.personal_exports where user_id = $1', [BEN])).c
    return (first.join() === '0,0,0,0,0' && wait > 3500 && wait <= 3600 && other === 0 && kept === 5 && later === 0 && after === 1) || { first, wait, other, kept, later, after }
  })
  await step('signed out, without a profile and by the table itself: refused; the row goes with the account', async () => {
    await q("update private.registration_policy set mode = 'open'")
    await q(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'pe-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
    await q('delete from public.profiles where id = $1', [OUTSIDER])
    const codes = []
    for (const attempt of [() => as('anon', null, () => q('select public.begin_personal_export()')), () => begin(OUTSIDER), () => as('service_role', null, () => q('select public.begin_personal_export()')),
      () => member(BEN, () => q('select * from private.personal_exports'))]) codes.push((await failure(attempt))?.code ?? 'allowed')
    const rule = (await one(`select confdeltype::text r from pg_constraint where conname = 'personal_exports_user_id_fkey'`)).r
    return (codes.join() === '42501,42501,42501,42501' && rule === 'c') || { codes, rule }
  })
}
