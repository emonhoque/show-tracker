// V2.3.6 (FT-0408, DEC-1019): single permissions. Real roles and functions on PostgreSQL; all data is synthetic.
//   administrationChecks       the inventory, and every administrative function called directly by every kind of person
//   adminPermissionsChecks     giving and taking permissions, the audit log, and what happens to them with an account
import { dbSession } from '../../helpers/database/db-session.mjs'
import { ACCESS, holdPermissions, mayPass, seedAccessRoles, setAreaDelegates } from '../../helpers/database/access-roles.mjs'
import { ALSO_SERVER, FUNCTIONS, PERMISSION_RULE, POLICIES, THROUGH } from '../../helpers/database/administration-inventory.mjs'

const ASKS = '(is_admin|private\\.may\\(|require_permission|require_invitation_admin|require_group_administrator|require_badge_revoker)'
const NAMED = /private\.(?:may|require_permission)\('([a-z.]+)'\)/g
/** Equal, whatever the order of the keys: the database sorts those of its answers itself. */
const plainOf = (v) => (Array.isArray(v) ? v.map(plainOf) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, plainOf(v[k])])) : v)
const same = (a, b) => JSON.stringify(plainOf(a)) === JSON.stringify(plainOf(b))

export async function administrationChecks(db, ok) {
  const { q, member, as, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`administration: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)

  // One list, and it is complete.
  const functions = await q(`select n.nspname || '.' || p.proname as name, p.prosrc, p.proisstrict as strict, p.oid::regprocedure::text as signature,
      (select coalesce(array_agg(format_type(t, null) order by i), '{}') from unnest(p.proargtypes::oid[]) with ordinality u(t, i)) as types,
      has_function_privilege('authenticated', p.oid, 'execute') as member, has_function_privilege('anon', p.oid, 'execute') as visitor, has_function_privilege('service_role', p.oid, 'execute') as server
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prosrc ~ $1 order by 1`, [ASKS])
  const listed = new Map(Object.entries(FUNCTIONS))
  check('every function that asks for an administrator or a permission is in the list', functions.every((f) => listed.has(f.name)), functions.filter((f) => !listed.has(f.name)).map((f) => f.name))
  check('the list names no function that is gone', same([...listed.keys()].filter((name) => !functions.some((f) => f.name === name)), []), [...listed.keys()].filter((name) => !functions.some((f) => f.name === name)))
  check('no such function exists twice under one name', new Set(functions.map((f) => f.name)).size === functions.length)
  const askedFor = (text) => [...new Set([...[...text.matchAll(NAMED)].map((m) => m[1]), ...Object.keys(THROUGH).filter((name) => text.includes(`private.${name}(`)).map((name) => THROUGH[name])])]
  const wrong = functions.filter((f) => {
    const rule = listed.get(f.name), asked = askedFor(f.prosrc)
    if (rule === 'administrator') return asked.length > 0
    if (PERMISSION_RULE.test(rule ?? '')) return !same(asked, [rule])
    return false
  })
  check('each asks for exactly the right the list gives it', wrong.length === 0, wrong.map((f) => [f.name, listed.get(f.name), askedFor(f.prosrc)]))
  check('visitors may call none of them', functions.every((f) => !f.visitor), functions.filter((f) => f.visitor).map((f) => f.name))
  const reach = functions.filter((f) => { const rule = listed.get(f.name); return rule === 'internal' ? f.member || f.server : rule === 'server' ? f.member || !f.server : rule === 'part' ? false : !f.member || f.server !== ALSO_SERVER.includes(f.name) })
  check('internal functions are closed to every API role, server functions to members, and the rest is open to members to ask', reach.length === 0, reach.map((f) => [f.name, listed.get(f.name), f.member, f.server]))

  const policies = await q("select tablename || '.' || policyname as name, coalesce(qual, '') || ' ' || coalesce(with_check, '') as rule from pg_policies where coalesce(qual, '') || coalesce(with_check, '') ~ '(is_admin|may\\()' order by 1")
  check('every table rule that asks for an administrator or a permission is in the list, and none is gone', same(policies.map((p) => p.name).sort(), Object.keys(POLICIES).sort()), policies.map((p) => p.name))
  const wrongRules = policies.filter((p) => { const asked = [...new Set([...p.rule.matchAll(/may\('([a-z.]+)'/g)].map((m) => m[1]))]; return POLICIES[p.name] === 'administrator' ? asked.length || !p.rule.includes('is_admin') : !same(asked, [POLICIES[p.name]]) || p.rule.includes('is_admin') })
  check('each table rule asks for exactly the right the list gives it', wrongRules.length === 0, wrongRules)

  // Each one called directly, without the application, by each kind of person. The question comes before anything else, so arguments that mean nothing
  // are enough: whoever may not is refused with 42501, whoever may gets any other answer. Everything is rolled back.
  const callAs = async (who, f) => {
    const args = f.types.map((type) => `null::${type}`).join(', ')
    const run = async () => { await db.exec('begin'); try { await db.query(`select * from ${f.name}(${args})`) } finally { await db.exec('rollback') } }
    return failure(() => (who === 'visitor' ? as('anon', null, run) : member(ACCESS[who], run)))
  }
  check('no such function answers nothing instead of refusing', functions.every((f) => !f.strict), functions.filter((f) => f.strict).map((f) => f.name))
  const direct = functions.filter((f) => ['administrator'].includes(listed.get(f.name)) || PERMISSION_RULE.test(listed.get(f.name) ?? ''))
  const byRule = new Map()
  for (const f of direct) byRule.set(listed.get(f.name), [...(byRule.get(listed.get(f.name)) ?? []), f])
  for (const [rule, group] of byRule) {
    await setAreaDelegates(db, rule === 'administrator' ? 'none.manage' : rule)
    for (const who of ['visitor', 'member', 'suspended', 'other', 'manager', 'stronger', 'admin']) {
      const expected = who !== 'visitor' && mayPass(who, rule), bad = []
      for (const f of group) { const error = await callAs(who, f); if ((error?.code !== '42501') !== expected) bad.push([f.name, error?.code ?? 'answered', error?.message?.slice(0, 80)]) }
      check(`${rule}: ${group.length} functions called directly ${expected ? 'answer' : 'refuse'} ${who}`, bad.length === 0, bad)
    }
  }
  // The server's own functions name the administrator they act for; anybody else named is refused.
  for (const f of functions.filter((x) => listed.get(x.name) === 'server' || ALSO_SERVER.includes(x.name))) {
    const args = f.types.map((type) => (type === 'integer' ? '1' : type === 'text' ? "'failed'" : `null::${type}`)).join(', ')
    const refused = []
    for (const actor of [ACCESS.member, ACCESS.other, null]) refused.push((await failure(() => as('service_role', null, async () => { await db.exec('begin'); try { await db.query(`select * from ${f.name}(${args})`) } finally { await db.exec('rollback') } }, actor ? { 'x-audit-actor': actor } : {})))?.code)
    check(`${f.name} refuses the server when it names no administrator`, refused.every((code) => code === '42501'), refused)
  }
  await setAreaDelegates(db, 'none.manage')
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}

export async function adminPermissionsChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`permissions: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)
  const { admin, second, member: plain, suspended, manager, stronger } = ACCESS
  const set = (who, target, wanted, expected) => member(who, async () => (await one('select public.set_admin_permissions($1, $2::text[], $3::text[]) r', [target, wanted, expected])).r)
  const refused = async (fn) => { const e = await failure(fn); return e && [e.code, e.hint ?? null] }
  const held = async (user) => (await one("select coalesce(array_agg(permission order by permission), '{}') p from private.admin_permissions where user_id = $1", [user])).p
  const own = (who) => member(who, async () => (await one('select public.my_admin_access() a')).a)
  const last = (type, entity) => one('select c.*, e.actor_id, e.actor_kind, e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = $1 and c.entity_id = $2 order by c.id desc limit 1', [type, entity])

  // The table
  const closed = []
  for (const role of ['anon', 'authenticated', 'service_role']) for (const what of ['select', 'insert', 'update', 'delete', 'truncate']) if ((await one('select has_table_privilege($1, $2, $3) p', [role, 'private.admin_permissions', what])).p) closed.push([role, what])
  check('no API role has any right on the table, the server’s key included', closed.length === 0, closed)
  check('members cannot read it and the server cannot write it', (await refused(() => member(admin, () => q('select * from private.admin_permissions'))))?.[0] === '42501'
    && (await refused(() => server(() => q("insert into private.admin_permissions (user_id, permission) values ($1, 'badges.manage')", [plain]))))?.[0] === '42501')

  // Giving
  check('a full administrator gives one permission', same(await set(admin, manager, ['badges.manage'], []), { status: 'updated', permissions: ['badges.manage'] }) && same(await held(manager), ['badges.manage']))
  const given = await last('member_permissions', manager)
  check('the audit log says who, for whom, and what changed', given.actor_id === admin && given.entity_label === 'Access manager' && given.operation === 'created' && same(given.changes, { permissions: { from: [], to: ['badges.manage'] } }) && given.permission === null, given)
  check('the member has it at once, and nothing else', same(await own(manager), { administrator: false, permissions: ['badges.manage'] }))
  check('a full administrator has everything without a row, a member has nothing', same(await own(admin), { administrator: true, permissions: [] }) && same(await own(plain), { administrator: false, permissions: [] }))
  check('the same again changes nothing and leaves no entry', (await set(admin, manager, ['badges.manage'], ['badges.manage'])).status === 'unchanged' && (await last('member_permissions', manager)).id === given.id)
  check('the stronger permission needs the ordinary one', same(await refused(() => set(admin, manager, ['badges.revoke'], ['badges.manage'])), ['22023', null]))
  check('with it, it can be given, in any order and named twice', same((await set(admin, manager, ['badges.revoke', 'badges.manage', 'badges.revoke'], ['badges.manage'])).permissions, ['badges.manage', 'badges.revoke']))
  check('the ordinary one cannot be taken away while the stronger one stays', same(await refused(() => set(admin, manager, ['badges.revoke'], ['badges.manage', 'badges.revoke'])), ['22023', null]))
  check('an outdated view is refused and changes nothing', same(await refused(() => set(admin, manager, [], ['badges.manage'])), ['PT409', 'stale']) && (await held(manager)).length === 2)
  check('a permission that does not exist, an empty one and a missing list are refused', (await refused(() => set(admin, plain, ['accounts.manage'], [])))?.[0] === '22023' && (await refused(() => set(admin, plain, [null], [])))?.[0] === '22023' && (await refused(() => set(admin, plain, null, [])))?.[0] === '22023')
  check('the table itself refuses an unknown name', (await refused(() => q("insert into private.admin_permissions (user_id, permission) values ($1, 'everything')", [plain])))?.[0] === '23514')

  // Who cannot
  for (const [who, name] of [[plain, 'a member'], [manager, 'a delegate with every right of an area'], [suspended, 'a suspended member']]) {
    check(`${name} can neither give rights to anybody nor to themselves, nor see who has them`, (await refused(() => set(who, plain, ['badges.manage'], [])))?.[0] === '42501' && (await refused(() => set(who, who, ['badges.manage', 'badges.revoke'], [])))?.[0] === '42501'
      && (await refused(() => member(who, () => q('select public.admin_access_overview()'))))?.[0] === '42501')
  }
  check('the server’s key and a visitor cannot call it', (await refused(() => server(() => q("select public.set_admin_permissions($1, '{}', '{}')", [plain]), { 'x-audit-actor': admin })))?.[0] === '42501' && (await refused(() => as('anon', null, () => q('select public.my_admin_access()'))))?.[0] === '42501')
  check('a full administrator cannot change their own rights', same(await refused(() => set(admin, admin, ['badges.manage'], [])), ['23503', 'self']))
  check('another full administrator needs none and gets none', same(await refused(() => set(admin, second, ['badges.manage'], [])), ['23503', 'administrator']))
  check('somebody who is not a member is not found', same(await refused(() => set(admin, 'efac0000-0000-4000-8000-0000000000ff', [], [])), ['P0002', 'not_found']))

  // Suspended
  check('a suspended account gets nothing new', same(await refused(() => set(admin, suspended, ['badges.manage'], [])), ['55000', 'inactive']))
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [manager])
  check('while suspended, given rights rest', same(await own(manager), { administrator: false, permissions: [] }) && (await member(manager, () => one("select private.may('badges.manage') m"))).m === false && (await held(manager)).length === 2)
  const overview = await member(admin, async () => (await one('select public.admin_access_overview() o')).o)
  const row = overview.people.find((p) => p.id === manager)
  check('the overview shows them, says that the account is suspended, and from whom the rights came', row?.active === false && same(row.permissions.map((p) => [p.permission, p.given_by]), [['badges.manage', 'Access admin'], ['badges.revoke', 'Access admin']]), row)
  check('it lists full administrators apart, and the rights that can be given', overview.administrators.some((p) => p.id === second) && !overview.people.some((p) => p.id === admin) && overview.grantable.includes('badges.manage'), overview.grantable)
  check('from a suspended account rights can be taken away', (await set(admin, manager, ['badges.manage'], ['badges.manage', 'badges.revoke'])).status === 'updated')
  await db.query('update auth.users set banned_until = null where id = $1', [manager])
  check('when the suspension ends, what was not taken away is back', same(await own(manager), { administrator: false, permissions: ['badges.manage'] }))

  // The right somebody acted by
  const acted = await member(manager, async () => { await db.exec('begin'); await q("select private.require_permission('badges.manage')"); const { rows } = await db.query("select current_setting('show_tracker.permission', true) s"); await db.exec('commit'); return rows[0].s })
  check('using a permission is noted for the audit log, and only until the end of that transaction', acted === 'badges.manage' && !(await one("select nullif(current_setting('show_tracker.permission', true), '') s")).s, acted)
  // Full administrators, made and unmade by hand
  await db.query('insert into public.app_admins (user_id) values ($1)', [stronger])
  const made = await last('administrator', stronger)
  await holdPermissions(db, stronger, ['badges.manage'])
  await db.query('delete from public.app_admins where user_id = $1', [stronger])
  const unmade = await last('administrator', stronger)
  check('making and unmaking a full administrator is in the audit log, as done by the operator', made.operation === 'created' && made.actor_kind === 'operator' && made.entity_label === 'Access stronger' && unmade.operation === 'deleted' && unmade.id !== made.id, [made, unmade])

  // Accounts
  check('an account with a permission is in use', (await one('select private.account_lifecycle_hold($1) h', [stronger])).h !== null)
  const preview = await member(admin, async () => (await one('select public.admin_member_removal_preview($1) p', [stronger])).p)
  check('the preview of removing a member counts their permissions', JSON.stringify(preview).includes('"permissions":1') || JSON.stringify(preview).includes('"permissions": 1'), preview)
  await member(admin, () => q('select public.admin_remove_member($1, $2, $3)', [stronger, preview.confirm_with, preview.digest]))
  check('they go with the account, and the audit log loses the name', (await held(stronger)).length === 0 && (await last('administrator', stronger)).entity_label === 'Removed member'
    && (await q("select 1 from private.audit_changes where entity_id = $1 and entity_type in ('member_permissions', 'administrator') and entity_label <> 'Removed member'", [stronger])).length === 0)
  await holdPermissions(db, plain, ['badges.manage'])
  await db.query('update private.admin_permissions set given_by = $1 where user_id = $2', [manager, plain])
  const giver = await member(admin, async () => (await one('select public.admin_member_removal_preview($1) p', [manager])).p)
  await member(admin, () => q('select public.admin_remove_member($1, $2, $3)', [manager, giver.confirm_with, giver.digest]))
  check('what a removed person gave stays, without their name', same(await held(plain), ['badges.manage']) && (await one('select given_by from private.admin_permissions where user_id = $1', [plain])).given_by === null)
}

