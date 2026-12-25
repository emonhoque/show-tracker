import { dbSession } from '../../helpers/database/db-session.mjs'
import { LIFECYCLE_CASES } from '../../helpers/fixtures/show-lifecycle-cases.mjs'
// The database decides on its own which day a show belongs to and whether it has started. The same table of cases is
// checked against the application in tests/shows-and-attendance/show-lifecycle.test.mjs, so the two cannot drift apart.

const show = (n) => `5b100000-0000-4000-8000-${String(n).padStart(12, '0')}`

export async function showLifecycleChecks(db, ok) {
  const { q, one } = dbSession(db)
  for (const [index, { name, start, day, past, ahead }] of LIFECYCLE_CASES.entries()) {
    await db.query(`insert into public.shows (id, title, date_time, venue, city, time_local) values ($1, $2, $3, 'The Hall', 'Boston', '20:00')`, [show(index), `Lifecycle ${index}`, start])
    const found = (await one('select private.audit_date($1) as day', [start])).day
    ok(`the show's day, ${name}`, found === day, found)
    const started = []
    for (const now of [ahead, start, past]) {
      started.push((await q("select id from public.search_past_show_ids('', 'all', 'soonest', $1, 0, 100) where id = $2", [now, show(index)])).length === 1)
    }
    ok(`past only after the start, ${name}`, JSON.stringify(started) === '[false,false,true]', JSON.stringify(started))
  }
}
