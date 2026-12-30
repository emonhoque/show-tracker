// Every table and function of the public schema, asked for directly at the Data API: signed out, and by a member who is no administrator. Called by
// localreg.mjs with its helpers; not run on its own. The ACL guard there says which privileges exist; this says what a real session can do with them,
// and it reads the list of tables and functions from the database, so a new one is swept without being named here.

/** Tables whose rows of other members a member may read: attendance and what the community shares (docs: V2 access matrix). Everything else is the owner's. */
const SHARED = new Set(['companion_arrivals', 'companion_set_picks', 'member_usernames', 'rsvp_guests', 'rsvps', 'show_ticket_status', 'user_artists'])
/** Functions a signed-out visitor may call: the sign-up page needs them. */
const SIGNED_OUT = ['get_registration_mode', 'invitation_preview']
/** Functions that look at the caller's role and answer an ordinary member too. */
const ALSO_FOR_MEMBERS = new Set(['cancel_show_presale', 'journal_access', 'list_show_presales', 'member_badges', 'member_hall_of_fame', 'my_admin_access', 'my_features', 'save_show_presale', 'show_sets_of_the_night', 'studio_access', 'venue_guide_access'])

export async function authorizationSweep({ rec, rows, rest, rpc, member }) {
  const tables = rows(`select c.relname as name, exists (select 1 from information_schema.columns i where i.table_schema = 'public' and i.table_name = c.relname and i.column_name = 'user_id') as owned,
      (select string_agg(p.column_name, ',' order by p.column_name) from information_schema.column_privileges p
        where p.grantee = 'authenticated' and p.table_schema = 'public' and p.table_name = c.relname and p.privilege_type = 'UPDATE') as writable
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p', 'v') order by 1`)
  const functions = rows(`select p.proname as name, coalesce((select array_agg(x.n) from unnest(p.proargnames[1:p.pronargs]) x(n)), '{}') as args,
      has_function_privilege('authenticated', p.oid, 'execute') as member, p.prosrc ~ 'is_admin|private\\.(may|require_permission|require_badge_revoker|correction_kinds)\\(' as admin
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prorettype <> 'trigger'::regtype and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1`)
  const nothing = (args) => Object.fromEntries(args.map((name) => [name, null]))
  const written = (answer) => (answer.status < 300 ? (Array.isArray(answer.json) ? answer.json.length : 1) : 0)

  // Signed out: no table answers, and no function but the two of the sign-up page.
  const open = []
  for (const { name } of tables) if ((await rest(`/${name}?limit=1`)).status < 400) open.push(name)
  for (const { name, args } of functions) if (!SIGNED_OUT.includes(name) && (await rpc(name, nothing(args))).status < 400) open.push(`${name}()`)
  rec('LR-170', 'a signed-out caller reads no table and calls no function but the two of the sign-up page', open.length === 0, `${tables.length} tables, ${functions.length} functions; open: ${open.join(', ') || 'none'}`)

  // Another member's rows: read only where the community shares them, and never changed or deleted.
  const read = [], changed = []
  let foreign = 0
  for (const { name, writable } of tables.filter((table) => table.owned)) {
    const others = `user_id=neq.${member.id}`
    if (rows(`select 1 from public.${name} where user_id <> '${member.id}' limit 1`).length) foreign++
    const seen = await rest(`/${name}?${others}&select=user_id&limit=1`, { token: member.token })
    if (seen.status < 400 && seen.json?.length && !SHARED.has(name)) read.push(name)
    const headers = { Prefer: 'return=representation' }
    if (written(await rest(`/${name}?${others}&select=user_id`, { method: 'DELETE', token: member.token, headers }))) changed.push(`${name} deleted`)
    for (const column of (writable ?? '').split(',').filter(Boolean).slice(0, 1)) {
      const value = rows(`select to_jsonb(${column}) as v from public.${name} where user_id <> '${member.id}' limit 1`)[0]?.v ?? null
      if (written(await rest(`/${name}?${others}&select=user_id`, { method: 'PATCH', token: member.token, headers, body: { [column]: value } }))) changed.push(`${name} changed`)
    }
  }
  rec('LR-171', "another member's rows are read only in the shared tables, and changed or deleted in none", foreign > 10 && read.length === 0 && changed.length === 0,
    `${tables.filter((table) => table.owned).length} tables with an owner, ${foreign} of them holding rows of others; read: ${read.join(', ') || 'none'}; written: ${changed.join(', ') || 'none'}`)

  // Functions that are not for members, and those for administrators, refuse with the same answer whatever they are sent.
  const passed = []
  for (const { name, args, member: callable, admin } of functions) {
    if (callable && (!admin || ALSO_FOR_MEMBERS.has(name))) continue
    const answer = await rpc(name, nothing(args), member.token)
    if (answer.json?.code !== '42501') passed.push(`${name} ${answer.status} ${answer.json?.code ?? ''}`)
  }
  rec('LR-172', 'an ordinary member is refused by every function of the server and of administrators', passed.length === 0, passed.join(', ') || 'all refused')
}
