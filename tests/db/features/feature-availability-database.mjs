// V2.3.6 (FT-0407, DEC-1019): who has a feature. Real roles and functions on PostgreSQL; all data is synthetic.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { ACCESS, holdPermissions, ALL_PERMISSIONS, seedAccessRoles } from '../../helpers/database/access-roles.mjs'

export const JOURNAL_CHECKS = ['S1', 'S2', 'S7', 'V4']
/** The Journal cannot be given to anybody while one of its checks is open. `asAdministrator(sql, params)` runs one statement as a full administrator. */
export async function passJournalChecks(asAdministrator) {
  for (const code of JOURNAL_CHECKS) await asAdministrator("select public.record_feature_requirement('journal', $1, true, 'Seen in a test')", [code])
}

export async function featureAvailabilityChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`features: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  await seedAccessRoles(db)
  const { admin, second, member: ada, other: ben, suspended, manager } = ACCESS
  await holdPermissions(db, manager, ALL_PERMISSIONS)
  const call = (who, fn, ...params) => member(who, async () => (await one(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(', ')}) r`, params)).r)
  const revision = async () => (await one('select private.features_revision() r')).r
  /** One change, seen on the newest state, as Access Management sends it. */
  const setTo = async (who, feature, audience, seen) => call(who, 'apply_feature_changes', seen ?? await revision(), [{ feature, audience }])
  const list = async (who, feature, user, on) => call(who, 'apply_feature_changes', await revision(), [{ feature, [on ? 'add' : 'remove']: [user] }])
  const code = async (fn) => { const e = await failure(fn); return e && [e.code, e.hint ?? null] }
  /** What a member is shown while these previews are written for them, whoever they are: only a full administrator may gain anything by it. */
  const shown = async (who, previews = []) => {
    for (const feature of previews) await db.query('insert into private.feature_previews (feature, user_id) values ($1, $2)', [feature, who])
    const r = await call(who, 'my_features')
    await db.query('delete from private.feature_previews where user_id = $1', [who])
    return r
  }
  const mine = async (who, previews = []) => { const r = await shown(who, previews); return ['explore', 'journal', 'studio', 'venue_guides'].map((f) => r[f]).join() }
  /** The parts of Studio: cards, stubs, festivals. */
  const parts = async (who, previews = []) => { const r = await shown(who, previews); return ['journal', 'ticket_stubs', 'dream_festivals'].map((f) => r[f]).join() }
  const row = (feature) => one('select audience, enabled from private.feature_settings where feature = $1', [feature])

  const seeded = await q("select feature, label, audit_id::text, selectable, part_of, audience, enabled, changed_at from private.feature_settings where audit_id < '00000000-0000-4000-8000-000000000107' order by audit_id")
  check('the update turns nothing on: every feature for nobody, the audit log’s ids as before; ticket stubs and festivals are for everyone with Studio, as before', same(seeded.map((r) => [r.feature, r.audit_id.slice(-3), r.selectable, r.audience, r.enabled, r.changed_at, r.part_of]),
    [['explore', '101', false, 'nobody', false, null, null], ['venue_guides', '102', true, 'nobody', false, null, null], ['journal', '103', true, 'nobody', false, null, 'studio'], ['studio', '104', true, 'nobody', false, null, null],
      ['ticket_stubs', '105', true, 'everyone', true, null, 'studio'], ['dream_festivals', '106', true, 'everyone', true, null, 'studio']]), seeded)
  const open = await q("select feature, code, passed_at from private.feature_requirements order by position")
  check('the Journal’s four checks are written as open', same(open.map((r) => [r.feature, r.code, r.passed_at]), JOURNAL_CHECKS.map((c) => ['journal', c, null])), open)
  const rights = await q(`select c.relname, r.rolname, p.privilege from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(privilege) where n.nspname = 'private' and c.relname in ('feature_settings', 'feature_access', 'feature_previews', 'feature_requirements') and has_table_privilege(r.rolname, c.oid, p.privilege)`)
  check('no API role has any right on the four tables', rights.length === 0, rights)

  // Off
  check('off: nobody has anything, an administrator only what they asked to preview, and Explore has no preview', await mine(ada, ['journal', 'studio']) === 'off,off,off,off' && await mine(admin) === 'off,off,off,off'
    && await mine(admin, ['studio', 'explore', 'nonsense']) === 'off,off,preview,off' && await mine(suspended, ['studio']) === 'off,off,off,off')
  const openFor = async (feature) => { const out = []; for (const who of [ada, ben, suspended, manager, admin]) out.push(await member(who, async () => (await one(feature === 'journal' ? 'select private.journal_open() o' : "select public.studio_access(false) = 'on' o")).o)); return out.join() }
  check('off: only an administrator may write to the Journal, to try it', await openFor('journal') === 'false,false,false,false,true')

  // Selected members
  check('selected members need somebody on the list', same(await code(() => setTo(admin, 'studio', 'selected')), ['55000', 'empty']))
  const given = await list(admin, 'studio', ada, true), again = await list(admin, 'studio', ada, true)
  check('a member is put on the list once; it has no effect while the feature is off', given.status === 'updated' && again.status === 'unchanged' && await mine(ada) === 'off,off,off,off')
  await setTo(admin, 'studio', 'selected')
  check('for selected members: who is on the list has it, nobody else, a delegate with every permission neither', await mine(ada) === 'off,off,on,off' && await mine(ben) === 'off,off,off,off' && await mine(manager, ['studio']) === 'off,off,off,off')
  check('and an administrator who is not on it sees it as members do, or as a preview', await mine(admin) === 'off,off,off,off' && await mine(admin, ['studio']) === 'off,off,preview,off')
  check('the version before gives the same answers', await call(ada, 'studio_access', false) === 'on' && await call(ben, 'studio_access', true) === 'off' && await call(admin, 'studio_access', true) === 'preview' && (await row('studio')).enabled === false)
  // What every function that writes to Studio asks; no member may call it by itself.
  const writes = []
  for (const who of [ada, ben, manager, suspended, admin]) writes.push(await as('postgres', who, async () => (await one("select private.feature_open('ticket_stubs') o")).o))
  check('writing follows it', same(writes, [true, false, false, false, true]), writes)
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [ada])
  check('a suspended member on the list has nothing, and cannot be put on another list', await mine(ada) === 'off,off,off,off' && same(await code(() => list(admin, 'journal', ada, true)), ['55000', 'inactive']))
  await db.query('update auth.users set banned_until = null where id = $1', [ada])
  check('it is back with the end of the suspension', await mine(ada) === 'off,off,on,off')

  // Everyone, and back
  const seen = await revision()
  await setTo(admin, 'venue_guides', 'everyone')
  check('an outdated view changes nothing, also when another feature is what changed', same(await code(() => setTo(second, 'studio', 'everyone', seen)), ['PT409', 'stale']) && (await row('studio')).audience === 'selected')
  await setTo(admin, 'venue_guides', 'nobody')
  check('the same state has the same revision', await revision() === seen)
  await setTo(second, 'studio', 'everyone')
  check('for everyone: every active member', await mine(ada) === 'off,off,on,off' && await mine(ben) === 'off,off,on,off' && await mine(suspended) === 'off,off,off,off' && (await row('studio')).enabled === true && await call(ben, 'feature_enabled', 'studio') === true)
  await setTo(admin, 'studio', 'nobody')
  check('for nobody again: gone at once, and the list is kept', await mine(ada) === 'off,off,off,off' && (await one("select count(*)::int n from private.feature_access where feature = 'studio'")).n === 1)

  // Explore
  check('Explore cannot be given to single members, by no function', same(await code(() => setTo(admin, 'explore', 'selected')), ['22023', null]) && same(await code(() => list(admin, 'explore', ada, true)), ['22023', null])
    && (await failure(() => q("update private.feature_settings set audience = 'selected' where feature = 'explore'")))?.code === '23514')

  // The Journal's checks
  const refusals = [await code(() => setTo(admin, 'journal', 'everyone'))]
  await list(admin, 'journal', ada, true)
  refusals.push(await code(() => setTo(admin, 'journal', 'selected')), await code(() => call(admin, 'set_feature_enabled', 'journal', true)))
  check('while a check is open the Journal goes to nobody: not to everyone, not to selected members, not through the older function', refusals.every((r) => same(r, ['55000', 'requirements'])) && (await row('journal')).audience === 'nobody' && await mine(ada) === 'off,off,off,off', refusals)
  check('recording needs a note', same(await code(() => call(admin, 'record_feature_requirement', 'journal', 'S1', true, ' x ')), ['22023', null]) && same(await code(() => call(admin, 'record_feature_requirement', 'journal', 'S9', true, 'A note')), ['22023', null]))
  for (const c of JOURNAL_CHECKS.slice(0, 3)) await call(admin, 'record_feature_requirement', 'journal', c, true, `Seen ${c}`)
  const last = await failure(() => setTo(admin, 'journal', 'everyone'))
  check('three of four are not enough, and the refusal names the open one', last?.hint === 'requirements' && last.message.includes('V4') && !last.message.includes('S1'), last?.message)
  await call(second, 'record_feature_requirement', 'journal', 'V4', true, 'Two days later the photo was gone')
  await setTo(admin, 'journal', 'selected')
  // It is a part of Studio.
  check('with all four passed it can be given, and still nobody has it without Studio', (await row('journal')).audience === 'selected' && await mine(ada) === 'off,off,off,off' && await openFor('journal') === 'false,false,false,false,true')
  check('a part’s preview is seen inside Studio, on or previewed itself', await parts(admin, ['journal']) === 'off,off,off' && await parts(admin, ['journal', 'studio']) === 'preview,preview,preview' && await parts(admin, ['studio']) === 'off,preview,preview')
  await setTo(admin, 'studio', 'everyone')
  check('with Studio: who was chosen has the cards, everybody the stubs and festivals', await mine(ada) === 'off,on,on,off' && await mine(ben) === 'off,off,on,off' && await openFor('journal') === 'true,false,false,false,true' && await parts(ada) === 'on,on,on' && await parts(ben) === 'off,on,on' && await parts(suspended) === 'off,off,off')
  const may = (part) => async (who) => as('postgres', who, async () => (await one('select private.feature_open($1) o', [part])).o)
  const writing = async () => { const out = []; for (const part of ['ticket_stubs', 'dream_festivals']) for (const who of [ada, ben, admin]) out.push(await may(part)(who)); return out.join() }
  await setTo(admin, 'dream_festivals', 'nobody')
  check('one part off leaves the others and Studio as they are, and nothing can be written in it', await parts(ben) === 'off,on,off' && await mine(ben) === 'off,off,on,off' && await writing() === 'true,true,true,false,false,true' && await parts(admin, ['dream_festivals']) === 'off,on,preview')
  await list(admin, 'dream_festivals', ben, true)
  await setTo(admin, 'dream_festivals', 'selected')
  check('a part for selected members', await parts(ben) === 'off,on,on' && await parts(ada) === 'on,on,off')
  await setTo(admin, 'studio', 'selected')
  check('both for selected members: only who is on both lists', await parts(ben) === 'off,off,off' && await parts(ada) === 'on,on,off' && await writing() === 'true,false,true,false,false,true')
  check('for the version before the Journal needs Studio too, and its preview brings it along', await call(ada, 'journal_access', false) === 'on' && await call(ben, 'journal_access', true) === 'off' && await call(admin, 'journal_access', true) === 'preview')
  await setTo(admin, 'dream_festivals', 'everyone')
  await setTo(admin, 'studio', 'nobody')
  check('Studio off takes every part along and leaves their audiences', await parts(ada) === 'off,off,off' && (await row('journal')).audience === 'selected' && (await row('ticket_stubs')).audience === 'everyone' && await writing() === 'false,false,true,false,false,true')
  check('a part of something that is not there is open to nobody', await (async () => {
    await db.query("insert into private.feature_settings (feature, label, audit_id, audience, part_of) values ('lost', 'Lost', gen_random_uuid(), 'everyone', 'nothing')")
    const seen = (await shown(ada, ['lost', 'nothing'])).lost, open = await may('lost')(ada)
    await db.query("delete from private.feature_settings where feature = 'lost'")
    return seen === 'off' && open === false
  })())
  check('a check cannot be taken back while somebody has the feature', same(await code(() => call(admin, 'record_feature_requirement', 'journal', 'S7', false, 'It failed on another phone')), ['55000', 'available']))
  await setTo(admin, 'journal', 'nobody')
  await call(admin, 'record_feature_requirement', 'journal', 'S7', false, 'It failed on another phone')
  check('taken back with a note, it is open again and holds the feature', same(await code(() => setTo(admin, 'journal', 'selected')), ['55000', 'requirements'])
    && same(await one("select passed_at, passed_by, note from private.feature_requirements where code = 'S7'"), { passed_at: null, passed_by: null, note: 'It failed on another phone' }))

  // Who may, the overview, the log
  const denied = []
  for (const who of [ada, manager, suspended]) for (const [fn, ...params] of [['apply_feature_changes', await revision(), [{ feature: 'studio', audience: 'everyone' }]], ['apply_feature_changes', await revision(), [{ feature: 'studio', add: [who] }]], ['record_feature_requirement', 'journal', 'S7', true, 'Trust me'], ['admin_features'], ['set_feature_enabled', 'studio', true]]) {
    const e = await failure(() => call(who, fn, ...params)); if (e?.code !== '42501') denied.push([who, fn, e?.code])
  }
  check('nobody but a full administrator changes or sees it, a delegate with every permission neither', denied.length === 0 && (await row('studio')).audience === 'nobody', denied)
  check('visitors cannot ask at all', (await failure(() => as('anon', null, () => q('select public.my_features()'))))?.code === '42501')
  const all = await call(admin, 'admin_features'), journal = all.features.find((f) => f.feature === 'journal')
  check('the overview has every feature, the list with names, the checks and the number of members', all.features.length === 22 && all.revision === await revision() && journal.part_of === 'studio' && all.features.find((f) => f.feature === 'studio').part_of === null && all.members === 6 && same(journal.selected.map((m) => [m.name, m.active]), [['Access member', true]]) && journal.requirements.map((r) => `${r.code}${r.passed_at ? '+' : '-'}`).join() === 'S1+,S2+,S7-,V4+' && journal.requirements[3].passed_by === 'Access second', all)
  const log = await q("select c.entity_type, c.entity_label, c.entity_detail, c.operation, c.changes, e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type in ('feature_setting', 'feature_access') and c.entity_label <> 'Venue guides' order by c.id")
  check('every change is in the audit log: who has it, whose access, each check with its note', log.length === 19 && same(log[0].changes, { feature: { to: 'Studio' } }) && log[0].entity_label === 'Access member' && log[0].entity_detail === 'Studio' && same(log[1].changes, { audience: { to: 'selected', from: 'nobody' } })
    && same(log[2].changes, { enabled: { to: true, from: false }, audience: { to: 'everyone', from: 'selected' } }) && log[2].actor_id === second && log.at(-1).changes.note.to === 'It failed on another phone', log)

  // "Preview for me" is kept with the administrator's account.
  const previews = async (who) => (await call(who, 'admin_features')).previews.join()
  const before = await revision(), events = async () => (await one('select count(*)::int n from private.audit_events')).n, was = await events()
  const asked = await call(admin, 'apply_feature_changes', before, [{ feature: 'studio', preview: true }, { feature: 'journal', preview: true }])
  check('a preview is there on every session of its administrator, for nobody else, and makes no other draft outdated', asked.status === 'updated' && same([await call(admin, 'my_features'), await call(admin, 'my_features')].map((r) => `${r.studio},${r.journal}`), ['preview,preview', 'preview,preview'])
    && same((await Promise.all([second, ada, manager, suspended].map((who) => call(who, 'my_features')))).map((r) => `${r.studio},${r.journal}`), Array(4).fill('off,off')) && await previews(admin) === 'journal,studio' && await previews(second) === '' && await revision() === before && await events() === was + 1)
  check('asked for again it changes nothing', (await call(admin, 'apply_feature_changes', before, [{ feature: 'studio', preview: true }])).status === 'unchanged' && await events() === was + 1)
  const refused = await code(() => call(admin, 'apply_feature_changes', before, [{ feature: 'venue_guides', preview: true }, { feature: 'explore', preview: true }]))
  const wrong = []
  for (const preview of ['yes', 1, null]) wrong.push((await code(() => call(admin, 'apply_feature_changes', before, [{ feature: 'venue_guides', preview }])))?.[0])
  check('Explore has no preview, a preview is yes or no, and one refusal refuses all', same(refused, ['22023', null]) && wrong.every((c) => c === '22023') && await previews(admin) === 'journal,studio', [refused, wrong])
  check('nobody else can ask for one', (await Promise.all([ada, manager, suspended].map((who) => code(() => call(who, 'apply_feature_changes', before, [{ feature: 'studio', preview: true }]))))).every((c) => c?.[0] === '42501') && (await one('select count(*)::int n from private.feature_previews')).n === 2)
  await call(admin, 'apply_feature_changes', before, [{ feature: 'studio', preview: false }])
  check('without what it is a part of, a part’s preview shows nothing and is kept', same(Object.values(await (async () => { const r = await call(admin, 'my_features'); return { studio: r.studio, journal: r.journal } })()), ['off', 'off']) && await previews(admin) === 'journal')
  await call(admin, 'apply_feature_changes', before, [{ feature: 'studio', preview: true }])
  await call(admin, 'apply_feature_changes', before, [{ feature: 'venue_guides', audience: 'everyone', preview: true }])
  const together = await one("select changes from private.audit_changes where entity_label = 'Venue guides' order by id desc limit 1")
  check('together with an audience it is one line of the audit log', same(['audience', 'enabled', 'preview'].map((field) => together.changes[field]?.to), ['everyone', true, true]) && Object.keys(together.changes).length === 3, together)
  await call(admin, 'apply_feature_changes', await revision(), [{ feature: 'venue_guides', audience: 'nobody', preview: false }])
  // Two features given to one person at once, and one given while another is taken.
  await call(admin, 'apply_feature_changes', await revision(), [{ feature: 'recap', add: [manager] }, { feature: 'merch', add: [manager] }])
  await call(admin, 'apply_feature_changes', await revision(), [{ feature: 'recap', remove: [manager] }, { feature: 'goals', add: [manager] }])
  const lines = await q("select operation, entity_detail, changes from private.audit_changes where entity_type = 'feature_access' and entity_id = $1 order by id", [manager])
  check('several features of one member in one save are one line that names them', lines.length === 2 && lines[0].operation === 'created' && same(lines[0].changes, { feature: { to: 'Merch, Recap' } }) && lines[1].operation === 'updated' && same(lines[1].changes, { feature: { to: 'Goals', from: 'Recap' } }), lines)
  await call(admin, 'apply_feature_changes', await revision(), [{ feature: 'merch', remove: [manager] }, { feature: 'goals', remove: [manager] }])

  // Accounts
  await list(admin, 'studio', ben, true)
  const remove = async (user) => { const plan = await call(admin, 'admin_member_removal_preview', user); await call(admin, 'admin_remove_member', user, plan.confirm_with, plan.digest); return plan }
  const plan = await call(admin, 'admin_member_removal_preview', ben)
  check('the plan of a removal names it', plan.also_removed?.feature_access === 2, plan)
  await call(second, 'apply_feature_changes', await revision(), [{ feature: 'studio', preview: true }])
  const previewed = (await call(second, 'my_features')).studio
  await db.query('delete from public.app_admins where user_id = $1', [second])
  const without = (await call(second, 'my_features')).studio, rowsLeft = (await one('select count(*)::int n from private.feature_previews where user_id = $1', [second])).n
  await db.query('insert into public.app_admins (user_id) values ($1)', [second])
  const again2 = (await call(second, 'my_features')).studio, others = await previews(admin)
  await db.query('delete from public.app_admins where user_id = $1', [second])
  check('a preview ends with the administrator’s role at once, does not come back with it, and touches nobody else’s', same([previewed, without, rowsLeft, again2, others], ['preview', 'off', 0, 'off', 'journal,studio']), [previewed, without, rowsLeft, again2, others])
  await remove(second)
  check('a removed administrator leaves what they gave and recorded, without a name', same(await one("select passed_at is not null as passed, passed_by from private.feature_requirements where code = 'V4'"), { passed: true, passed_by: null }))
  await remove(ben)
  check('only the table emptied with it refers to the register of features, or a backup could not be restored', (await one("select string_agg(conrelid::regclass::text, ',') t from pg_constraint where contype = 'f' and confrelid = 'private.feature_settings'::regclass")).t === 'private.feature_requirements')
  check('access goes with the account', (await one('select count(*)::int n from private.feature_access where user_id = $1', [ben])).n === 0)
}
