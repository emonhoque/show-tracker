// V2.3.6 (FT-0408, DEC-1019): single permissions. Real roles and functions on PostgreSQL; all data is synthetic.
//   administrationChecks       the inventory, and every administrative function called directly by every kind of person
//   adminPermissionsChecks     giving and taking permissions, the audit log, and what happens to them with an account
import { dbSession } from '../../helpers/database/db-session.mjs'
import { ACCESS, holdPermissions, mayPass, seedAccessRoles, setAreaDelegates } from '../../helpers/database/access-roles.mjs'
import { ALSO_SERVER, FUNCTIONS, PERMISSION_RULE, POLICIES, TELLS_LESS_WITHOUT, THROUGH } from '../../helpers/database/administration-inventory.mjs'

const ASKS = '(is_admin|private\\.may\\(|require_permission|require_invitation_admin|require_group_administrator|require_badge_revoker|require_account_admin)'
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
    // Let in by exactly its own right, asked for first; another one may only be asked to say less.
    if (PERMISSION_RULE.test(rule ?? '')) return !same([...asked].sort(), [rule, ...(TELLS_LESS_WITHOUT[f.name] ?? [])].sort()) || (!Object.keys(THROUGH).some((name) => f.prosrc.includes(name)) && !new RegExp(`begin\\s+(?:--[^\\n]*\\s+)*perform private\\.require_permission\\('${rule}'\\)`).test(f.prosrc))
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
  check('MIG-170: it names everybody who is suspended, and nobody else', same(overview.suspended.toSorted(), [manager, suspended].toSorted()), overview.suspended)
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

  // The way back to 2.3.5 is over (MIG-176).
  const byServer = (sql, params = []) => code(() => server(() => q(sql, params), { 'x-audit-actor': admin }))
  check('the server’s key neither writes the table nor calls the two functions, whomever it names, and still reads it', [await byServer("select public.revoke_secret_badge($1, 'Old application', 1, 1)", [id]), await byServer("select public.reactivate_secret_badge($1, 'Old application')", [id]),
    await byServer("update public.secret_badge_definitions set name = 'x'"), await byServer('delete from public.secret_badge_definitions'), await byServer("insert into public.secret_badge_definitions (key) values ('secret_x')")].every((e) => e?.[0] === '42501')
    && (await server(() => q('select 1 from public.secret_badge_definitions'))).length > 0)
  check('members still cannot read the table itself, delegates neither', (await code(() => member(manager, () => q('select * from public.secret_badge_definitions'))))?.[0] === '42501')
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}

