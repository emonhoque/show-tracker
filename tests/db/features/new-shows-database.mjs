import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0403 (MIG-131): which new shows the notification job announces, and to whom. Synthetic data only. The rules under test: once per show, after
// it has settled; everything added in one go together; never to who added it, answered it or was told by their bucket list; never a past, recycled,
// old or earlier show; and an edit announces nothing.

const ADA = 'fe403000-0000-4000-8000-000000000001'
const BEN = 'fe403000-0000-4000-8000-000000000002'
const CAL = 'fe403000-0000-4000-8000-000000000003'
const NOW = Date.parse('2030-05-01T12:00:00Z')
const at = (minutes) => new Date(NOW + minutes * 60_000)
const id = (n) => `fe403100-0000-4000-8000-${String(n).padStart(12, '0')}`

export async function newShowChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.message) } }
  const due = (minutes) => as('service_role', null, () => q('select * from public.notification_new_shows(p_now => $1)', [at(minutes)]))
  const titles = (rows) => rows.map((r) => r.title).join()
  /** A show added by `who` (null: trusted server code), `added` minutes after the start of the check, `starts` days later. */
  const add = async (n, title, added, { who = ADA, starts = 30 } = {}) => {
    const insert = () => q(`insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, $2, $3, '20:00', 'Hall', 'Boston')`, [id(n), title, at(added + starts * 1440)])
    // Who adds it is read from the session at insert; the columns a member may write are other checks' business.
    await q("select set_config('request.jwt.claim.sub', $1, false)", [who ?? ''])
    try { await insert() } finally { await q("select set_config('request.jwt.claim.sub', '', false)") }
    await q('update public.shows set created_at = $2 where id = $1', [id(n), at(added)])
  }

  await seedMembers(db, [{ id: ADA, email: 'ft403-0@example.test', name: 'Ada New' }, { id: BEN, email: 'ft403-1@example.test', name: 'Ben New' }, { id: CAL, email: 'ft403-2@example.test', name: 'Cal New' }], [ADA])
  await q('delete from public.shows')

  await step('a show is announced when it is 15 minutes old, to every active member but the one who added it', async () => {
    await add(1, 'First', 0)
    const early = await due(14), rows = await due(15)
    return (early.length === 0 && rows.length === 1 && rows[0].show_id === id(1) && rows[0].venue === 'Hall' && rows[0].city === 'Boston' && rows[0].user_ids.join() === [BEN, CAL].join()) || JSON.stringify({ early, rows })
  })
  await step('the next runs repeat the same announcement for 15 minutes, so a run that stopped is repaired; then never again', async () => {
    const again = await due(25), later = await due(30)
    return (again.length === 1 && +again[0].batch === +at(15) && later.length === 0) || JSON.stringify({ again, later })
  })
  await step('an edit, another date, the recycling bin and back announce nothing', async () => {
    await q(`update public.shows set title = 'First, moved', date_time = $2 where id = $1`, [id(1), at(60 * 24 * 60)])
    await q('update public.shows set recycled_at = now() where id = $1', [id(1)])
    await q('update public.shows set recycled_at = null where id = $1', [id(1)])
    return (await due(60)).length === 0
  })
  await step('an import of 20 shows, over more than one run, is one announcement', async () => {
    for (let n = 0; n < 20; n += 1) await add(100 + n, `Import ${n}`, 100 + n * 0.5)
    const during = [await due(105), await due(115), await due(120)]
    const rows = await due(125)
    return (during.every((r) => r.length === 0) && rows.length === 20 && new Set(rows.map((r) => +r.batch)).size === 1 && rows.every((r) => !r.user_ids.includes(ADA))) || JSON.stringify([during.map((r) => r.length), rows.length])
  })
  await step('shows that keep coming are announced after two hours, without the ones still settling', async () => {
    for (let n = 0; n < 13; n += 1) await add(200 + n, `Evening ${n}`, 200 + n * 10)
    const before = await due(319), rows = await due(320)
    const rest = (await due(340)).filter((r) => +r.batch === +at(340))
    return (before.length === 0 && rows.length === 11 && rest.length === 2) || JSON.stringify([before.length, rows.length, rest.length])
  })
  await step('past, recycled and long-added shows are not announced, and do not hold back another', async () => {
    await add(300, 'Past', 400, { starts: -10 })
    await add(301, 'Recycled', 400); await q('update public.shows set recycled_at = now() where id = $1', [id(301)])
    await add(302, 'Long ago', 400 - 1500)
    await add(303, 'Fine', 390)
    return titles(await due(405)) === 'Fine' || titles(await due(405))
  })
  await step('nobody who answered it, in any way, or was told that an artist on their bucket list plays it', async () => {
    await add(400, 'Answered', 500, { who: null })
    await member(BEN, () => q(`select * from public.set_my_rsvp($1, 'not_going')`, [id(400)]))
    const artist = (await one(`insert into public.artists (artist_name, is_active) values ('Listed', false) returning id`)).id
    await q(`insert into public.notifications (user_id, category, kind, title, url, reason, dedup_key) values ($1, 'bucket_list', 'bucket_list.artist_announced', 'x', '/shows/x', 'x', $2)`, [CAL, `bucket-list:${CAL}:${artist}:${id(400)}`])
    const rows = await due(515)
    return (rows.length === 1 && rows[0].user_ids.join() === ADA) || JSON.stringify(rows)
  })
  await step('a frozen account is told nothing', async () => {
    await q(`update auth.users set banned_until = now() + interval '1 day' where id = $1`, [CAL])
    await add(500, 'Frozen', 600)
    const rows = await due(615)
    await q(`update auth.users set banned_until = null where id = $1`, [CAL])
    return rows[0]?.user_ids.join() === BEN || JSON.stringify(rows)
  })
  await step('deleting a show takes its record along', async () => {
    await q('delete from public.shows where id = $1', [id(500)])
    return (await q('select 1 from private.new_show_notices where show_id = $1', [id(500)])).length === 0
  })
  await step('only the service role calls it, with a time, and no role reads the record', async () => {
    const codes = [
      (await failure(() => member(ADA, () => q('select * from public.notification_new_shows(now())'))))?.code,
      (await failure(() => as('anon', null, () => q('select * from public.notification_new_shows(now())'))))?.code,
      (await failure(() => as('service_role', null, () => q('select 1 from private.new_show_notices'))))?.code,
      (await failure(() => as('service_role', null, () => q('select * from public.notification_new_shows(null)'))))?.code]
    return codes.join() === '42501,42501,42501,22023' || codes.join()
  })
}

/** On a database with shows, right after the migration: none of them is new. */
export async function earlierShowChecks(db, ok) {
  const { q, as } = dbSession(db)
  const shows = Number((await q('select count(*)::int c from public.shows'))[0].c)
  const rows = await as('service_role', null, () => q('select * from public.notification_new_shows(now())'))
  const marked = Number((await q('select count(*)::int c from private.new_show_notices where announced_at is null'))[0].c)
  ok('shows from before the feature are recorded and never announced (FT-0403)', shows > 0 && marked === shows && rows.length === 0, JSON.stringify({ shows, marked, rows: rows.length }))
}
