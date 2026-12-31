// V2.3.6 (DEC-1079): the update keeps who has what. The database of 2.3.5 with every combination of its four switches is brought up to date, and members and
// administrators have what they had, by the questions 2.3.5 asks and by the one 2.3.6 asks. All data is synthetic.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EVERYDAY_FEATURES } from '../../../lib/feature-access.ts'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { ACCESS, seedAccessRoles } from '../../helpers/database/access-roles.mjs'

/** The first migration of 2.3.6. `db` holds every one before it; `later` names the files from it on. */
export const UPDATE_FROM = '20270122000000'
/** The migration that takes the questions of 2.3.5 away again (MIG-183). */
export const UPDATE_TO = '20270125000300'
const SWITCHES = ['explore', 'venue_guides', 'journal', 'studio']

export async function featureUpgradeChecks(db, dir, later, ok) {
  const { q, one, member } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`the update to 2.3.6: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  await seedAccessRoles(db)
  const { admin, member: ada, suspended } = ACCESS
  await db.query('insert into public.member_preferences (user_id) select id from public.profiles on conflict do nothing')
  const update = later.map((file) => readFileSync(join(dir, file), 'utf8').replaceAll('\r\n', '\n').replace(/^(begin|commit);$/gm, ''))
  const own = "table_schema = 'public' and table_type = 'BASE TABLE'"
  const counts = async () => {
    const tables = (await q(`select table_name t from information_schema.tables where ${own} order by 1`)).map((r) => r.t)
    return Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await one(`select count(*)::int n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from public.${t} x`))])))
  }
  /** What the application of 2.3.5 is told: for everyone, and with and without the administrator's preview. */
  const asBefore = (who) => member(who, async () => {
    const enabled = []
    for (const feature of SWITCHES) enabled.push((await one('select public.feature_enabled($1) r', [feature])).r)
    const access = []
    for (const fn of ['venue_guide_access', 'journal_access', 'studio_access']) for (const preview of [false, true]) access.push((await one(`select public.${fn}($1) r`, [preview])).r)
    return { enabled, access }
  })
  const wrong = [], changed = []
  let journalAlone = null
  for (let n = 0; n < 2 ** SWITCHES.length; n++) {
    const on = SWITCHES.filter((_, i) => n & (1 << i))
    // A preview reads both of the Journal's switches, so the one known difference is set apart: the Journal belongs to Studio now (DEC-1076).
    const alone = on.includes('journal') && !on.includes('studio')
    await db.exec('begin')
    try {
      await db.query('delete from private.feature_settings'); for (const feature of on) await db.query('insert into private.feature_settings (feature, enabled) values ($1, true)', [feature])
      const before = [await asBefore(ada), await asBefore(admin), await asBefore(suspended)], had = await counts()
      for (const sql of update) await db.exec(sql)
      const after = [await asBefore(ada), await asBefore(admin), await asBefore(suspended)], has = await counts()
      const states = await member(ada, async () => (await one('select public.my_features() r')).r)
      const expected = Object.fromEntries(Object.keys(states).map((feature) => [feature,
        EVERYDAY_FEATURES.includes(feature) || (['ticket_stubs', 'dream_festivals'].includes(feature) ? on.includes('studio') : feature === 'journal' ? on.includes('journal') && on.includes('studio') : on.includes(feature)) ? 'on' : 'off']))
      if (!same(states, expected)) wrong.push({ on, states })
      if (alone) journalAlone = { before: before[0].access[2], after: after[0].access[2], setting: (await one("select audience a from private.feature_settings where feature = 'journal'")).a }
      else if (!same(before, after)) wrong.push({ on, before, after })
      const others = Object.keys(had).filter((t) => t !== 'audit_events' && !same(had[t], has[t])); if (others.length) changed.push({ on, others })
    } finally { await db.exec('rollback') }
  }
  check('each of the 16 ways the four switches can stand gives members, administrators and suspended members the same as before, and every everyday feature stays', wrong.length === 0, wrong)
  check('the one difference: a Journal that was on without Studio is hidden until Studio is on, and keeps its setting', same(journalAlone, { before: 'on', after: 'off', setting: 'everyone' }), journalAlone)
  check('no row of a member is added, changed or lost', changed.length === 0, changed)
}
