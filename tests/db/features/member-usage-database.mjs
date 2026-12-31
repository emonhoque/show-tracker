import { randomUUID } from 'node:crypto'
import { dbSession } from '../../helpers/database/db-session.mjs'
// MIG-182: how much a member adds is counted for the member of the session, whichever way it came. While a limit observes it refuses nothing, not even when the
// counting itself fails; it refuses only once it is on, which needs 14 verified production days and the day of the owner's approval. Synthetic data only.

const id = (n) => `f1630000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const [BEN, CAL, DEE, EVE] = [1, 2, 3, 4].map(id)
const GONE = id(5)

export async function memberUsageChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db, { headers: true })
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADA, 'Ada Admin'], [BEN, 'Ben Member'], [CAL, 'Cal Member'], [DEE, 'Dee Member'], [EVE, 'Eve Member'], [GONE, 'Gus Member']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${user.slice(-4)}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])

  const upload = (user, operation = randomUUID()) => member(user, async () => (await one('select public.begin_upload($1) w', [operation])).w)
  const venues = (user, from, to) => member(user, () => q(`insert into public.venues (name, city) select 'Hall ' || $1::text || n, 'Boston' from generate_series($2::int, $3::int) n`, [user.slice(-2), from, to]))
  const artists = (user, from, to) => member(user, () => q(`insert into public.artists (artist_name, is_active) select 'Act ' || $1::text || n, false from generate_series($2::int, $3::int) n`, [user.slice(-2), from, to]))
  const show = (user, title) => member(user, () => one('select public.save_show(null, $1, null, null) r',
    [JSON.stringify({ title, date_time: '2027-06-01T00:00:00Z', time_local: '20:00', venue: 'Hall', city: 'Boston' })]))
  const used = async (user, kind) => (await one('select coalesce(sum(amount), 0)::int n from private.usage_marks where user_id = $1 and kind = $2', [user, kind])).n
  const notes = (kind) => one('select coalesce(max(used), 0)::int highest, count(*) filter (where over)::int as over, count(*) filter (where first_over)::int members from private.usage_notes where limit_kind = $1', [kind])
  const mode = (value, approved = null) => q('update private.usage_limits set upload_mode = $1, records_mode = $1, artists_mode = $1, approved = $2', [value, approved])
  const today = async (days = 0) => (await one(`select to_char((now() at time zone 'utc')::date + $1::int, 'YYYY-MM-DD') d`, [days])).d
  const verified = async () => (await one('select private.usage_verified_days() n')).n
  /** As if the observation had begun `days` whole days before today and every check since had been healthy, in production. */
  const observed = async (days, refuses = true) => {
    await q('delete from private.usage_health')
    await q(`update private.usage_limits set since = now() - make_interval(days => $1::int + 1)`, [days])
    await q(`insert into private.usage_health (day, production, checks, quarters, app_refuses, checked_at) select (now() at time zone 'utc')::date - n, true, 24, 15, $2, now() - make_interval(days => n)
      from generate_series(1, $1::int) n`, [days, refuses])
  }
  const check = (production = true, refuses = false) => server(async () => (await one('select public.check_usage_counting($1, $2) r', [production, refuses])).r)
  const health = () => one(`select production, checks, quarters, unhealthy, failures, problems, app_refuses from private.usage_health where day = (now() at time zone 'utc')::date`)
  /** Counting fails on the first n tries of a statement, whatever is undone in between: a sequence is not. */
  const failing = async (tries) => {
    await db.exec(`drop trigger if exists zz_fail on private.usage_marks; drop function if exists private.zz_fail(); drop sequence if exists private.zz_tries; create sequence private.zz_tries;
      create function private.zz_fail() returns trigger language plpgsql security definer set search_path to '' as $f$ begin
        if nextval('private.zz_tries') <= ${tries} then raise exception 'made to fail' using errcode = 'XX000'; end if; return new; end $f$;
      create trigger zz_fail before insert on private.usage_marks for each row when (new.amount < 1000) execute function private.zz_fail();`)
  }
  const mended = () => db.exec('drop trigger if exists zz_fail on private.usage_marks; drop function if exists private.zz_fail(); drop sequence if exists private.zz_tries;')
  const age = (user, span) => q('update private.usage_marks set made_at = made_at - $2::interval where user_id = $1', [user, span])

  // --- The policy as approved ---
  ok('usage: the limits are the approved ones, and all of them only observe',
    JSON.stringify(await one('select upload_hour, upload_day, records_day, artists_day, upload_mode, records_mode, artists_mode, approved from private.usage_limits')) ===
      JSON.stringify({ upload_hour: 60, upload_day: 200, records_day: 100, artists_day: 300, upload_mode: 'watch', records_mode: 'watch', artists_mode: 'watch', approved: null }))
  ok('usage: a limit cannot be turned on without the day of its approval, nor with it on the first day', (await failure(() => mode('on')))?.code === '23514' &&
    /0 of 14/.test((await failure(async () => mode('on', await today())))?.message ?? ''))

  // --- Observing: everything goes through and is counted ---
  const answers = []
  for (let n = 0; n < 65; n++) answers.push(await upload(BEN))
  ok('observing: 65 uploads in an hour are all let through', answers.every((wait) => wait === 0), JSON.stringify(answers.slice(-6)))
  const hour = await notes('upload_hour')
  ok('... and the five above 60 are noted, for one member', hour.highest === 65 && hour.over === 5 && hour.members === 1, JSON.stringify(hour))
  ok('... while the day, 65 of 200, is not half used and leaves no note', (await notes('upload_day')).highest === 0)
  await venues(BEN, 1, 98); await show(BEN, 'Ninety-nine'); await show(BEN, 'A hundred')
  await member(BEN, () => q(`insert into public.show_series (name, type) values ('One more', 'tour')`))
  const records = await notes('records_day')
  ok('observing: shows, venues and groups count together, and the one above 100 is saved like the others',
    (await used(BEN, 'records')) === 101 && records.over === 1 && (await one(`select count(*)::int n from public.show_series where name = 'One more'`)).n === 1, JSON.stringify(records))
  await artists(BEN, 1, 250)
  ok('observing: artists count apart, so the 200 names of a festival are within the limit', (await used(BEN, 'artists')) === 250 && (await notes('artists_day')).over === 0)
  ok('observing: a statement that adds nothing, a change and a deletion count nothing', await (async () => {
    await member(BEN, () => q(`insert into public.venues (name, city) select 'None', 'Boston' where false`))
    await member(BEN, () => q(`update public.shows set notes = 'Changed' where title = 'A hundred'`))
    return (await used(BEN, 'records')) === 101
  })())

  // --- Nothing that goes wrong while counting reaches the member ---
  await q('alter table private.usage_marks rename to usage_marks_away')
  const broken = [await failure(() => show(CAL, 'Saved all the same')), await failure(() => venues(CAL, 1, 1)), await failure(() => upload(CAL))]
  await q('alter table private.usage_marks_away rename to usage_marks')
  ok('observing: when the counting itself fails, the show, the venue and the upload still go through', broken.every((error) => error === null) &&
    (await one(`select count(*)::int n from public.shows where title = 'Saved all the same'`)).n === 1, broken.map((error) => error?.message).join(' | '))
  ok('... and the day says that three saves went uncounted', (await health())?.failures === 3 && (await verified()) === 0, JSON.stringify(await health()))
  await failing(1)
  await venues(CAL, 11, 13)
  ok('observing: a counting that fails once is tried again and counts once', (await used(CAL, 'records')) === 3 && (await health()).failures === 3)
  await mended()

  // --- Who is counted ---
  await venues(ADA, 1, 150); for (let n = 0; n < 70; n++) await upload(ADA)
  ok('an administrator is not counted', (await one('select count(*)::int n from private.usage_marks where user_id = $1', [ADA])).n === 0)
  await q(`insert into public.venues (name, city) values ('By the owner', 'Boston')`)
  const before = (await one('select count(*)::int n from private.usage_marks')).n
  const profile = (n, headers) => server(() => q(`insert into public.artists (artist_name, spotify_id, spotify_url, is_active) values ($1, $2, $3, false)`,
    [`Named ${n}`, `${n}`.padEnd(22, 'a'), `https://open.spotify.com/artist/${`${n}`.padEnd(22, 'a')}`]), headers)
  await profile(1)
  ok('work without a member (the owner, a job of the server) is not counted', (await one('select count(*)::int n from private.usage_marks')).n === before)
  await profile(2, { 'x-audit-actor': DEE })
  ok('an artist the server adds for a member counts for that member', (await used(DEE, 'artists')) === 1)
  await profile(3, { 'x-audit-actor': ADA })
  ok('... and not for an administrator', (await used(ADA, 'artists')) === 0)
  await member(DEE, () => q(`insert into public.artists (artist_name, is_active) values ('Blamed on Cal', false)`), { 'x-audit-actor': CAL })
  ok('a member cannot name somebody else: the header counts from the server alone', (await used(DEE, 'artists')) === 2 && (await used(CAL, 'artists')) === 0)

  // --- The counters are out of reach ---
  const codes = []
  for (const attempt of ['select * from private.usage_marks', 'delete from private.usage_marks', `update private.usage_limits set records_day = 100000`, 'select * from private.usage_limits', 'select * from private.usage_notes',
    `select private.count_use('upload', -100)`, `select private.count_once('upload', -100, null, false)`, 'select private.counted_member()',
    'select * from private.usage_health', 'delete from private.usage_health', 'update private.usage_health set failures = 0', 'select private.note_uncounted()', 'select private.usage_verified_days()']) {
    for (const run of [(fn) => member(BEN, fn), (fn) => member(ADA, fn), (fn) => as('anon', null, fn), (fn) => server(fn)]) codes.push((await failure(() => run(() => q(attempt))))?.code ?? `allowed: ${attempt}`)
  }
  ok('no role reads or writes a counter, a limit or a note, or calls the counting: member, administrator, anonymous and server', codes.every((code) => code === '42501'), codes.filter((code) => code !== '42501').join(', '))
  ok('begin_upload answers members alone', (await failure(() => as('anon', null, () => q('select public.begin_upload(gen_random_uuid())'))))?.code === '42501' && (await failure(() => server(() => q('select public.begin_upload(gen_random_uuid())'))))?.code === '42501')
  const outside = []
  for (const call of ['select public.check_usage_counting(true, true)', 'select public.note_uncounted_upload()']) for (const run of [(fn) => member(BEN, fn), (fn) => member(ADA, fn), (fn) => as('anon', null, fn)]) outside.push((await failure(() => run(() => q(call))))?.code)
  ok('the check and the note about an uncounted upload are for the server alone, so no member can break or fake an observation', outside.every((code) => code === '42501'), outside.join(', '))

  // --- One upload counts once, however often it is asked for ---
  const lost = randomUUID()
  const was = await used(DEE, 'upload')
  ok('an upload asked for again with its number, because the first answer was lost, counts once', (await upload(DEE, lost)) === 0 && (await upload(DEE, lost)) === 0 && (await used(DEE, 'upload')) === was + 1)
  ok('... and the same number of somebody else is theirs', (await upload(CAL, lost)) === 0 && (await used(DEE, 'upload')) === was + 1 && (await used(CAL, 'upload')) === 1)
  const row = JSON.stringify(await q('select * from private.usage_notes'))
  ok('a note names no member', ![BEN, CAL, DEE].some((user) => row.includes(user)) && !Object.keys((await q('select * from private.usage_notes limit 1'))[0]).some((key) => /user|member|by/.test(key)))

  // --- The hourly check: it proves the counting without anybody adding anything, and leaves nothing behind ---
  await q('delete from private.usage_health')
  const everything = async () => JSON.stringify(await q(`select (select count(*) from public.shows) s, (select count(*) from public.venues) v, (select count(*) from public.show_series) g, (select count(*) from public.artists) a,
    (select count(*) from private.audit_events) e, (select count(*) from private.notification_events) n, (select count(*) from private.usage_notes) o, (select coalesce(sum(hashtext(m::text)), 0) from private.usage_marks m) m,
    (select max(xmin::text) from private.badge_input_epoch) b, (select max(l::text) from private.usage_limits l) l`))
  const untouched = await everything()
  const first = await check()
  ok('the check finds every counter working on a day without any use, and says which day it is of', first.healthy === true && first.problems.length === 0, JSON.stringify(first))
  ok('... and leaves no record, count, note, audit entry or notification', (await everything()) === untouched)
  ok('... nor a name: a day holds counts and codes only', !/f1630000/.test(JSON.stringify(await q('select * from private.usage_health'))))
  ok('a database that is not marked as production has no production day, whatever the caller says', first.production === false && (await health()).production === false)
  await q(`insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('production', repeat('a', 64), repeat('b', 64))`)
  await q('delete from private.usage_health')
  ok('... and a day with one preview or local run on the production database is none either', (await check(false)).production === false && (await check(true)).production === true && (await health()).production === false)
  await q('delete from private.usage_health')
  const real = await check()
  const quarter = (await one(`select 1 << (extract(hour from now() at time zone 'utc')::int / 6) b`)).b
  ok('both together are a production day, of which one quarter is shown so far', real.production === true && (await health()).quarters === quarter)

  const broke = async (breaking, mending) => { await db.exec(breaking); const found = await check(); await db.exec(mending); return found.problems.join(',') }
  const found = [
    await broke('alter table public.artists disable trigger artists_count_new', 'alter table public.artists enable trigger artists_count_new'),
    await broke(`update private.usage_limits set upload_mode = 'off'`, `update private.usage_limits set upload_mode = 'watch'`),
    await broke('revoke execute on function public.begin_upload(uuid) from authenticated', 'grant execute on function public.begin_upload(uuid) to authenticated'),
    await broke('alter table private.usage_marks rename to usage_marks_away', 'alter table private.usage_marks_away rename to usage_marks'),
    await broke('alter table private.usage_notes rename to usage_notes_away', 'alter table private.usage_notes_away rename to usage_notes'),
  ]
  ok('the check names a trigger that is off, a limit switched off, uploads closed and a counting that fails', found[0] === 'trigger_off' && found[1] === 'switched_off' && found[2] === 'upload_closed' && /^failed_/.test(found[3]) && /records|uploads|limit|failed_/.test(found[4]), JSON.stringify(found))
  ok('... and one such check makes the day unhealthy for good', (await check()).healthy === true && (await health()).unhealthy === 5)
  await q('delete from private.usage_health')
  await failing(100); const silent = await check(); await mended()
  ok('a counting that fails without a word to the member does not pass the check', silent.healthy === false && ['records', 'artists', 'uploads'].every((name) => silent.problems.includes(name)), JSON.stringify(silent))
  await server(() => q('select public.note_uncounted_upload()'))
  ok('an upload the application could not have counted is noted for the day', (await health()).failures === 1)

  // --- 14 consecutive days ---
  await observed(14)
  ok('14 verified days in a row are 14', (await verified()) === 14)
  await q(`update private.usage_health set quarters = 7 where day = (now() at time zone 'utc')::date - 5`)
  ok('a day with six hours unchecked begins the count again', (await verified()) === 4)
  await observed(20); await q(`delete from private.usage_health where day = (now() at time zone 'utc')::date - 10`)
  ok('so does a missing day', (await verified()) === 9)
  for (const [what, change] of [['an unhealthy check', 'unhealthy = 1'], ['an uncounted save', 'failures = 1'], ['a day that was not production', 'production = false']]) {
    await observed(14); await q(`update private.usage_health set ${change} where day = (now() at time zone 'utc')::date - 1`)
    ok(`so does ${what}`, (await verified()) === 0)
  }
  await observed(14); await server(() => q('select public.note_uncounted_upload()'))
  ok('and a failure today, before the day is over', (await verified()) === 0)
  await observed(14); await q(`update private.usage_limits set records_day = 120`)
  ok('a changed number begins a new observation', (await verified()) === 0); await q(`update private.usage_limits set records_day = 100`)
  await observed(14); await q(`update private.usage_limits set artists_mode = 'off'`); await q(`update private.usage_limits set artists_mode = 'watch'`)
  ok('so does a limit switched off and back', (await verified()) === 0)

  // --- Turning on needs all of it, and nothing does it by itself ---
  const refusal = async (set) => (await failure(() => q(`update private.usage_limits set upload_mode = 'on', records_mode = 'on', artists_mode = 'on', ${set}`)))?.message ?? 'allowed'
  const now = await today()
  await observed(13)
  ok('13 days are not enough', /13 of 14/.test(await refusal(`approved = '${now}'`)))
  await observed(14, false)
  ok('nor is an application that would let an uncounted upload through', /USAGE_LIMITS_ENFORCED/.test(await refusal(`approved = '${now}'`)))
  await observed(14)
  const without = [await refusal('approved = null'), await refusal(`approved = '${await today(-3)}'`), await refusal(`approved = '${await today(2)}'`), await refusal(`approved = '${now}', records_day = 50`)]
  ok('nor 14 days without the approval, with one from before their end, with one from the future, or with another number', without.every((message) => /Nothing was changed/.test(message)), without.join(' | '))
  ok('a new policy cannot begin by refusing', (await failure(() => db.exec(`begin; delete from private.usage_limits; insert into private.usage_limits (upload_mode, approved) values ('on', current_date); commit`)))?.code === '23514')
  await check(true, true)
  ok('with every condition met the check still only observes', JSON.stringify(await one('select upload_mode, records_mode, artists_mode, approved from private.usage_limits')) === JSON.stringify({ upload_mode: 'watch', records_mode: 'watch', artists_mode: 'watch', approved: null }))
  const writers = (await q(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and prosrc ~* '(update|insert into)\s+private\.usage_limits'`)).map((f) => f.proname)
  ok('no function of the database writes the policy', writers.length === 0, writers.join(', '))

  // --- On, after the approval ---
  await mode('on', now)
  ok('on: what was over while the limit observed does not count against the member, and the full hour does', (await upload(BEN)) > 0)
  await age(BEN, '61 minutes')
  ok('... an hour later the member uploads again', (await upload(BEN)) === 0)
  const refused = []
  for (let n = 0; n < 62; n++) refused.push(await upload(EVE))
  ok('on: 60 uploads in an hour, then the seconds to wait', refused.slice(0, 60).every((wait) => wait === 0) && refused.slice(60).every((wait) => wait > 3500 && wait <= 3600), JSON.stringify(refused.slice(58)))
  ok('... and a refused upload takes no place', (await used(EVE, 'upload')) === 60)
  await venues(EVE, 1, 99)
  const two = await failure(() => venues(EVE, 100, 101))
  ok('on: a statement that goes over is refused as a whole, with 429 and the seconds to wait', two?.code === 'PT429' && two?.hint === 'usage_limit' && Number(two?.detail) > 86000 &&
    (await one(`select count(*)::int n from public.venues where name in ('Hall 04100', 'Hall 04101')`)).n === 0, `${two?.code} ${two?.detail}`)
  ok('... the last place is still there, through a function too', (await failure(() => show(EVE, 'The hundredth'))) === null && (await failure(() => show(EVE, 'One too many')))?.code === 'PT429')
  await member(EVE, () => q(`delete from public.venues where name like 'Hall 04%'`)).catch(() => {})
  ok('... deleting gives no place back', (await failure(() => venues(EVE, 200, 200)))?.code === 'PT429')
  ok('on: an administrator still adds without a limit', (await failure(() => venues(ADA, 200, 400))) === null && (await upload(ADA)) === 0)
  await age(EVE, '24 hours 1 minute')
  ok('on: a day later the member adds again, and the old marks are gone', (await failure(() => venues(EVE, 300, 300))) === null && (await used(EVE, 'records')) === 1)
  // When counting fails once a limit is on: one more try, then a refusal for the moment. Neither counts twice.
  const had = { records: await used(EVE, 'records'), upload: await used(EVE, 'upload') }
  await failing(1)
  ok('on: a counting that fails once is tried again, the save goes through and counts once', (await failure(() => venues(EVE, 310, 311))) === null && (await used(EVE, 'records')) === had.records + 2)
  await failing(1)
  ok('... an upload too', (await upload(EVE)) === 0 && (await used(EVE, 'upload')) === had.upload + 1)
  await failing(2)
  const twice = await failure(() => venues(EVE, 320, 321))
  ok('on: when it fails twice the save is refused for the moment, with 503 and words for the member', twice?.code === 'PT503' && twice?.hint === 'usage_not_counted' && /Try again in a moment/.test(twice?.message) &&
    (await one(`select count(*)::int n from public.venues where name in ('Hall 04320', 'Hall 04321')`)).n === 0 && (await used(EVE, 'records')) === had.records + 2, twice?.message)
  await failing(2)
  ok('... the upload too', (await failure(() => upload(EVE)))?.code === 'PT503' && (await used(EVE, 'upload')) === had.upload + 1)
  await failing(100)
  ok('... and an administrator is not affected', (await failure(() => venues(ADA, 500, 501))) === null)
  await mended()
  ok('on: the check still works, and expects a refusal over the limit', (await check(true, true)).healthy === true)
  await q(`update private.usage_limits set records_mode = 'watch'`)
  ok('back to observing, one limit at a time', (await failure(() => venues(EVE, 400, 520))) === null)
  await mode('watch')
  ok('going back uses the approval up and begins a new observation', (await one('select approved from private.usage_limits')).approved === null && (await verified()) === 0)
  await mode('off')
  const still = (await one('select count(*)::int n from private.usage_marks')).n
  await venues(EVE, 600, 600)
  ok('off: nothing is counted', (await one('select count(*)::int n from private.usage_marks')).n === still)

  // --- What stays ---
  await mode('watch'); await upload(GONE)
  await q('delete from auth.users where id = $1', [GONE])
  ok('the marks go with the account', (await used(GONE, 'upload')) === 0)
  await q(`insert into private.usage_notes (day, limit_kind, used, over, first_over) values (current_date - 61, 'upload_day', 300, true, true)`)
  await venues(EVE, 700, 700)
  ok('notes older than 60 days are removed', (await one('select count(*)::int n from private.usage_notes where day < current_date - 60')).n === 0)
}
