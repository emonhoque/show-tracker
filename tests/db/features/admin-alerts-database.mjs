// Operational alerts to the administrator (MIG-180): who may do what, what is told and when, and what happens when sending fails. Synthetic data only.
// Time passes by moving the stored times back. PGlite is one session, so two servers at once are not shown here.
import { dbSession } from '../../helpers/database/db-session.mjs'

const id = (n) => `7a000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad), MIA = id(1), ICE = id(2)
const RULE = { reports: 3, minutes: 60, cooldown: 60, remind: 1440, forget: 4320, recovery: true }
const NEWS = { reports: 1, minutes: null, cooldown: 30, remind: null, forget: 4320, recovery: false }

export async function adminAlertChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `not true: ${JSON.stringify(r) ?? String(r)}`) }
    catch (e) { await db.exec('rollback; reset role').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADMIN, 'Ada Admin'], [MIA, 'Mia Member'], [ICE, 'Ice Admin']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1), ($2)', [ADMIN, ICE])
  await db.query("update auth.users set banned_until = now() + interval '1 year' where id = $1", [ICE])

  const report = async (subject, kind = 'failing', { rule = RULE, event = null, category = 'scheduled_jobs', facts = {}, on = false } = {}) =>
    (await server(() => one('select public.report_admin_alert($1, $2, $3, $4, $5, $6, $7) r', [category, subject, kind, event, facts, rule, on]))).r
  const news = (event, facts = {}) => report('requests', 'news', { category: 'correction_requests', rule: NEWS, event, facts })
  const claim = async (categories = ['scheduled_jobs', 'correction_requests'], on = []) => (await server(() => one('select public.claim_admin_alert($1, $2) r', [categories, on]))).r
  const finish = async (delivery, status = 'sent', why = null) => (await server(() => one('select public.finish_admin_alert($1, $2, $3, $4) r', [delivery, status, why, status === 'sent' ? 'req-1' : null]))).r
  const turn = async (name, on, who = ADMIN) => (await member(who, () => one('select public.set_admin_alert_switch($1, $2) r', [name, on]))).r
  const status = async (who = ADMIN) => (await member(who, () => one('select public.admin_alert_status() r'))).r
  const later = async (span) => {
    await db.query(`update private.admin_alert_states set first_at = first_at - $1::interval, last_at = last_at - $1::interval, sent_at = sent_at - $1::interval, owed_at = owed_at - $1::interval`, [span])
    await db.query('update private.admin_alert_deliveries set requested_at = requested_at - $1::interval, finished_at = finished_at - $1::interval', [span])
  }
  const empty = () => db.exec('delete from private.admin_alert_states; delete from private.admin_alert_deliveries;')
  const count = async (table) => (await one(`select count(*)::int n from private.${table}`)).n
  const says = (r, ...words) => words.join() === [r.status, r.reason ?? r.stage].filter(Boolean).join() || r

  // ---- Off, and who may turn it on ----
  await step('off after the migration: a report is answered with off and leaves nothing behind', async () => {
    const r = await report('notifications')
    return says(r, 'off', 'channel') === true && await count('admin_alert_states') === 0 && await count('admin_alert_deliveries') === 0
  })
  await step('no role reads or writes the three tables; members, visitors and the server each run only their own functions', async () => {
    const tables = ['admin_alert_switches', 'admin_alert_states', 'admin_alert_deliveries']
    for (const role of ['anon', 'authenticated', 'service_role']) for (const table of tables) for (const what of ['select', 'insert', 'update', 'delete', 'truncate']) {
      if ((await one('select has_table_privilege($1, $2, $3) r', [role, `private.${table}`, what])).r) return `${role} ${what} ${table}`
    }
    const may = async (role) => (await q(`select p.proname from pg_proc p where p.proname ~ 'admin_alert' and has_function_privilege($1, p.oid, 'execute') order by 1`, [role])).map((r) => r.proname).join()
    return await may('anon') === '' && await may('service_role') === 'claim_admin_alert,finish_admin_alert,report_admin_alert'
      && await may('authenticated') === 'admin_alert_status,claim_admin_alert_test,set_admin_alert_switch'
      && (await q(`select relname from pg_class where relname ~ '^admin_alert_(switches|states|deliveries)$' and not relrowsecurity`)).length === 0
      && (await q(`select proname from pg_proc where proname ~ 'admin_alert' and prosecdef and not coalesce(proconfig::text, '') like '%search_path=%'`)).length === 0
  })
  await step('a member, a suspended administrator and nobody are refused by each administrator function, and nothing changes', async () => {
    for (const who of [MIA, ICE, null]) for (const sql of ['select public.admin_alert_status()', "select public.set_admin_alert_switch('pushover', true)", 'select public.claim_admin_alert_test()']) {
      const e = await failure(() => as('authenticated', who, () => q(sql)))
      if (e?.code !== '42501') return `${who} ${sql} ${e?.message}`
    }
    return await count('admin_alert_switches') === 0 && await count('admin_alert_deliveries') === 0
  })
  await step('a switch is turned on once and stands in the audit log with the administrator', async () => {
    const first = await turn('pushover', true), again = await turn('pushover', true)
    const rows = await q("select c.entity_label, c.changes, e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'feature_setting' and c.changes ? 'alerts'")
    return first.status === 'updated' && again.status === 'unchanged' && rows.length === 1 && rows[0].entity_label === 'Pushover alerts' && rows[0].actor_id === ADMIN
      && JSON.stringify(rows[0].changes) === '{"alerts": {"to": true, "from": null}}'.replace(/: /g, ':').replace(/, /g, ',')
  })
  await step('a category has its own switch; without a choice the default of the application counts, and a choice is stronger', async () => {
    const off = await report('notifications'), byDefault = await report('notifications', 'failing', { on: true })
    await turn('scheduled_jobs', false)
    const chosen = await report('notifications', 'failing', { on: true })
    await turn('scheduled_jobs', true)
    return says(off, 'off', 'category') === true && says(byDefault, 'held', 'threshold') === true && says(chosen, 'off', 'category') === true && await count('admin_alert_states') === 0
  })
  await turn('correction_requests', true)

  // ---- Something fails, lasts and ends ----
  await step('the third failure in a row is told, a fourth is not, and the end of it is told once', async () => {
    const [a, b, c] = [await report('notifications'), await report('notifications'), await report('notifications')]
    if (says(a, 'held', 'threshold') !== true || b.status !== 'held' || says(c, 'send', 'alert') !== true || c.reports !== 3) return [a, b, c]
    await finish(c.delivery)
    const d = await report('notifications'), over = await report('notifications', 'over')
    if (says(d, 'held', 'told') !== true || says(over, 'send', 'recovery') !== true) return [d, over]
    await finish(over.delivery)
    return (await report('notifications', 'over')).status === 'nothing'
  })
  await empty()
  await step('a job that seldom runs is told at its second failure once an hour lies between them; two quick ones are not enough', async () => {
    await report('artist-pictures')
    const quick = await report('artist-pictures')
    await later('61 minutes')
    const slow = await report('artist-pictures')
    return says(quick, 'held', 'threshold') === true && says(slow, 'send', 'alert') === true && slow.minutes >= 61
  })
  await empty()
  await step('what recovers before anybody was told ends in silence, and success alone writes nothing', async () => {
    await report('notifications'); await report('notifications')
    const over = await report('notifications', 'over')
    const [state] = await q('select open, owed from private.admin_alert_states')
    await empty()
    const fine = await report('notifications', 'over')
    return over.status === 'nothing' && state.open === false && state.owed === null && fine.status === 'nothing' && await count('admin_alert_states') === 0
  })
  const down = async (subject = 'notifications', rule = RULE) => { for (let i = 0; i < 2; i++) await report(subject, 'failing', { rule }); return report(subject, 'failing', { rule }) }
  await step('failing again right after a recovery waits for the pause, and a category without recoveries says nothing at the end', async () => {
    await finish((await down()).delivery); await finish((await report('notifications', 'over')).delivery)
    const again = await down()
    if (says(again, 'held', 'cooldown') !== true) return again
    await later('61 minutes')
    const then = await claim()
    if (says(then, 'send', 'alert') !== true) return then
    await empty()
    await finish((await down('notifications', { ...RULE, recovery: false })).delivery)
    return (await report('notifications', 'over', { rule: { ...RULE, recovery: false } })).status === 'nothing'
  })
  await empty()
  await step('it is said again after a day, and forgotten when nothing is heard for three', async () => {
    await finish((await down()).delivery)
    await later('23 hours'); const early = await report('notifications')
    await later('1 hour 1 minute'); const day = await report('notifications')
    await finish(day.delivery)
    await later('73 hours'); const fresh = await report('notifications')
    return says(early, 'held', 'told') === true && says(day, 'send', 'reminder') === true && says(fresh, 'held', 'threshold') === true
  })
  await empty()
  await step('a recovery that comes while the first message is on its way is told after it; if that message never went out, neither is', async () => {
    const first = await down()
    const over = await report('notifications', 'over')
    await finish(first.delivery)
    const then = await claim()
    await empty()
    const lost = await down()
    await report('notifications', 'over'); await finish(lost.delivery, 'failed', 'unavailable')
    const silent = await one("select owed, told from private.admin_alert_states")
    return says(over, 'held', 'busy') === true && says(then, 'send', 'recovery') === true && silent.owed === null && silent.told === false
  })
  await empty()
  await step('failing again before the recovery could be said is the same failure, not a new one', async () => {
    await finish((await down()).delivery)
    const over = await report('notifications', 'over')
    await finish(over.delivery, 'failed', 'unavailable')
    return says(await report('notifications'), 'held', 'told')
  })
  await empty()

  // ---- News ----
  await step('one thing reported twice counts once, and what follows within the pause is one message with its number', async () => {
    const first = await news('a', { record: 'venue' }), twice = await news('a', { record: 'venue' })
    await finish(first.delivery)
    const two = await news('b', { record: 'show' }), three = await news('c', { record: 'artist' })
    const early = await claim()
    await later('31 minutes')
    const both = await claim()
    await finish(both.delivery)
    return says(first, 'send', 'alert') === true && first.reports === 1 && first.facts.record === 'venue' && twice.status === 'known' && says(two, 'held', 'cooldown') === true
      && three.status === 'held' && early.status === 'nothing' && both.reports === 2 && (await claim()).status === 'nothing'
  })
  await empty()
  await step('news that comes while a message is on its way waits for the pause after it, and news of a message that failed is counted again', async () => {
    const first = await news('a')
    const during = await news('b')
    await finish(first.delivery)
    const early = await claim()
    await later('31 minutes'); const next = await claim()
    await finish(next.delivery, 'unknown', 'timeout')
    await news('c'); await later('6 minutes')
    const all = await claim()
    return says(during, 'held', 'busy') === true && early.status === 'nothing' && next.reports === 1 && all.reports === 2
  })
  await empty()

  // ---- When sending fails ----
  await step('what did not arrive is tried again after 5, 15, 45 and then every 60 minutes, and is not told twice once it did', async () => {
    let sent = await down()
    for (const wait of [5, 15, 45, 60, 60]) {
      await finish(sent.delivery, 'failed', 'unavailable')
      await later(`${wait - 1} minutes`)
      if ((await claim()).status !== 'nothing') return `before ${wait}`
      await later('1 minute 1 second'); sent = await claim()
      if (sent.status !== 'send') return [wait, sent]
    }
    await finish(sent.delivery)
    return says(await report('notifications'), 'held', 'told')
  })
  await empty()
  await step('a server that stopped in between leaves "may have arrived" after a minute, and the message is owed again; an outcome counts once', async () => {
    const lost = await down()
    await later('61 seconds')
    await report('notifications')
    const [row] = await q('select status, failure from private.admin_alert_deliveries')
    const late = await finish(lost.delivery)
    return row.status === 'unknown' && row.failure === 'interrupted' && late === false && (await q("select 1 from private.admin_alert_states where owed = 'alert'")).length === 1
  })
  await empty()
  await step('after a refusal by the service nothing is tried for an hour, for no subject; a test that arrives ends the pause', async () => {
    const refused = await down()
    await finish(refused.delivery, 'failed', 'rejected')
    const other = await down('artist-pictures'), paused = (await status()).paused_until
    await later('6 minutes'); const still = await claim()
    const test = (await member(ADMIN, () => one('select public.claim_admin_alert_test() r'))).r
    await finish(test.delivery)
    return says(other, 'held', 'paused') === true && typeof paused === 'string' && says(still, 'held', 'paused') === true && (await claim()).status === 'send' && (await status()).paused_until === null
  })
  await empty()
  await step('one at a time, at most 10 attempts an hour and 40 a day, whatever fails; the rest waits and goes later', async () => {
    const answers = []
    for (let i = 0; i < 12; i++) { const r = await down(`job-${i}`); answers.push(r.reason ?? r.status); if (r.status === 'send') await finish(r.delivery) }
    const busy = await (async () => { await later('61 minutes'); const r = await claim(); const second = await claim(); await finish(r.delivery); return second })()
    await db.exec("insert into private.admin_alert_deliveries (category, subject, stage, status, requested_at, finished_at) select 'scheduled_jobs', 'x', 'alert', 'sent', now() - interval '5 hours', now() - interval '5 hours' from generate_series(1, 30)")
    return answers.join() === [...Array(10).fill('send'), 'limit', 'limit'].join() && says(busy, 'held', 'busy') === true && says(await claim(), 'held', 'limit') === true && (await status()).waiting === 1
  })
  await empty()
  await step('turned off, what was waiting is dropped and starts afresh when it is on again', async () => {
    await down()
    await turn('scheduled_jobs', false)
    const gone = await count('admin_alert_states')
    await turn('scheduled_jobs', true)
    const fresh = await report('notifications')
    await turn('pushover', false)
    const off = await claim(), none = await count('admin_alert_states')
    await turn('pushover', true)
    return gone === 0 && says(fresh, 'held', 'threshold') === true && says(off, 'off', 'channel') === true && none === 0
  })
  await empty()

  // ---- The test, the overview, and what is refused ----
  await step('a test works while alerts are off, once a minute for all together, stands in the audit log under who sent it, and counts against no limit', async () => {
    await turn('pushover', false)
    const test = () => member(ADMIN, () => one('select public.claim_admin_alert_test() r')).then((r) => r.r)
    const logged = () => q("select e.actor_id, c.entity_label from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.changes ? 'alert_test'")
    const before = (await logged()).length
    const first = await test(), second = await test()
    const after = await logged()
    if (after.length !== before + 1 || after.some((r) => r.actor_id !== ADMIN || r.entity_label !== 'Pushover alerts')) return after
    await finish(first.delivery); await turn('pushover', true)
    return first.status === 'send' && second.status === 'held' && second.retry_after > 0 && second.retry_after <= 60 && (await down()).status === 'send'
  })
  await step('the overview has switches, outcomes and totals, and neither facts nor a member', async () => {
    const s = await status()
    return Object.keys(s).sort().join() === 'deliveries,last_day,last_sent_at,paused_until,switches,waiting' && s.switches.pushover === true && s.deliveries.length === 2
      && Object.keys(s.deliveries[0]).sort().join() === 'category,failure,finished_at,requested_at,stage,status,subject' && s.last_day.sent === 1
  })
  await step('a report that is not one is refused: the channel itself, an unknown kind, news without a name, a rule without its numbers, names that are free text', async () => {
    const bad = [() => report('x', 'failing', { category: 'pushover', on: true }), () => report('x', 'fine'), () => report('x', 'news'), () => report('x', 'failing', { event: 'a' }), () => report('x', 'failing', { rule: {} }),
      () => report('x', 'failing', { rule: { ...RULE, cooldown: 0 } }), () => report('Mia Member <mia@example.test>'), () => report('x', 'failing', { facts: { text: 'y'.repeat(3000) } })]
    for (const [i, one] of bad.entries()) if (!(await failure(one))) return `accepted ${i}`
    return !!(await failure(() => server(() => q("select public.finish_admin_alert(1, 'sending', null, null)")))) && !!(await failure(() => turn('Not a name', true)))
  })
  await step('attempts older than 60 days go with the next one', async () => {
    await empty()
    await finish((await down('old')).delivery); await later('61 days')
    await down('new')
    return (await q('select subject from private.admin_alert_deliveries')).map((r) => r.subject).join() === 'new'
  })
}
