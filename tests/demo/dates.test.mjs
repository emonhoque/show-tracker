// The demo's rolling weekly dates (demo.shift_dates): whole-day moves on the community's calendar, so shows keep their
// local start time on both sides of a daylight-saving change, and the function's time zone does not leak into the
// visitor's request.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDemoDatabase } from '../../demo/database.mjs'
import { SHOWS } from '../../demo/seed.mjs'

test('shifting across daylight-saving changes keeps every show at its local start time', async () => {
  const { db } = await buildDemoDatabase({ today: '2026-12-13' })
  try {
    const zoneBefore = (await db.query('show timezone')).rows[0].TimeZone
    // Each show on the clock of its own venue: Tucson has no daylight-saving time, and Europe changes on other days than New York.
    const wrongLocalTime = async () => (await db.query(`select count(*)::int as n from public.shows s left join public.venues v on v.id = s.venue_id
      where to_char(s.date_time at time zone coalesce(v.time_zone, 'America/New_York'), 'HH24:MI') <> s.time_local`)).rows[0].n
    assert.ok((await db.query(`select count(distinct time_zone)::int as n from public.venues`)).rows[0].n >= 8, 'the seed has venues in many time zones')
    assert.equal(await wrongLocalTime(), 0)
    // Thirteen weeks at a time crosses the March and November changes in both directions.
    for (const days of [91, 91, 91, 91, -182]) {
      await db.query('select demo.shift_dates($1)', [days])
      assert.equal(await wrongLocalTime(), 0, `after shifting ${days} days`)
    }
    assert.equal((await db.query('show timezone')).rows[0].TimeZone, zoneBefore)
  } finally {
    await db.close()
  }
})

// Everything the database stamps with the clock (audit events, the registration mode, a row's updated_at) is stamped while the snapshot is built.
// Once a page of the demo said "Last modified" with a date a week ahead: those stamps had moved with the calendar.
test('nothing in the snapshot claims to have been written after its anchor day', async () => {
  const { db, anchorDay } = await buildDemoDatabase({ today: '2027-02-10' })
  try {
    assert.equal(anchorDay, '2027-02-07')
    const { rows: columns } = await db.query(`select n.nspname as s, c.relname as t, a.attname as c from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.atttypid = 'timestamptz'::regtype and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname = 'users'))
        and a.attname in ('created_at', 'updated_at', 'occurred_at', 'set_at', 'changed_at', 'last_sign_in_at', 'claimed_at', 'sent_at', 'used_at', 'revoked_at')`)
    assert.ok(columns.length > 40)
    for (const { s, t, c } of columns) {
      const { rows } = await db.query(`select count(*)::int as n from "${s}"."${t}" where "${c}" > ($1::date + 1)::timestamp at time zone 'America/New_York'`, [anchorDay])
      assert.equal(rows[0].n, 0, `${s}.${t}.${c}`)
    }
  } finally {
    await db.close()
  }
})

test('a timetable moves with its show on the venue\'s clock', async () => {
  const { db } = await buildDemoDatabase({ today: '2026-12-13' })
  try {
    // Hours between the show's start and each entry: the same after every move, also across a clock change abroad.
    const gaps = async () => (await db.query(`select i.id, extract(epoch from i.starts_at - s.date_time)::int as gap from public.show_schedule_items i join public.shows s on s.id = i.show_id order by i.id`)).rows
    const before = await gaps()
    assert.ok(before.length > 20)
    for (const days of [91, 91, 91, 91, -182]) await db.query('select demo.shift_dates($1)', [days])
    assert.deepEqual(await gaps(), before)
  } finally {
    await db.close()
  }
})

test('calendar-year goals and yearly awards follow the calendar into a new year', async () => {
  const { db } = await buildDemoDatabase({ today: '2026-12-13' })
  try {
    const goals = async () => (await db.query(`select distinct extract(year from period_start)::int as y, to_char(period_start, 'MM-DD') as a, to_char(period_end, 'MM-DD') as b from public.member_goals where period_kind = 'year' order by 1`)).rows
    assert.deepEqual(await goals(), [{ y: 2025, a: '01-01', b: '12-31' }, { y: 2026, a: '01-01', b: '12-31' }])
    // A yearly award in two consecutive years, one more in each of two years that end up as one, and a lifetime award.
    const user = (await db.query(`select id from public.profiles where username = 'jordan'`)).rows[0].id
    const award = (key, year, on) => db.query(`insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) values ($1, $2, $3, now(), jsonb_build_object('v', 1, 'achievedOn', $4::text))`, [user, key, year, on])
    await award('test_yearly', 2025, '2025-11-20')
    await award('test_yearly', 2026, '2026-11-20')
    await award('test_merging', 2025, '2025-12-20')
    await award('test_merging', 2026, '2026-01-10')
    await award('test_lifetime', null, '2026-12-01')
    await db.query('select demo.shift_dates(56)')
    assert.deepEqual(await goals(), [{ y: 2026, a: '01-01', b: '12-31' }, { y: 2027, a: '01-01', b: '12-31' }])
    const awards = (await db.query(`select badge_key as k, scope_year as y, metadata ->> 'achievedOn' as d from public.user_badges where badge_key like 'test_%' order by 1, 2`)).rows
    assert.deepEqual(awards, [
      { k: 'test_lifetime', y: null, d: '2027-01-26' },
      { k: 'test_merging', y: 2026, d: '2026-03-07' },
      { k: 'test_yearly', y: 2026, d: '2026-01-15' }, { k: 'test_yearly', y: 2027, d: '2027-01-15' },
    ])
  } finally {
    await db.close()
  }
})

// The shows of the current week are what opens Concert Day and Festival Mode for a visitor (both accounts are Going), so they may
// not drift off their days, and the festival stays a festival: three days at most.
test('every week has its concerts and a three-day festival, and nothing in the seed starts between them unnoticed', async () => {
  const week = SHOWS.filter(([, , offset]) => offset >= 0 && offset <= 6)
  assert.deepEqual(week.map(([, , offset]) => offset), [0, 2, 4, 5, 6])
  assert.deepEqual(week.filter((show) => show[7] === 'lights').map(([, title]) => title.split(': ')[1]), ['Thursday', 'Friday', 'Saturday'])
  const { db } = await buildDemoDatabase({ today: '2027-02-10' })
  try {
    const { rows } = await db.query(`select to_char(s.date_time at time zone 'America/New_York', 'Dy') as day, s.title, count(r.id)::int as going
      from public.shows s left join public.rsvps r on r.show_id = s.id and r.status = 'going' and r.user_id in (select id from public.profiles where username in ('jordan', 'avery'))
      where s.date_time >= timestamptz '2027-02-07 00:00 America/New_York' and s.date_time < timestamptz '2027-02-14 00:00 America/New_York' group by s.id order by s.date_time`)
    assert.deepEqual(rows.map((row) => [row.day, row.going]), [['Sun', 2], ['Tue', 2], ['Thu', 2], ['Fri', 2], ['Sat', 2]])
    // A title that names a weekday falls on it, everywhere in the seed.
    const wrong = await db.query(`select s.title from public.shows s left join public.venues v on v.id = s.venue_id
      where s.title ~ ': (Thursday|Friday|Saturday|Sunday)$' and trim(to_char(s.date_time at time zone coalesce(v.time_zone, 'America/New_York'), 'Day')) <> split_part(s.title, ': ', 2)`)
    assert.deepEqual(wrong.rows, [])
  } finally {
    await db.close()
  }
})
