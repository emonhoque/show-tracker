// What a member may administer and what a member reports as wrong, through the real API (V2.3.6, FT-0408 and FT-0409). Called by localreg.mjs with its
// helpers; not run on its own. tests/db/features/admin-permissions-database.mjs and corrections-database.mjs prove the rules one session at a time; this
// proves what only a real server can: a token that was issued before a right was given or taken, and requests that arrive at the same moment.
/** A refusal or an answer in a word or two, for the report. */
const summaryOf = ({ status, json }) => `${status} ${json?.code ?? json?.status ?? ''}`.trim()

export async function delegatedAdministration({ rec, psql, psqlAsync, rows, rest, rpc, invited, admin, signIn, password }) {
  const dana = await invited('delegate-dana@example.test'), eric = await invited('delegate-eric@example.test')
  const venue = (name) => psql(`insert into public.venues (name, city) values ('${name}', 'Lakeport') returning id`).split('\n')[0]
  const [hall, spare, empty] = [venue('Delegate Hall'), venue('Delegate Hall Two'), venue('Delegate Empty')]
  const artist = psql("insert into public.artists (artist_name, is_active) values ('Delegate Artist', false) returning id").split('\n')[0]
  const give = (permissions, expected, member = dana.id, token = admin) => rpc('set_admin_permissions', { p_member: member, p_permissions: permissions, p_expected: expected }, token)
  const refused = ({ json }) => json?.code === '42501'
  const alias = (name) => rpc('add_venue_alias', { p_venue_id: hall, p_alias: name }, dana.token)

  // The same token before, with and after the right.
  const before = await alias('Before'), given = await give(['venues.manage'], []), during = await alias('During')
  const others = await Promise.all([
    rpc('merge_venues', { p_source: spare, p_target: hall, p_expected_shows: 0 }, dana.token), rpc('delete_unused_venue', { p_id: empty }, dana.token),
    rpc('delete_unused_artist', { p_artist_id: artist }, dana.token), rpc('admin_audit_log', { p_filter: {} }, dana.token), rpc('admin_access_overview', {}, dana.token),
    rpc('admin_secret_badges', {}, dana.token), rpc('admin_show_directory', { p: {} }, dana.token),
    give(['venues.manage', 'venues.merge'], ['venues.manage'], dana.id, dana.token), give(['venues.manage'], [], eric.id, dana.token), rpc('add_venue_alias', { p_venue_id: hall, p_alias: 'Eric' }, eric.token),
  ])
  const tables = await Promise.all(['admin_permissions', 'feature_access', 'feature_previews', 'correction_requests', 'audit_events'].map((table) => rest(`/${table}?select=*`, { token: dana.token })))
  const left = Number(psql(`select count(*) from public.venues where id in ('${spare}', '${empty}')`))
  rec('LR-176', 'a permission works at once with the token a member already has, for its own area alone: merging, deleting, other areas, the audit log and giving rights stay closed, and so do the tables behind it',
    refused(before) && given.json?.status === 'updated' && during.status < 300 && others.every(refused) && tables.every(({ status }) => status >= 400) && left === 2,
    JSON.stringify({ before: summaryOf(before), given: summaryOf(given), during: summaryOf(during), others: others.map(summaryOf), tables: tables.map((one) => one.status), left }))

  // Suspended, back, and taken away: each at once, whatever the token says.
  psql(`update auth.users set banned_until = now() + interval '1 day' where id = '${dana.id}'`)
  const suspended = await alias('Suspended')
  psql(`update auth.users set banned_until = null where id = '${dana.id}'`)
  const back = await alias('Back'), taken = await give([], ['venues.manage']), after = await alias('After')
  rec('LR-177', 'a suspended member has none of their permissions while suspended, and one taken away ends with the next request, with the same token',
    refused(suspended) && back.status < 300 && taken.json?.status === 'updated' && refused(after), JSON.stringify([suspended, back, taken, after].map(summaryOf)))

  // Two administrators at once: the second is told that it changed, nothing is lost silently.
  const race = await Promise.all([give(['venues.manage'], []), give(['artists.manage'], [])])
  const held = rows(`select permission from private.admin_permissions where user_id = '${dana.id}'`).map((row) => row.permission)
  const won = race.filter(({ json }) => json?.status === 'updated').length, stale = race.filter(({ json }) => json?.hint === 'stale').length
  const kept = rows(`select operation, changes -> 'permissions' as p from private.audit_changes where entity_type = 'member_permissions' and entity_id = '${dana.id}' order by id`)
  rec('LR-178', 'of two changes to one person at the same moment one is saved and the other is told; each saved change is in the audit log', won === 1 && stale === 1 && held.length === 1 && kept.length === 3,
    JSON.stringify({ race: race.map(summaryOf), held, kept }))
  await give(['venues.manage'], held)

  // One report however often it is sent at once; the limit holds; only whoever looks after that kind of record sees it.
  const send = (who, id, value) => rpc('send_correction', { p_kind: 'venue', p_id: id, p_topic: 'alias', p_proposed: { value }, p_note: `private words of ${value}`, p_source_url: null }, who.token)
  const closedToAll = await send(eric, hall, 'Too early'), { revision } = (await rpc('admin_features', {}, admin)).json
  const both = await Promise.all(['a', 'b'].map(() => rpc('apply_feature_changes', { p_revision: revision, p_changes: [{ feature: 'corrections', audience: 'everyone' }] }, admin)))
  rec('LR-183', 'corrections are turned off after the update and refuse a member; of two saves made on the same page one is applied and the other is told that it changed',
    closedToAll.json?.hint === 'feature_off' && both.filter(({ json }) => json?.status === 'updated').length === 1 && both.filter(({ json }) => json?.hint === 'stale').length === 1, JSON.stringify({ closedToAll: summaryOf(closedToAll), both: both.map(summaryOf) }))
  const same = (await Promise.all([1, 2, 3].map(() => send(eric, hall, 'Old Hall')))).map(({ json }) => json?.status).sort().join()
  const more = Array.from({ length: 12 }, (_, i) => venue(`Delegate Corner ${i}`)), many = (await Promise.all(more.map((id) => send(eric, id, 'Corner')))).map(({ json }) => json?.status)
  const open = Number(psql(`select count(*) from private.correction_requests where requester = '${eric.id}' and state = 'open'`))
  const queue = await rpc('admin_corrections', { p_state: 'open', p_kind: null, p_limit: 50, p_id: null }, dana.token), own = await rpc('my_corrections', {}, eric.token), none = await rpc('my_corrections', {}, dana.token)
  const closed = await rpc('admin_corrections', { p_state: 'open', p_kind: null, p_limit: 50, p_id: null }, eric.token)
  rec('LR-179', 'the same report sent three times at once is one, ten can be open however many arrive together, and only whoever looks after venues reads them',
    same === 'already_yours,already_yours,sent' && open === 10 && many.filter((one) => one === 'too_many_open').length === 3 && JSON.stringify(queue.json).includes('private words of Old Hall') && own.json?.length === 10 && none.json?.length === 0 && refused(closed),
    JSON.stringify({ same, many, open, own: own.json?.length, none: none.json?.length, queue: queue.status, closed: summaryOf(closed) }))

  // Two people answer at once: one answer, one notification. An artist permission answers nothing about venues.
  const one = own.json.find(({ record_label: label }) => label === 'Delegate Hall').id
  await give(['artists.manage'], [], eric.id)
  const wrong = await rpc('answer_correction', { p_id: one, p_state: 'done', p_reason: null }, eric.token)
  const answers = await Promise.all([rpc('answer_correction', { p_id: one, p_state: 'done', p_reason: null }, dana.token), rpc('answer_correction', { p_id: one, p_state: 'declined', p_reason: 'No' }, admin)])
  const told = Number(psql(`select count(*) from public.notifications where user_id = '${eric.id}' and category = 'corrections'`)), said = (await rpc('my_corrections', {}, eric.token)).json.find(({ id }) => id === one)
  const names = JSON.stringify(said).includes(dana.id), logged = rows(`select e.permission, e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = '${one}'`)
  rec('LR-180', 'two answers at the same moment are one answer and one notification, which does not say who answered; another kind of permission cannot answer',
    wrong.json?.status === 'not_found' && answers.filter(({ json }) => ['done', 'declined'].includes(json?.status)).length === 1 && answers.filter(({ json }) => json?.status === 'answered').length === 1 && told === 1 && ['done', 'declined'].includes(said.state) && !names && logged.length === 1,
    JSON.stringify({ wrong: summaryOf(wrong), answers: answers.map(summaryOf), told, state: said.state, names, logged }))

  // The accounts go, and their rights and reports with them.
  await give([], ['artists.manage'], eric.id)
  await rpc('set_my_username', { p_username: 'delegate_eric' }, eric.token)
  const digest = (await rpc('admin_member_removal_preview', { p_user: eric.id }, admin)).json?.digest
  const removed = (await rpc('admin_remove_member', { p_user: eric.id, p_confirm: 'delegate_eric', p_digest: digest }, admin)).json?.status
  const reports = Number(psql(`select count(*) from private.correction_requests where requester = '${eric.id}' or requester is null`))
  await give([], ['venues.manage'])
  rec('LR-181', 'removing a member removes what they reported', removed === 'removed' && reports === 0, JSON.stringify({ removed, reports }))

  // "Preview for me" on two devices of one administrator, beside another administrator, and a role that is taken away in the moment a preview is saved.
  const pass = password(), finn = await invited('delegate-finn@example.test', pass), phone = await signIn('delegate-finn@example.test', pass)
  const studio = async (token) => (await rpc('my_features', {}, token)).json?.studio
  const preview = async (token, on) => { const { revision: seen } = (await rpc('admin_features', {}, admin)).json; return rpc('apply_feature_changes', { p_revision: seen, p_changes: [{ feature: 'studio', preview: on }] }, token) }
  const member = await preview(finn.token, true)
  psql(`insert into public.app_admins (user_id) values ('${finn.id}')`)
  const chosen = await preview(finn.token, true), seenBy = await Promise.all([finn.token, phone.token, admin, dana.token].map(studio))
  const ended = await preview(phone.token, false), after2 = await Promise.all([finn.token, phone.token].map(studio)), left2 = []
  for (let i = 0; i < 4; i += 1) {
    psql(`insert into public.app_admins (user_id) values ('${finn.id}') on conflict do nothing`)
    const [saved] = await Promise.all([preview(finn.token, true), psqlAsync(`select pg_sleep(${i * 0.03}); delete from public.app_admins where user_id = '${finn.id}'`)])
    left2.push([saved.json?.status ?? saved.json?.code, Number(psql(`select count(*) from private.feature_previews where user_id = '${finn.id}'`))])
  }
  psql(`insert into public.app_admins (user_id) values ('${finn.id}')`)
  const back2 = await studio(phone.token)
  psql(`delete from public.app_admins where user_id = '${finn.id}'`)
  rec('LR-184', 'a preview turned on with one sign-in is there with another of the same administrator and for nobody else, ends the same way, and leaves nothing behind when the role is taken away, also in the same moment',
    refused(member) && chosen.json?.status === 'updated' && seenBy.join() === 'preview,preview,off,off' && ended.json?.status === 'updated' && after2.join() === 'off,off' && left2.every(([word, count]) => ['updated', '42501'].includes(word) && count === 0) && back2 === 'off',
    JSON.stringify({ member: summaryOf(member), chosen: summaryOf(chosen), seenBy, ended: summaryOf(ended), after2, left2, back2 }))
}