/** Artists by a delegate, on their own session (MIG-160). */
export async function artistPermissionsChecks(db, ok) {
  const { q, one, member, server, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`artists by permission: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)
  await setAreaDelegates(db, 'artists.manage')
  const { admin, member: plain, manager, stronger, other } = ACCESS
  const spotify = (n) => String(n).padStart(22, 'S')
  const make = async (n, name, active = false) => (await server(() => one('insert into public.artists (artist_name, is_active, spotify_id, spotify_url) values ($1, $2, $3, $4) returning id',
    [name, active, spotify(n), `https://open.spotify.com/artist/${spotify(n)}`]))).id
  const code = async (fn) => { const e = await failure(fn); return e && e.code }
  const unlink = (who, id, n) => member(who, async () => (await one('select public.unlink_artist_spotify($1, $2) r', [id, spotify(n)])).r)
  const by = (id) => one("select e.actor_id, e.actor_is_admin, e.permission, c.changes from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'artist' and c.entity_id = $1 order by c.id desc limit 1", [id])

  // Removing a Spotify link, without the server's key
  const tracked = await make(1, 'Tracked By Many', true)
  check('a member, another area’s delegate and the server’s key cannot remove a link', (await code(() => unlink(plain, tracked, 1))) === '42501' && (await code(() => unlink(other, tracked, 1))) === '42501'
    && (await code(() => server(() => q('select public.unlink_artist_spotify($1, $2)', [tracked, spotify(1)])))) === '42501')
  check('a view that is no longer true changes nothing', (await unlink(manager, tracked, 2)).status === 'stale' && (await one('select spotify_id s from public.artists where id = $1', [tracked])).s === spotify(1))
  check('a delegate removes it, and tracking stops with it', same(await unlink(manager, tracked, 1), { status: 'unlinked', tracking_stopped: true }) && same(await one('select spotify_id, spotify_url, is_active from public.artists where id = $1', [tracked]), { spotify_id: null, spotify_url: null, is_active: false }))
  const event = await by(tracked)
  check('the audit log names the delegate, the permission and the three fields', event.actor_id === manager && !event.actor_is_admin && event.permission === 'artists.manage' && same(Object.keys(event.changes).sort(), ['is_active', 'spotify_id', 'spotify_url']), event)
  check('a second time, and for an artist that is gone, it says so', (await unlink(manager, tracked, 1)).status === 'not_linked' && (await unlink(manager, 'efac0000-0000-4000-8000-0000000000fe', 1)).status === 'not_found')
  check('the table itself stays as closed as before: no delegate writes the tracking column', (await code(() => member(stronger, () => q('update public.artists set is_active = true where id = $1', [tracked])))) === '42501')

  // What a secret badge holds in place is not named to somebody who does not manage secret badges
  const held = await make(3, 'Badge Artist')
  await db.query("insert into public.secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_quiet', $1, 'Quiet', 'Shh', 'lifetime')", [spotify(3)])
  const kept = await unlink(manager, held, 3)
  check('the link a secret badge needs stays, and the delegate only hears that something needs it', same(kept, { status: 'needed' }) && (await unlink(admin, held, 3)).status === 'secret_badge')
  const deleting = async (who) => (await failure(() => member(who, () => q('select public.delete_unused_artist($1)', [held]))))?.message ?? ''
  check('the same for deleting', /full administrator/.test(await deleting(stronger)) && !/badge/i.test(await deleting(stronger)) && /badge/i.test(await deleting(admin)))

  const picked = await make(5, 'Picked Artist')
  await db.query('insert into public.member_preferences (user_id, hall_of_fame) values ($1, $2::jsonb) on conflict (user_id) do update set hall_of_fame = excluded.hall_of_fame', [plain, JSON.stringify({ artists: [{ artist: picked, label: 'Picked Artist' }] })])
  const pickedDeleted = await failure(() => member(stronger, () => q('select public.delete_unused_artist($1)', [picked])))
  await db.query("update public.member_preferences set hall_of_fame = '{}' where user_id = $1", [plain])
  check('an artist in somebody’s Top Picks is not deleted; without that they are', pickedDeleted?.code === '23503' && /Top Picks/.test(pickedDeleted.message) && !(await failure(() => member(stronger, () => q('select public.delete_unused_artist($1)', [picked])))), pickedDeleted?.message)

  // Merging
  const second = await make(4, 'Badge Artist (live)')
  const bin = 'efac0000-0000-4000-8000-00000000b001'
  await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'Private Rehearsal', now() + interval '20 days', '20:00', 'Hall', 'City')", [bin])
  await db.query("insert into public.show_lineup (show_id, slot, artist_id, billed_name, billing) values ($1, 0, $2, 'Badge Artist', 'Headliner'), ($1, 1, $3, 'Badge Artist (live)', 'Support')", [bin, held, second])
  await db.query('update public.shows set recycled_at = now() where id = $1', [bin])
  const preview = (who, source = held, target = second) => member(who, async () => (await one('select public.admin_artist_merge_preview($1, $2) p', [source, target])).p)
  const seen = await preview(stronger), all = await preview(admin)
  check('managing artists is not enough to merge or delete', (await code(() => preview(manager))) === '42501' && (await code(() => member(manager, () => q('select public.delete_unused_artist($1)', [second])))) === '42501')
  check('the preview of a delegate names no show in the recycling bin and no secret badge', seen.status === 'ready' && seen.shared_shows.length === 1 && seen.shared_shows[0].recycled && !JSON.stringify(seen).includes('Rehearsal')
    && !JSON.stringify(seen).includes('secret') && JSON.stringify(all).includes('Private Rehearsal') && all.source.counts.secret_achievements === 1, seen)
  const merge = (who, plan, resolution) => member(who, async () => (await one('select public.admin_merge_artists($1, $2, $3, $4) r', [held, second, plan.digest, resolution])).r)
  const blocked = await merge(stronger, seen, { spotify: 'target' })
  check('nor does the answer of a merge that is blocked', blocked.status === 'blocked' && blocked.reason === 'shared_shows' && !JSON.stringify(blocked).includes('Rehearsal'), blocked)
  await db.query('delete from public.show_lineup where show_id = $1 and artist_id = $2', [bin, second])
  const again = await preview(stronger), lost = await merge(stronger, again, { spotify: 'target' })
  check('a profile a secret badge needs cannot be dropped, and the reason is not told', lost.status === 'blocked' && lost.reason === 'profile_needed' && !JSON.stringify(lost).includes('secret'), lost)
  const done = await merge(stronger, again, { spotify: 'source' })
  const merged = await one("select e.actor_id, e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'artist' and c.entity_id = $1 and c.changes ? 'merged_artist'", [second])
  check('a delegate with the stronger permission merges, and the audit log says by which', done.status === 'merged' && merged?.actor_id === stronger && merged.permission === 'artists.merge', [done, merged])

  // The open questions about artists of one name
  await db.query("insert into public.artist_identity_decisions (artist_id, spotify_id, decided_by, decided_role, decision, status, candidates) values ($1, $2, $3, 'member', 'separate', 'open', $4)",
    [second, spotify(3), plain, JSON.stringify([{ id: tracked, name: 'Tracked By Many', disambiguation: null, tier: 'name', lineup_count: 0 }])])
  const questions = (who) => member(who, async () => (await one("select public.list_artist_identity_decisions('open', 100) l")).l)
  const forDelegate = (await questions(manager)).find((d) => d.artist_id === second), forAdmin = (await questions(admin)).find((d) => d.artist_id === second)
  check('a delegate sees the question, not who raised it; a full administrator does', forDelegate?.decided_by_name === null && forAdmin?.decided_by_name === 'Access member', [forDelegate, forAdmin])
  check('and answers it', (await member(manager, async () => (await one("select public.review_artist_identity_decision($1, 'keep_separate', null) r", [forDelegate.id])).r)).status === 'confirmed_separate')
  check('linking a profile while adding an artist stays with full administrators', (await code(() => member(stronger, () => q("select public.link_artist_spotify($1, $2, null, null, null, '[]')", [second, spotify(9)])))) === '42501')
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}

