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
  const code = async (fn) => { const e = await failure(fn); return e && [e.code, e.hint ?? null] }
  const mine = async (who, previews = []) => { const r = await call(who, 'my_features', previews); return ['explore', 'journal', 'studio', 'venue_guides'].map((f) => r[f]).join() }
  /** The parts of Studio: cards, stubs, festivals. */
  const parts = async (who, previews = []) => { const r = await call(who, 'my_features', previews); return ['journal', 'ticket_stubs', 'dream_festivals'].map((f) => r[f]).join() }
  const row = (feature) => one('select audience, enabled from private.feature_settings where feature = $1', [feature])

  const seeded = await q('select feature, label, audit_id::text, selectable, part_of, audience, enabled, changed_at from private.feature_settings order by audit_id')
  check('the update turns nothing on: every feature for nobody, the audit log’s ids as before; ticket stubs and festivals are for everyone with Studio, as before', same(seeded.map((r) => [r.feature, r.audit_id.slice(-3), r.selectable, r.audience, r.enabled, r.changed_at, r.part_of]),
    [['explore', '101', false, 'nobody', false, null, null], ['venue_guides', '102', true, 'nobody', false, null, null], ['journal', '103', true, 'nobody', false, null, 'studio'], ['studio', '104', true, 'nobody', false, null, null],
      ['ticket_stubs', '105', true, 'everyone', true, null, 'studio'], ['dream_festivals', '106', true, 'everyone', true, null, 'studio']]), seeded)
  const open = await q("select feature, code, passed_at from private.feature_requirements order by position")
  check('the Journal’s four checks are written as open', same(open.map((r) => [r.feature, r.code, r.passed_at]), JOURNAL_CHECKS.map((c) => ['journal', c, null])), open)
  const rights = await q(`select c.relname, r.rolname, p.privilege from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(privilege) where n.nspname = 'private' and c.relname in ('feature_settings', 'feature_access', 'feature_requirements') and has_table_privilege(r.rolname, c.oid, p.privilege)`)
  check('no API role has any right on the three tables', rights.length === 0, rights)

  // Off
  check('off: nobody has anything, an administrator only what they asked to preview, and Explore has no preview', await mine(ada, ['journal', 'studio']) === 'off,off,off,off' && await mine(admin) === 'off,off,off,off'
    && await mine(admin, ['studio', 'explore', 'nonsense']) === 'off,off,preview,off' && await mine(suspended, ['studio']) === 'off,off,off,off')
  const openFor = async (feature) => { const out = []; for (const who of [ada, ben, suspended, manager, admin]) out.push(await member(who, async () => (await one(feature === 'journal' ? 'select private.journal_open() o' : "select public.studio_access(false) = 'on' o")).o)); return out.join() }
  check('off: only an administrator may write to the Journal, to try it', await openFor('journal') === 'false,false,false,false,true')

  // Selected members
  check('selected members need somebody on the list', same(await code(() => call(admin, 'set_feature_audience', 'studio', 'selected', 'nobody')), ['55000', 'empty']))
  const given = await call(admin, 'set_feature_member', 'studio', ada, true), again = await call(admin, 'set_feature_member', 'studio', ada, true)
  check('a member is put on the list once; it has no effect while the feature is off', given.status === 'updated' && again.status === 'unchanged' && await mine(ada) === 'off,off,off,off')
  await call(admin, 'set_feature_audience', 'studio', 'selected', 'nobody')
  check('for selected members: who is on the list has it, nobody else, a delegate with every permission neither', await mine(ada) === 'off,off,on,off' && await mine(ben) === 'off,off,off,off' && await mine(manager, ['studio']) === 'off,off,off,off')
  check('and an administrator who is not on it sees it as members do, or as a preview', await mine(admin) === 'off,off,off,off' && await mine(admin, ['studio']) === 'off,off,preview,off')
  check('the version before gives the same answers', await call(ada, 'studio_access', false) === 'on' && await call(ben, 'studio_access', true) === 'off' && await call(admin, 'studio_access', true) === 'preview' && (await row('studio')).enabled === false)
  // What every function that writes to Studio asks; no member may call it by itself.
  const writes = []
  for (const who of [ada, ben, manager, suspended, admin]) writes.push(await as('postgres', who, async () => (await one("select private.feature_open('ticket_stubs') o")).o))
  check('writing follows it', same(writes, [true, false, false, false, true]), writes)
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [ada])
  check('a suspended member on the list has nothing, and cannot be put on another list', await mine(ada) === 'off,off,off,off' && same(await code(() => call(admin, 'set_feature_member', 'journal', ada, true)), ['55000', 'inactive']))
  await db.query('update auth.users set banned_until = null where id = $1', [ada])
  check('it is back with the end of the suspension', await mine(ada) === 'off,off,on,off')

  // Everyone, and back
  check('an outdated view changes nothing', same(await code(() => call(second, 'set_feature_audience', 'studio', 'everyone', 'nobody')), ['PT409', 'stale']) && (await row('studio')).audience === 'selected')
  await call(second, 'set_feature_audience', 'studio', 'everyone', 'selected')
  check('for everyone: every active member', await mine(ada) === 'off,off,on,off' && await mine(ben) === 'off,off,on,off' && await mine(suspended) === 'off,off,off,off' && (await row('studio')).enabled === true && await call(ben, 'feature_enabled', 'studio') === true)
  await call(admin, 'set_feature_audience', 'studio', 'nobody', 'everyone')
  check('for nobody again: gone at once, and the list is kept', await mine(ada) === 'off,off,off,off' && (await one("select count(*)::int n from private.feature_access where feature = 'studio'")).n === 1)

  // Explore
  check('Explore cannot be given to single members, by no function', same(await code(() => call(admin, 'set_feature_audience', 'explore', 'selected', 'nobody')), ['22023', null]) && same(await code(() => call(admin, 'set_feature_member', 'explore', ada, true)), ['22023', null])
    && (await failure(() => q("update private.feature_settings set audience = 'selected' where feature = 'explore'")))?.code === '23514')

  // The Journal's checks
  const refusals = [await code(() => call(admin, 'set_feature_audience', 'journal', 'everyone', 'nobody'))]
  await call(admin, 'set_feature_member', 'journal', ada, true)
  refusals.push(await code(() => call(admin, 'set_feature_audience', 'journal', 'selected', 'nobody')), await code(() => call(admin, 'set_feature_enabled', 'journal', true)))
  check('while a check is open the Journal goes to nobody: not to everyone, not to selected members, not through the older function', refusals.every((r) => same(r, ['55000', 'requirements'])) && (await row('journal')).audience === 'nobody' && await mine(ada) === 'off,off,off,off', refusals)
  check('recording needs a note', same(await code(() => call(admin, 'record_feature_requirement', 'journal', 'S1', true, ' x ')), ['22023', null]) && same(await code(() => call(admin, 'record_feature_requirement', 'journal', 'S9', true, 'A note')), ['22023', null]))
  for (const c of JOURNAL_CHECKS.slice(0, 3)) await call(admin, 'record_feature_requirement', 'journal', c, true, `Seen ${c}`)
  const last = await failure(() => call(admin, 'set_feature_audience', 'journal', 'everyone', 'nobody'))
  check('three of four are not enough, and the refusal names the open one', last?.hint === 'requirements' && last.message.includes('V4') && !last.message.includes('S1'), last?.message)
  await call(second, 'record_feature_requirement', 'journal', 'V4', true, 'Two days later the photo was gone')
  await call(admin, 'set_feature_audience', 'journal', 'selected', 'nobody')
  // It is a part of Studio.
  check('with all four passed it can be given, and still nobody has it without Studio', (await row('journal')).audience === 'selected' && await mine(ada) === 'off,off,off,off' && await openFor('journal') === 'false,false,false,false,true')
  check('a part’s preview is seen inside Studio, on or previewed itself', await parts(admin, ['journal']) === 'off,off,off' && await parts(admin, ['journal', 'studio']) === 'preview,preview,preview' && await parts(admin, ['studio']) === 'off,preview,preview')
  await call(admin, 'set_feature_audience', 'studio', 'everyone', 'nobody')
  check('with Studio: who was chosen has the cards, everybody the stubs and festivals', await mine(ada) === 'off,on,on,off' && await mine(ben) === 'off,off,on,off' && await openFor('journal') === 'true,false,false,false,true' && await parts(ada) === 'on,on,on' && await parts(ben) === 'off,on,on' && await parts(suspended) === 'off,off,off')
  const may = (part) => async (who) => as('postgres', who, async () => (await one('select private.feature_open($1) o', [part])).o)
  const writing = async () => { const out = []; for (const part of ['ticket_stubs', 'dream_festivals']) for (const who of [ada, ben, admin]) out.push(await may(part)(who)); return out.join() }
  await call(admin, 'set_feature_audience', 'dream_festivals', 'nobody', 'everyone')
  check('one part off leaves the others and Studio as they are, and nothing can be written in it', await parts(ben) === 'off,on,off' && await mine(ben) === 'off,off,on,off' && await writing() === 'true,true,true,false,false,true' && await parts(admin, ['dream_festivals']) === 'off,on,preview')
  await call(admin, 'set_feature_member', 'dream_festivals', ben, true)
  await call(admin, 'set_feature_audience', 'dream_festivals', 'selected', 'nobody')
  check('a part for selected members', await parts(ben) === 'off,on,on' && await parts(ada) === 'on,on,off')
  await call(admin, 'set_feature_audience', 'studio', 'selected', 'everyone')
  check('both for selected members: only who is on both lists', await parts(ben) === 'off,off,off' && await parts(ada) === 'on,on,off' && await writing() === 'true,false,true,false,false,true')
  check('for the version before the Journal needs Studio too, and its preview brings it along', await call(ada, 'journal_access', false) === 'on' && await call(ben, 'journal_access', true) === 'off' && await call(admin, 'journal_access', true) === 'preview')
  await call(admin, 'set_feature_audience', 'dream_festivals', 'everyone', 'selected')
  await call(admin, 'set_feature_audience', 'studio', 'nobody', 'selected')
  check('Studio off takes every part along and leaves their audiences', await parts(ada) === 'off,off,off' && (await row('journal')).audience === 'selected' && (await row('ticket_stubs')).audience === 'everyone' && await writing() === 'false,false,true,false,false,true')
  check('a part of something that is not there is open to nobody', await (async () => {
    await db.query("insert into private.feature_settings (feature, label, audit_id, audience, part_of) values ('lost', 'Lost', gen_random_uuid(), 'everyone', 'nothing')")
    const seen = (await call(ada, 'my_features', ['lost', 'nothing'])).lost, open = await may('lost')(ada)
    await db.query("delete from private.feature_settings where feature = 'lost'")
    return seen === 'off' && open === false
  })())
  check('a check cannot be taken back while somebody has the feature', same(await code(() => call(admin, 'record_feature_requirement', 'journal', 'S7', false, 'It failed on another phone')), ['55000', 'available']))
  await call(admin, 'set_feature_audience', 'journal', 'nobody', 'selected')
  await call(admin, 'record_feature_requirement', 'journal', 'S7', false, 'It failed on another phone')
  check('taken back with a note, it is open again and holds the feature', same(await code(() => call(admin, 'set_feature_audience', 'journal', 'selected', 'nobody')), ['55000', 'requirements'])
    && same(await one("select passed_at, passed_by, note from private.feature_requirements where code = 'S7'"), { passed_at: null, passed_by: null, note: 'It failed on another phone' }))

  // Who may, the overview, the log
  const denied = []
  for (const who of [ada, manager, suspended]) for (const [fn, ...params] of [['set_feature_audience', 'studio', 'everyone', 'nobody'], ['set_feature_member', 'studio', ada, true], ['set_feature_member', 'studio', who, true], ['record_feature_requirement', 'journal', 'S7', true, 'Trust me'], ['admin_features'], ['set_feature_enabled', 'studio', true]]) {
    const e = await failure(() => call(who, fn, ...params)); if (e?.code !== '42501') denied.push([who, fn, e?.code])
  }
  check('nobody but a full administrator changes or sees it, a delegate with every permission neither', denied.length === 0 && (await row('studio')).audience === 'nobody', denied)
  check('visitors cannot ask at all', (await failure(() => as('anon', null, () => q('select public.my_features()'))))?.code === '42501')
  const all = await call(admin, 'admin_features'), journal = all.features.find((f) => f.feature === 'journal')
  check('the overview has every feature, the list with names, the checks and the number of members', all.features.length === 6 && journal.part_of === 'studio' && all.features.find((f) => f.feature === 'studio').part_of === null && all.members === 6 && same(journal.selected.map((m) => [m.name, m.active]), [['Access member', true]]) && journal.requirements.map((r) => `${r.code}${r.passed_at ? '+' : '-'}`).join() === 'S1+,S2+,S7-,V4+' && journal.requirements[3].passed_by === 'Access second', all)
  const log = await q("select c.entity_type, c.entity_label, c.entity_detail, c.operation, c.changes, e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type in ('feature_setting', 'feature_access') order by c.id")
  check('every change is in the audit log: who has it, whose access, each check with its note', log.length === 19 && same(log[0].changes, { feature: { to: 'Studio' } }) && log[0].entity_label === 'Access member' && log[0].entity_detail === 'Studio' && same(log[1].changes, { audience: { to: 'selected', from: 'nobody' } })
    && same(log[2].changes, { enabled: { to: true, from: false }, audience: { to: 'everyone', from: 'selected' } }) && log[2].actor_id === second && log.at(-1).changes.note.to === 'It failed on another phone', log)

  // Accounts
  await call(admin, 'set_feature_member', 'studio', ben, true)
  const remove = async (user) => { const plan = await call(admin, 'admin_member_removal_preview', user); await call(admin, 'admin_remove_member', user, plan.confirm_with, plan.digest); return plan }
  const plan = await call(admin, 'admin_member_removal_preview', ben)
  check('the plan of a removal names it', plan.also_removed?.feature_access === 2, plan)
  await db.query('delete from public.app_admins where user_id = $1', [second])
  await remove(second)
  check('a removed administrator leaves what they gave and recorded, without a name', same(await one("select passed_at is not null as passed, passed_by from private.feature_requirements where code = 'V4'"), { passed: true, passed_by: null }))
  await remove(ben)
  check('only the table emptied with it refers to the register of features, or a backup could not be restored', (await one("select string_agg(conrelid::regclass::text, ',') t from pg_constraint where contype = 'f' and confrelid = 'private.feature_settings'::regclass")).t === 'private.feature_requirements')
  check('access goes with the account', (await one('select count(*)::int n from private.feature_access where user_id = $1', [ben])).n === 0)
}
