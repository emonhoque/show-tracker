import { dbSession } from '../../helpers/database/db-session.mjs'
// MIG-163: how much a member adds is counted for the member of the session, whichever way it came. While a limit observes it refuses nothing, not even when the
// counting itself fails; it refuses only once it is on, which needs the day of the owner's approval. Synthetic data only.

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

  const upload = (user) => member(user, async () => (await one('select public.begin_upload() w')).w)
  const venues = (user, from, to) => member(user, () => q(`insert into public.venues (name, city) select 'Hall ' || $1::text || n, 'Boston' from generate_series($2::int, $3::int) n`, [user.slice(-2), from, to]))
  const artists = (user, from, to) => member(user, () => q(`insert into public.artists (artist_name, is_active) select 'Act ' || $1::text || n, false from generate_series($2::int, $3::int) n`, [user.slice(-2), from, to]))
  const show = (user, title) => member(user, () => one('select public.save_show(null, $1, null, null) r',
    [JSON.stringify({ title, date_time: '2027-06-01T00:00:00Z', time_local: '20:00', venue: 'Hall', city: 'Boston' })]))
  const used = async (user, kind) => (await one('select coalesce(sum(amount), 0)::int n from private.usage_marks where user_id = $1 and kind = $2', [user, kind])).n
  const notes = (kind) => one('select coalesce(max(used), 0)::int highest, count(*) filter (where over)::int as over, count(*) filter (where first_over)::int members from private.usage_notes where limit_kind = $1', [kind])
  const mode = (value, approved = null) => q('update private.usage_limits set upload_mode = $1, records_mode = $1, artists_mode = $1, approved = $2', [value, approved])
  const age = (user, span) => q('update private.usage_marks set made_at = made_at - $2::interval where user_id = $1', [user, span])

  // --- The policy as approved ---
  ok('usage: the limits are the approved ones, and all of them only observe',
    JSON.stringify(await one('select upload_hour, upload_day, records_day, artists_day, upload_mode, records_mode, artists_mode, approved from private.usage_limits')) ===
      JSON.stringify({ upload_hour: 60, upload_day: 200, records_day: 100, artists_day: 300, upload_mode: 'watch', records_mode: 'watch', artists_mode: 'watch', approved: null }))
  ok('usage: a limit cannot be turned on without the day of its approval', (await failure(() => mode('on')))?.code === '23514')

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
    `select private.count_use('upload', -100)`, 'select private.counted_member()']) {
    for (const run of [(fn) => member(BEN, fn), (fn) => member(ADA, fn), (fn) => as('anon', null, fn), (fn) => server(fn)]) codes.push((await failure(() => run(() => q(attempt))))?.code ?? `allowed: ${attempt}`)
  }
  ok('no role reads or writes a counter, a limit or a note, or calls the counting: member, administrator, anonymous and server', codes.every((code) => code === '42501'), codes.filter((code) => code !== '42501').join(', '))
  ok('begin_upload answers members alone', (await failure(() => as('anon', null, () => q('select public.begin_upload()'))))?.code === '42501' && (await failure(() => server(() => q('select public.begin_upload()'))))?.code === '42501')
  ok('begin_upload takes no argument, so there is nobody to name', (await one(`select pronargs::int n from pg_proc where proname = 'begin_upload'`)).n === 0)
  const row = JSON.stringify(await q('select * from private.usage_notes'))
  ok('a note names no member', ![BEN, CAL, DEE].some((user) => row.includes(user)) && !Object.keys((await q('select * from private.usage_notes limit 1'))[0]).some((key) => /user|member|by/.test(key)))

  // --- On, after the approval ---
  await mode('on', '2027-02-01')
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
  await q(`update private.usage_limits set records_mode = 'watch'`)
  ok('back to observing, one limit at a time', (await failure(() => venues(EVE, 400, 520))) === null)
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
