// How much each feature is used (MIG-192, FT-0412): the figures are right, also after deleting, importing, joining and restoring; who has a feature and who hides it;
// and nobody but a full administrator gets an answer. The made-up members, the situations and the second count, written in JavaScript apart from the SQL, are those of
// the benchmark that led to the choice (scripts/perf/feature-usage).
import { readFileSync } from 'node:fs'
import { SCENARIOS, answersAfter, same } from '../../../scripts/perf/feature-usage/check.mjs'
import { SOURCES } from '../../../scripts/perf/feature-usage/sources.mjs'
import { dbSession } from '../../helpers/database/db-session.mjs'

const READ = 'public.admin_feature_usage()'

/** The answer in the form of the second count: [members, records] for each period, and the months where a date says when something was made. */
function plain(figure, dated) {
  const pair = ([members, records]) => [members, records], [members, records] = figure.all
  return { members, records, months: dated === 'created' ? figure.months : null, recent: dated === 'none' ? null : { 30: pair(figure[30]), 90: pair(figure[90]), 365: pair(figure[365]) } }
}

export async function featureUsageChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  await db.exec(readFileSync(new URL('../../../scripts/perf/feature-usage/seed.sql', import.meta.url), 'utf8').replaceAll('__N__', '1'))
  const json = { json: async (sql) => (await db.exec(sql)).flatMap(({ rows }) => rows.map((row) => Object.values(row)[0])) }
  const people = (await q('select id, k from bench.members order by k limit 6')).map(({ id }) => id), [ADMIN, DELEGATE, MIA, , , LATER] = people
  const usage = async () => (await member(ADMIN, () => one(`select ${READ} r`))).r
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r)) } catch (e) { await db.exec('rollback; reset role').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }

  for (const each of SCENARIOS.filter(({ sql = '' }) => !sql.includes('bench.rebuild'))) {
    await step(`${each.name}: every figure equals the second count`, async () => {
      const { want, answers: { usage: got } } = await answersAfter(json, each, { usage: READ })
      const wrong = SOURCES.filter(({ key, dated }) => !same(plain(got.figures[key], dated), { ...want.figures[key], months: dated === 'created' ? want.figures[key].months : null })).map(({ key }) => key)
      if (got.members !== want.audience.members || !same(got.hidden, want.audience.hidden)) wrong.push('who has it')
      return wrong.length === 0 || wrong
    })
  }

  await step('the answer has every figure of the list and none besides; a date that is only the last change gives no course, no date gives no period', async () => {
    const { figures } = await usage()
    const wrong = SOURCES.filter(({ key, dated }) => figures[key]?.dated !== dated || ('months' in figures[key]) !== (dated === 'created') || ('30' in figures[key]) !== (dated !== 'none')).map(({ key }) => key)
    return (wrong.length === 0 && Object.keys(figures).length === SOURCES.length) || { wrong, keys: Object.keys(figures) }
  })
  await step('nobody has used it: exact zeros, in every period', async () => {
    await db.exec('begin; delete from public.merch_items')
    const { merch } = (await usage()).figures
    await db.exec('rollback')
    return same(merch, { dated: 'created', all: [0, 0, 0], 30: [0, 0, 0], 90: [0, 0, 0], 365: [0, 0, 0], months: {}, old: 0 }) || merch
  })
  await step('who has a feature is what each member is really given, also through what it belongs to; members who used it and have it no more are told apart', async () => {
    const set = async (feature, audience, who = []) => {
      await db.query('update private.feature_settings set audience = $2 where feature = $1', [feature, audience])
      await db.query('delete from private.feature_access where feature = $1', [feature])
      for (const id of who) await db.query('insert into private.feature_access (feature, user_id) values ($1, $2)', [feature, id])
    }
    await db.exec('begin')
    const problems = []
    const compare = async (what) => {
      const { features, figures, members } = await usage()
      for (const { feature, n } of await q('select f.feature, count(p.id) filter (where private.account_is_active(p.id) and private.member_has_feature(f.feature, p.id))::int as n from private.feature_settings f cross join public.profiles p group by 1')) {
        if (features[feature]?.have !== n) problems.push(`${what}: ${feature} ${features[feature]?.have} instead of ${n}`)
      }
      const { n } = await one("select count(distinct user_id)::int as n from public.journal_cards c where private.account_is_active(c.user_id) and private.member_has_feature('journal', c.user_id)")
      if (figures.journal_cards.all[2] !== n) problems.push(`${what}: ${figures.journal_cards.all} but ${n} still have it`)
      return { features, figures, members }
    }
    await db.query('delete from public.journal_cards where user_id <> $1', [MIA])
    await db.query('update public.journal_cards set user_id = $1 where id in (select id from public.journal_cards order by id limit 1)', [LATER])
    await set('studio', 'everyone'); await set('journal', 'everyone')
    const all = await compare('for everyone')
    await set('journal', 'selected', [LATER, MIA])
    const some = await compare('two selected')
    await set('studio', 'selected', [LATER])
    const part = await compare('one of them has Studio')
    await set('studio', 'nobody')
    const off = await compare('Studio off')
    await db.exec('rollback')
    if (all.features.journal.have !== all.members || some.features.journal.have !== 2 || part.features.journal.have !== 1 || !same(off.features.journal, { audience: 'nobody', have: 0 })) problems.push('audience')
    if (!same(all.figures.journal_cards.all.slice(0, 2), off.figures.journal_cards.all.slice(0, 2)) || off.figures.journal_cards.all[2] !== 0) problems.push('records of a feature that is off are still counted, but nobody has it')
    return problems.length === 0 || problems
  })
  await step('records that carry a name of the first version are told, and only those', async () => {
    await db.exec('begin')
    await db.query("insert into public.merch_items (user_id, legacy_user_name, artist_name, name, category, quantity, currency) values ($1, 'Old Mia', 'A', 'One', 'shirt', 1, 'USD')", [MIA])
    const { merch, goals } = (await usage()).figures, before = (await one('select count(*)::int as n from public.merch_items where legacy_user_name is not null and user_id is not null and private.account_is_active(user_id)')).n
    await db.exec('rollback')
    return (merch.old === before && merch.old > 0 && goals.old === 0) || { merch, before }
  })

  await step('a member, a delegated administrator with every permission, a suspended administrator, a visitor, the server’s key and nobody are refused', async () => {
    await db.query('insert into private.admin_permissions (user_id, permission) select $1::uuid, x from unnest(private.grantable_permissions()) x on conflict do nothing', [DELEGATE])
    await db.query('insert into public.app_admins (user_id) values ($1) on conflict do nothing', [LATER])
    await db.query("insert into private.account_suspensions (user_id, id, reason) values ($1, gen_random_uuid(), 'Synthetic')", [LATER])
    const got = []
    for (const [who, role, user] of [['member', 'authenticated', MIA], ['delegate', 'authenticated', DELEGATE], ['suspended', 'authenticated', LATER], ['nobody', 'authenticated', null], ['visitor', 'anon', null], ['server', 'service_role', null]]) {
      const e = await failure(() => as(role, user, () => q(`select ${READ}`)))
      if (e?.code !== '42501') got.push([who, e?.message ?? 'answered'])
    }
    return got.length === 0 || got
  })
  await step('no answer holds a name, an address, an identifier or a text of a member', async () => {
    const text = JSON.stringify(await usage())
    return !/[0-9a-f]{8}-[0-9a-f]{4}-|@|Synthetic|Member \d/i.test(text) || text.slice(0, 300)
  })
}
