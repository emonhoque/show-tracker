// The demo's rolling weekly dates (demo.shift_dates): whole-day moves on the community's calendar, so shows keep their
// local start time on both sides of a daylight-saving change, and the function's time zone does not leak into the
// visitor's request.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDemoDatabase } from '../../demo/database.mjs'

test('shifting across daylight-saving changes keeps every show at its local start time', async () => {
  const { db } = await buildDemoDatabase({ today: '2026-12-13' })
  try {
    const zoneBefore = (await db.query('show timezone')).rows[0].TimeZone
    const wrongLocalTime = async () => (await db.query(`select count(*)::int as n from public.shows
      where to_char(date_time at time zone 'America/New_York', 'HH24:MI') <> time_local`)).rows[0].n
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