/** Secret badges by a delegate, on their own session (MIG-157). */
export async function secretBadgePermissionsChecks(db, ok) {
  const { q, one, member, server, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`secret badges by permission: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)
  await setAreaDelegates(db, 'badges.manage')
  const { admin, member: holder, manager, stronger } = ACCESS
  const artist = (n) => String(n).padStart(22, 'A'), picture = 'https://i.scdn.co/image/ab6761610000e5eb0123456789'
  const create = (who, n, name, image = picture) => member(who, async () => (await one("select public.create_secret_badge($1, $2, 'For somebody', $3, 'lifetime') r", [artist(n), name, image])).r)
  const change = (who, id, set) => member(who, async () => (await one('select public.change_secret_badge($1, $2, $3, $4, $5) r', [id, set.name ?? null, set.description ?? null, set.scope ?? null, set.archived ?? null])).r)
  const code = async (fn) => { const e = await failure(fn); return e && [e.code, e.hint ?? e.message] }
  const made = await create(manager, 1, '  Night Owl!! ')
  const id = made.definition?.id
  check('a delegate creates one; the key comes from the name, in the database', made.status === 'created' && made.definition.key === 'secret_night_owl' && made.definition.name === 'Night Owl!!' && made.definition.locked === false && made.definition.awards === 0, made)
  const event = await one("select e.actor_id, e.actor_is_admin, e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'secret_badge' and c.entity_id = $1", [id])
  check('the audit log names the delegate and the permission', event.actor_id === manager && event.actor_is_admin === false && event.permission === 'badges.manage', event)
  await create(admin, 2, 'Early Bird')
  const byAdmin = await one("select e.actor_id, e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'secret_badge' and c.entity_label = 'Early Bird'")
  check('a full administrator acts by no permission', byAdmin.actor_id === admin && byAdmin.permission === null, byAdmin)
  check('the artist or the name that has a badge is answered with it, and nothing is made', same((await create(manager, 1, 'Another')).existing, { id, name: 'Night Owl!!', revoked: false }) && (await create(manager, 3, 'night owl')).status === 'exists' && (await q('select 1 from public.secret_badge_definitions')).length === 2)

  // A picture that every member's browser loads
  const foreign = ['https://evil.example/x.png', 'http://i.scdn.co/image/ab67', 'https://i.scdn.co.evil.example/image/ab67', 'https://i.scdn.co/image/ab67?u=https://evil.example', 'https://other.public.blob.vercel-storage.com/a.png',
    'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/../a.png', 'https://user@i.scdn.co/image/ab67', 'javascript:alert(1)', 'data:image/svg+xml,<svg/>', '//evil.example/a.png', `${picture}\nhttps://evil.example`]
  const taken = []
  for (const [n, url] of foreign.entries()) if (!same(await code(() => create(manager, 10 + n, `Foreign ${n}`, url)), ['22023', 'picture'])) taken.push(url)
  check('a picture from anywhere else is refused, also when the function is called directly', taken.length === 0, taken)
  check('one from our own store, or none, is taken', (await create(manager, 30, 'Own Store', 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/badges/night-1.webp')).status === 'created' && (await create(manager, 31, 'No Picture', null)).definition.image_url === null)
  check('names, descriptions and artists are checked', same(await code(() => create(manager, 40, '!!!')), ['22023', 'name']) && same(await code(() => create(manager, 40, 'merch thing')), ['22023', 'name']) && same(await code(() => create(manager, 40, 'x'.repeat(101))), ['22023', 'fields'])
    && same(await code(() => member(manager, () => q("select public.create_secret_badge('short', 'A', 'B', null, 'lifetime')"))), ['22023', 'fields']) && same(await code(() => change(manager, id, { scope: 'daily' })), ['22023', 'fields']))

  // The lifecycle stays as it was
  check('they change and archive it, and restore it', (await change(manager, id, { name: 'Night Owls', scope: 'year' })).name === 'Night Owls' && (await change(manager, id, { archived: true })).archived_at !== null && (await change(manager, id, { archived: false })).archived_at === null)
  await change(manager, id, { scope: 'lifetime' })
  await db.query("insert into public.user_badges (user_id, badge_key) values ($1, 'secret_night_owl')", [holder])
  const listOf = (who) => member(who, async () => (await one('select public.admin_secret_badges() l')).l)
  const listed = (await listOf(manager)).find((b) => b.id === id)
  check('once awarded it is locked, and the list counts awards and members without a name', listed.locked === true && listed.awards === 1 && listed.members === 1 && !JSON.stringify(listed).includes(holder), listed)
  check('an awarded badge keeps its unlock type and cannot be deleted', (await code(() => change(manager, id, { scope: 'year' })))?.[1] === 'secret_badge_locked' && (await code(() => member(manager, () => q('select public.delete_secret_badge($1)', [id]))))?.[1] === 'secret_badge_awarded')
  check('sending its own unlock type again is no change', (await change(manager, id, { scope: 'lifetime', description: 'New words' })).description === 'New words')
  const spare = (await create(manager, 50, 'Never Given')).definition.id
  check('one never awarded can be deleted, once', (await member(manager, async () => (await one('select public.delete_secret_badge($1) d', [spare])).d)) === true && (await member(manager, async () => (await one('select public.delete_secret_badge($1) d', [spare])).d)) === false)

  // The stronger right
  const revoke = (who) => member(who, async () => (await one("select public.revoke_secret_badge($1, 'Made by mistake', 1, 1) r", [id])).r)
  check('without the stronger permission nothing is revoked', (await code(() => revoke(manager)))?.[0] === '42501' && (await q("select 1 from public.user_badges where badge_key = 'secret_night_owl'")).length === 1)
  check('with it, it is, from everybody', (await revoke(stronger)).awards === 1 && (await q("select 1 from public.user_badges where badge_key = 'secret_night_owl'")).length === 0)
  const revoked = await one("select e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = $1 order by c.id desc limit 1", [id])
  check('and the audit log says by which permission', revoked.permission === 'badges.revoke', revoked)
  check('a revoked badge is offered for reactivation instead of a second one', (await create(manager, 1, 'Again')).existing?.revoked === true)
  check('reactivating needs the stronger permission too', (await code(() => member(manager, () => q("select public.reactivate_secret_badge($1, 'Was right')", [id]))))?.[0] === '42501' && (await member(stronger, async () => (await one("select public.reactivate_secret_badge($1, 'Was right') r", [id])).r)).reactivated === true)

  // The previous application, for one more release
  await db.query("insert into public.user_badges (user_id, badge_key) values ($1, 'secret_night_owl')", [holder])
  check('the server’s key can still revoke for an administrator it names, and for no delegate', (await failure(() => server(() => q("select public.revoke_secret_badge($1, 'Old application', 1, 1)", [id]), { 'x-audit-actor': stronger })))?.code === '42501'
    && (await server(async () => (await one("select public.revoke_secret_badge($1, 'Old application', 1, 1) r", [id])).r, { 'x-audit-actor': admin })).awards === 1)
  check('members still cannot read the table itself, delegates neither', (await code(() => member(manager, () => q('select * from public.secret_badge_definitions'))))?.[0] === '42501')
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}