/** Releases by a delegate, on their own session (MIG-161). */
export async function releasePermissionsChecks(db, ok) {
  const { one, q, member, server, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`releases by permission: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)
  const { admin, member: plain, manager, other } = ACCESS
  const code = async (fn) => (await failure(fn))?.code ?? null
  const artist = (await server(() => one("insert into public.artists (artist_name, is_active, spotify_id, spotify_url) values ('Release Artist', false, $1, $2) returning id", ['R'.repeat(22), `https://open.spotify.com/artist/${'R'.repeat(22)}`]))).id
  const release = (await server(() => one("insert into public.releases (artist_id, spotify_id, name, release_type, release_date, artists) values ($1, 'RELEASE00000000000001', 'By Permission', 'album', '2026-01-02', '[]') returning id", [artist]))).id
  // One right at a time: each of the two rights that search Apple Music, and neither.
  const claim = (who) => member(who, async () => (await one("select public.claim_apple_music_request('interactive') w")).w)
  await holdPermissions(db, manager, ['releases.manage']); await holdPermissions(db, other, ['artists.manage'])
  check('whoever manages releases or artists may search Apple Music', typeof await claim(manager) === 'number' && typeof await claim(other) === 'number' && typeof await claim(admin) === 'number')
  await holdPermissions(db, other, ['badges.manage', 'badges.revoke', 'venues.manage', 'venues.merge', 'groups.manage', 'groups.delete', 'shows.manage', 'shows.recycle'])
  check('nobody else does, whatever else they may', (await code(() => claim(other))) === '42501' && (await code(() => claim(plain))) === '42501')
  const link = (who, id, expected) => member(who, async () => (await one('select public.set_release_apple_music($1, $2, $3, $4, $5, false) r', [release, id, id && `https://music.apple.com/us/album/x/${id}`, id && 'album', expected])).r)
  check('a delegate links a release and removes the link', (await link(manager, '1000000077', null)).status === 'linked' && (await link(manager, null, '1000000077')).status === 'unlinked')
  check('an address outside Apple Music is refused, also when the function is called directly', (await member(manager, async () => (await one("select public.set_release_apple_music($1, '1000000077', 'https://evil.example/us/album/x/1000000077', 'album', null, false) r", [release])).r)).status === 'invalid')
  check('they see the list, and turn the search for one release off', (await member(manager, async () => (await one("select public.admin_release_apple_music('{}') l")).l)).total === 1
    && (await member(manager, async () => (await one('select public.set_release_apple_music_search($1, true) r', [release])).r)).search_disabled === true)
  const event = await one("select e.actor_id, e.actor_is_admin, e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = $1 order by c.id desc limit 1", [release])
  check('the audit log names the delegate and the permission', event?.actor_id === manager && !event.actor_is_admin && event.permission === 'releases.manage', event)
  check('automatic matching stays with full administrators', (await code(() => member(manager, () => q('select public.set_apple_music_release_matching(false)')))) === '42501' && (await code(() => member(manager, () => q('select public.retry_failed_release_apple_music()')))) === '42501'
    && (await code(() => member(manager, () => q('select public.admin_apple_music_release_status()')))) === '42501')
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}

/** Venues by a delegate, on their own session (MIG-162). */
export async function venuePermissionsChecks(db, ok) {
  const { one, q, member, server, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`venues by permission: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)
  const { admin, member: plain, suspended, manager, stronger, other } = ACCESS
  const code = async (fn) => (await failure(fn))?.code ?? null
  const venue = async (name, city = 'Permission City') => (await db.query('insert into public.venues (name, city) values ($1, $2) returning id', [name, city])).rows[0].id
  const hall = await venue('Permission Hall'), copy = await venue('Permission Hall Annex'), empty = await venue('Never Used')
  await holdPermissions(db, manager, ['venues.manage']); await holdPermissions(db, stronger, ['venues.manage', 'venues.merge']); await holdPermissions(db, suspended, ['venues.manage', 'venues.merge'])
  await holdPermissions(db, other, ['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'groups.manage', 'groups.delete', 'shows.manage', 'shows.recycle'])
  const event = (id, field) => one("select e.actor_id, e.actor_is_admin, e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'venue' and c.entity_id = $1 and ($2::text is null or c.changes ? $2) order by c.id desc limit 1", [id, field ?? null])

  // The ordinary work
  const alias = (who) => member(who, async () => (await one("select public.add_venue_alias($1, 'The Permission') r", [hall])).r)
  const region = (who) => member(who, async () => (await one("select public.set_venue_region($1, 'MA', 'US') r", [hall])).r)
  check('a delegate sees the list, adds another name and sets the region', (await member(manager, async () => (await one("select public.admin_venue_directory('{}') l")).l)).total >= 3 && (await alias(manager)).status === 'added' && (await region(manager)).region === 'MA')
  const named = await event(hall, 'region')
  check('the audit log names the delegate and the permission', named?.actor_id === manager && !named.actor_is_admin && named.permission === 'venues.manage', named)
  for (const [who, name] of [[plain, 'a member'], [suspended, 'a suspended member who still holds the permissions'], [other, 'a delegate of every other area']]) {
    check(`${name} does neither`, (await code(() => alias(who))) === '42501' && (await code(() => region(who))) === '42501' && (await code(() => guide(who, { entry_note: 'x' }))) === '42501')
  }

  // The guide goes through the function the import uses, which lets a delegate do this and nothing else
  function guide(who, set, id = hall, expected = {}) {
    return member(who, async () => (await one('select public.save_venue_guide($1, $2, $3) r', [id, JSON.stringify({ ...Object.fromEntries(Object.keys(set).map((key) => [key, null])), ...expected }), JSON.stringify(set)])).r)
  }
  await guide(manager, { entry_note: 'Side door', website_url: 'https://hall.example/' })
  const written = await one('select entry_note, website_url, time_zone from public.venues where id = $1', [hall]), saved = await event(hall, 'entry_note')
  check('a delegate saves the guide, and the audit log says by which permission', written.entry_note === 'Side door' && written.website_url === 'https://hall.example/' && saved?.actor_id === manager && saved.permission === 'venues.manage', [written, saved])
  const plainLink = await failure(() => guide(manager, { directions_url: 'http://hall.example/way' }))
  check('a web address of a delegate must start with https://', plainLink?.code === '22023' && /https/.test(plainLink.message) && (await code(() => guide(manager, { website_url: 'javascript:alert(1)' }, hall, { website_url: 'https://hall.example/' }))) === '22023', plainLink?.message)
  await guide(admin, { directions_url: 'http://hall.example/way' })
  check('a full administrator saves as before', (await one('select directions_url d from public.venues where id = $1', [hall])).d === 'http://hall.example/way')
  const signature = (await one("select oidvectortypes(p.proargtypes) a, pg_get_function_arguments(p.oid) named from pg_proc p where p.oid = 'private.apply_directory_change'::regproc")).named
  const apply = (who, kind, id, set) => code(() => member(who, () => q(`select private.apply_directory_change(${signature.split(', ').map((arg) => {
    const [name, type] = arg.split(' ')
    const value = { p_kind: kind, p_id: id, p_set: set === null ? null : JSON.stringify(set), p_expected: '{}' }[name]
    return value === undefined || value === null ? `${name} => null::${type}` : `${name} => '${value}'::${type}`
  }).join(', ')})`)))
  const refused = []
  for (const [what, ...args] of [['a new venue', 'venues', null, { name: 'New', city: 'X' }], ['the name', 'venues', hall, { name: 'Renamed' }], ['the time zone', 'venues', hall, { time_zone: 'America/Chicago' }], ['a guide field with the time zone', 'venues', hall, { entry_note: 'y', time_zone: 'America/Chicago' }],
    ['the region', 'venues', hall, { region: 'NY' }], ['an artist', 'artists', hall, { entry_note: 'y' }], ['no fields at all', 'venues', hall, null]]) {
    for (const who of [manager, stronger, plain, other]) { const answer = await apply(who, ...args); if (answer !== '42501') refused.push([what, answer]) }
  }
  check('called directly, the import function takes nothing but guide fields from a delegate', refused.length === 0, refused)
  check('nothing of it was written', same(await one('select name, time_zone, region, entry_note from public.venues where id = $1', [hall]), { name: 'Permission Hall', time_zone: null, region: 'MA', entry_note: 'Side door' }))
  const direct = []
  for (const column of ['time_zone', 'region', 'entry_note', 'website_url', 'stamp_design']) if ((await code(() => member(stronger, () => q(`update public.venues set ${column} = ${column} where id = $1`, [hall])))) !== '42501') direct.push(column)
  check('the columns themselves stay closed: the only way is through the functions', direct.length === 0, direct)
  check('time zones, held badges and starting an import stay with full administrators', (await code(() => member(stronger, () => q("select public.set_venue_time_zone($1, 'America/Chicago')", [empty])))) === '42501'
    && (await code(() => member(stronger, () => q('select public.admin_badge_holds()')))) === '42501' && (await code(() => member(stronger, () => q("select public.my_features()")))) !== '42501')

  // Merging and deleting
  const bin = 'efac0000-0000-4000-8000-00000000b002'
  await db.query("insert into public.shows (id, title, date_time, time_local, venue, city, venue_id, recycled_at) values ($1, 'Private Rehearsal', now() + interval '20 days', '20:00', 'Permission Hall Annex', 'Permission City', $2, now())", [bin, copy])
  const drop = (who, id) => member(who, async () => (await one('select public.delete_unused_venue($1) r', [id])).r)
  const merge = (who, shows) => member(who, async () => (await one('select public.merge_venues($1, $2, $3) r', [copy, hall, shows])).r)
  for (const [who, name] of [[manager, 'managing venues'], [other, 'every other permission'], [plain, 'no permission'], [suspended, 'a suspended account']])
    check(`${name} is not enough to merge or delete`, (await code(() => drop(who, empty))) === '42501' && (await code(() => merge(who, 1))) === '42501')
  check('the server’s key cannot delete one through the function either', (await code(() => server(() => q('select public.delete_unused_venue($1)', [empty])))) === '42501')
  check('a venue that only a show in the recycling bin uses is kept', await drop(stronger, copy) === 'in_use' && await drop(admin, copy) === 'in_use')
  check('the table itself lets nobody delete, a full administrator included', (await code(() => member(stronger, () => q('delete from public.venues where id = $1', [empty])))) === '42501' && (await code(() => member(admin, () => q('delete from public.venues where id = $1', [empty])))) === '42501')
  check('one that nothing uses is deleted, and a second time it is gone', await drop(stronger, empty) === 'deleted' && await drop(stronger, empty) === 'not_found')
  const dropped = await event(empty)
  check('the audit log says by which permission it was deleted', dropped?.actor_id === stronger && dropped.permission === 'venues.merge', dropped)
  const stale = await merge(stronger, 7), done = await merge(stronger, 0)
  check('merging checks the number of shows, takes one in the recycling bin along and names none', !JSON.stringify([stale, done]).includes('Rehearsal') && stale.status === 'stale' && done.status === 'merged' && (await one('select venue_id v from public.shows where id = $1', [bin])).v === hall, [stale, done])
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}

/** Groups by a delegate, on their own session (MIG-163). */
export async function groupPermissionsChecks(db, ok) {
  const { one, q, member, server, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`groups by permission: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)
  const { admin, member: plain, suspended, manager, stronger, other } = ACCESS
  const code = async (fn) => (await failure(fn))?.code ?? null
  const make = async (name, type = 'festival') => (await db.query('insert into public.show_series (name, type) values ($1, $2) returning id', [name, type])).rows[0].id
  const show = async (n, series) => (await db.query("insert into public.shows (title, date_time, time_local, venue, city, series_id) values ($1, now() + interval '20 days', '20:00', 'Hall', 'City', $2) returning id", [`Permission Show ${n}`, series])).rows[0].id
  const fest = await make('Permission Festival'), bare = await make('Festival Without Expenses'), tour = await make('Permission Tour', 'tour'), empty = await make('Empty Group', null)
  const first = await show(1, null), second = await show(2, tour)
  await holdPermissions(db, manager, ['groups.manage']); await holdPermissions(db, stronger, ['groups.manage', 'groups.delete']); await holdPermissions(db, suspended, ['groups.manage', 'groups.delete'])
  await holdPermissions(db, other, ['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'venues.manage', 'venues.merge', 'shows.manage', 'shows.recycle'])
  const last = (type, id) => one("select e.actor_id, e.actor_is_admin, e.permission, c.changes, c.operation from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = $1 and c.entity_id = $2 order by c.id desc limit 1", [type, id])

  // Which group an existing show is in
  const put = (who, id, series) => member(who, () => q('update public.shows set series_id = $2 where id = $1 returning id', [id, series]))
  check('a delegate puts a show into a group and moves one from another', (await put(manager, first, fest)).length === 1 && (await put(manager, second, fest)).length === 1)
  const moved = await last('show', second)
  check('the audit log names the delegate, the permission and both groups', moved?.actor_id === manager && !moved.actor_is_admin && moved.permission === 'groups.manage' && moved.changes.series_id.from.name === 'Permission Tour', moved)
  await put(manager, second, null)
  for (const [who, name] of [[plain, 'a member'], [other, 'a delegate of every other area']]) check(`${name} does not`, (await code(() => put(who, first, null))) === '42501')
  check('nor does a suspended member who still holds the permissions', (await member(suspended, () => q('update public.shows set series_id = null where id = $1 returning id', [first])).catch((error) => (error.code === '42501' ? [] : [error]))).length === 0 && (await one('select series_id s from public.shows where id = $1', [first])).s === fest)

  // The look and the information of a festival, by the table rules
  const look = (who, accent) => member(who, () => q('insert into public.festival_branding (series_id, accent) values ($1, $2) on conflict (series_id) do update set accent = excluded.accent returning series_id', [fest, accent]))
  const info = (who, title) => member(who, () => q("insert into public.festival_info_items (series_id, kind, title) values ($1, 'map', $2) returning id", [fest, title]))
  await look(manager, '#112233'); const [{ id: entry }] = await info(manager, 'Secret Gate')
  const noted = await last('group', fest)
  check('a delegate sets the color and adds information; the log says what was changed, never the text', noted?.actor_id === manager && noted.permission === 'groups.manage' && noted.changes.festival_information?.to === 'Entry added' && !JSON.stringify(noted).includes('Secret Gate'), noted)
  check('changing and removing an entry are noted too', (await member(manager, () => q("update public.festival_info_items set title = 'Gate' where id = $1 returning id", [entry]))).length === 1 && (await last('group', fest)).changes.festival_information.to === 'Entry changed')
  const count = async () => Number((await one("select count(*) n from private.audit_changes where entity_type = 'group' and entity_id = $1", [fest])).n)
  const before = await count(); await look(manager, '#112233')
  check('saving the same again is no change', await count() === before)
  for (const [who, name] of [[plain, 'a member'], [suspended, 'a suspended member who still holds the permissions'], [other, 'a delegate of every other area']]) {
    const changed = [...await member(who, () => q("update public.festival_info_items set title = 'x' where series_id = $1 returning id", [fest])), ...await member(who, () => q("update public.festival_branding set accent = '#000000' where series_id = $1 returning series_id", [fest])),
      ...await member(who, () => q('delete from public.festival_info_items where series_id = $1 returning id', [fest])), ...await member(who, () => q('delete from public.festival_branding where series_id = $1 returning series_id', [fest]))]
    check(`${name} changes neither`, changed.length === 0 && (await code(() => info(who, 'x'))) === '42501' && (await code(() => look(who, '#000000'))) === '42501', changed)
  }
  check('the look keeps to trusted pictures and the information to https, also past the form', (await code(() => member(manager, () => q("update public.festival_branding set logo_url = 'https://evil.example/x.png' where series_id = $1", [fest])))) === '23514'
    && (await code(() => member(manager, () => q("update public.festival_info_items set url = 'http://hall.example' where series_id = $1", [fest])))) === '23514')
  check('a full administrator changes them as before, noted without a permission', (await look(admin, '#445566')).length === 1 && (await last('group', fest)).permission === null && (await last('group', fest)).actor_id === admin)

  // Deleting
  const drop = (who, id) => member(who, async () => (await one('select public.delete_group($1) r', [id])).r)
  for (const [who, name] of [[manager, 'managing groups'], [other, 'every other permission'], [plain, 'no permission'], [suspended, 'a suspended account']]) check(`${name} is not enough to delete a group`, (await code(() => drop(who, empty))) === '42501')
  check('nor is the server’s key', (await code(() => server(() => q('select public.delete_group($1)', [empty])))) === '42501')
  check('the table itself lets nobody delete, a full administrator included', (await code(() => member(stronger, () => q('delete from public.show_series where id = $1', [empty])))) === '42501' && (await code(() => member(admin, () => q('delete from public.show_series where id = $1', [empty])))) === '42501')
  await db.query("insert into public.festival_costs (series_id, user_id, category, amount_minor) values ($1, $2, (enum_range(null::public.cost_category))[1], 5000)", [fest, plain])
  await db.query("update public.show_series set type = 'tour' where id = $1", [fest])
  const renamed = await drop(stronger, fest)
  await db.query("update public.show_series set type = 'festival' where id = $1", [fest])
  check('a festival stays, with the same answer without expenses and for one that is called a tour now, and nothing of the expenses goes', await drop(stronger, bare) === 'festival' && renamed === 'festival' && await drop(stronger, fest) === 'festival' && Number((await one('select count(*) n from public.festival_costs where series_id = $1', [fest])).n) === 1)
  const former = (await one("insert into public.show_series (name, type) values ('Former Fest', 'festival') returning id")).id
  await member(plain, () => q("update public.show_series set type = 'tour' where id = $1", [former]))
  await member(stronger, () => q("update public.show_series set type = 'other' where id = $1", [former]))
  check('nor does calling it a tour first help, for one without expenses: the answer is the same', await drop(stronger, former) === 'festival' && (await q('select 1 from public.show_series where id = $1', [former])).length === 1)
  const binned = await show(3, tour)
  await db.query('update public.shows set recycled_at = now() where id = $1', [binned])
  check('one with a show in the recycling bin stays', await drop(stronger, tour) === 'recycled_show')
  await db.query('update public.shows set recycled_at = null where id = $1', [binned])
  check('any other is deleted and its show stays, without a group', await drop(stronger, tour) === 'deleted' && (await one('select series_id s from public.shows where id = $1', [binned])).s === null && await drop(stronger, tour) === 'not_found')
  const dropped = await last('group', tour), left = await last('show', binned)
  check('both stand in the audit log by the permission to delete', dropped?.operation === 'deleted' && dropped.actor_id === stronger && dropped.permission === 'groups.delete' && left?.permission === 'groups.delete', [dropped, left])
  check('a full administrator deletes that festival as before', await drop(admin, fest) === 'deleted' && Number((await one('select count(*) n from public.festival_info_items where series_id = $1', [fest])).n) === 0)
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}

/** Shows by a delegate, on their own session (MIG-164). */
export async function showPermissionsChecks(db, ok) {
  const { one, q, member, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`shows by permission: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedAccessRoles(db)
  const { admin, member: plain, suspended, manager, stronger, other } = ACCESS
  const code = async (fn) => (await failure(fn))?.code ?? null
  const make = async (n) => (await db.query("insert into public.shows (title, date_time, time_local, venue, city) values ($1, now() + interval '20 days', '20:00', 'Hall', 'City') returning id", [`Managed Show ${n}`])).rows[0].id
  const show = await make(1), second = await make(2)
  await holdPermissions(db, manager, ['shows.manage']); await holdPermissions(db, stronger, ['shows.manage', 'shows.recycle']); await holdPermissions(db, suspended, ['shows.manage', 'shows.recycle'])
  await holdPermissions(db, other, ['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'venues.manage', 'venues.merge', 'groups.manage', 'groups.delete'])
  const others = [[plain, 'a member'], [suspended, 'a suspended member who still holds the permissions'], [other, 'a delegate of every other area']]
  const last = (id) => one("select e.actor_id, e.actor_is_admin, e.permission, c.changes from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'show' and c.entity_id = $1 order by c.id desc limit 1", [id])

  // The list and Concert Day details
  const list = (who) => member(who, async () => (await one("select public.admin_show_directory('{}') l")).l)
  check('a delegate sees the list', (await list(manager)).total >= 2)
  const details = (who, text) => member(who, () => q('select public.save_show_companion($1, $2, false)', [show, text]))
  await details(manager, 'Bring cash')
  const noted = await last(show)
  check('and writes the Concert Day details; the log says that, by which permission, and not the text', noted?.actor_id === manager && noted.permission === 'shows.manage' && noted.changes.day_of?.to === 'Changed' && !JSON.stringify(noted).includes('cash'), noted)
  const direct = (who) => member(who, () => q("update public.show_companion set details = 'x' where show_id = $1 returning show_id", [show]))
  for (const [who, name] of others) check(`${name} does neither, nor past the function`, (await code(() => list(who))) === '42501' && (await code(() => details(who, 'x'))) === '42501' && (await direct(who)).length === 0
    && (await code(() => member(who, () => q('insert into public.show_companion (show_id, details) values ($1, $2)', [second, 'x'])))) === '42501')
  // One detail alone, as the dialog saves it when only one was changed: the other stays, and the log says the same.
  await member(manager, () => q('update public.show_companion set hidden = true where show_id = $1', [show]))
  const alone = await last(show)
  check('one of the two Concert Day details is written alone, and noted the same', (await one('select details, hidden from public.show_companion where show_id = $1', [show])).details === 'Bring cash'
    && alone.actor_id === manager && alone.permission === 'shows.manage' && alone.changes.day_of?.to === 'Changed', alone)
  await details(admin, 'Bring a coat')
  check('a full administrator writes them as before', (await last(show)).actor_id === admin && (await last(show)).permission === null)

  // Presales: one's own as every member, those of others with the permission
  const presale = (who, id, provider = 'Tickets') => member(who, async () => (await one("select public.save_show_presale($1, $2, 'artist', now() + interval '5 days', 'America/New_York', $3, null, null) id", [show, id, provider])).id)
  const cancel = (who, id) => member(who, () => q('select public.cancel_show_presale($1)', [id]))
  const manages = (who, id) => member(who, async () => (await q('select * from public.list_show_presales($1)', [show])).find((row) => row.id === id)?.can_manage)
  const own = await presale(plain, null), before = await last(show)
  check('a member adds a presale and may change it; that is not administration and in no log', await manages(plain, own) === true && await presale(plain, own, 'Box office') === own && same(await last(show), before))
  check('another member, and a delegate of other areas, may not', await manages(other, own) === false && (await code(() => presale(other, own))) === '42501' && (await code(() => cancel(other, own))) === '42501')
  check('a delegate for shows changes it, and the log says so', await manages(manager, own) === true && await presale(manager, own, 'Fan club') === own && (await last(show)).changes.presale?.to === 'Changed' && (await last(show)).actor_id === manager && (await last(show)).permission === 'shows.manage', await last(show))
  await cancel(manager, own)
  const cancelled = await last(show)
  check('and cancels it, once', cancelled.changes.presale?.to === 'Cancelled' && (await one('select cancelled_at c from public.presales where id = $1', [own])).c !== null)

  // The recycling bin
  const recycle = (who, ids = [second]) => member(who, async () => (await one('select public.recycle_shows($1, null) r', [ids])).r)
  const restore = (who) => member(who, async () => (await one('select public.restore_recycled_shows($1) r', [[second]])).r)
  const bin = (who) => member(who, async () => (await one("select public.admin_recycled_shows('{}') r")).r)
  const preview = (who) => member(who, async () => (await one('select public.admin_show_recycle_preview($1) r', [[second]])).r)
  for (const [who, name] of [...others, [manager, 'managing shows alone']]) check(`${name} opens no recycling bin and moves nothing`, (await Promise.all([recycle, restore, bin, preview].map((call) => code(() => call(who))))).every((answer) => answer === '42501'))
  await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [second, plain])
  const held = await preview(stronger)
  check('what a show holds is told in numbers, without names', held.shows[0].rsvps === 1 && !JSON.stringify(held).includes('Access member') && !JSON.stringify(held).includes(plain), held)
  const moved = await recycle(stronger), note = await last(second)
  check('a delegate with the stronger permission moves a show there, and the log says by which', moved.status === 'recycled' && note.actor_id === stronger && note.permission === 'shows.recycle', [moved, note])
  const seen = await bin(stronger), listed = seen.shows.find((row) => row.id === second)
  check('the bin names who moved it, and nobody with records in it', listed?.rsvps === 1 && !JSON.stringify({ ...listed, recycled_by: null }).includes('Access member'), listed)
  check('members no longer see it', (await member(plain, () => q('select id from public.shows where id = $1', [second]))).length === 0)
  check('deleting for good stays with full administrators', (await code(() => member(stronger, () => q('select public.purge_recycled_shows($1)', [[second]])))) === '42501' && (await member(stronger, () => q('delete from public.shows where id = $1 returning id', [show]))).length === 0)
  check('and it comes back exactly as it was', (await restore(stronger)).status === 'restored' && Number((await one("select count(*) n from public.rsvps where show_id = $1 and status = 'going'", [second])).n) === 1)
  const { n, a } = await one("select pronargs n, (select string_agg('null::' || format_type(t, null), ', ' order by o) from unnest(p.proargtypes) with ordinality x (t, o)) a from pg_proc p where p.oid = 'public.set_show_lifecycle'::regproc")
  check('postponing and cancelling stay with full administrators', n > 0 && (await code(() => member(stronger, () => q(`select public.set_show_lifecycle(${a})`)))) === '42501')
  for (const who of ['admin', 'manager', 'stronger', 'other', 'suspended']) await holdPermissions(db, ACCESS[who], [])
}
