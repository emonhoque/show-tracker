import { dbSession } from '../../helpers/database/db-session.mjs'
// Bundle 1 database checks inside the canonical database suite. All data is synthetic.
//   WP-02 (MIG-053): the artist identity guard: members cannot write a Spotify identity, the decision record, the guarded
//   creation function, the administrator link function and the review list.
//   G-07a (MIG-054): the retired Discord RSVP synchronization can no longer change attendance, tickets or expenses, and the
//   Discord tables are no longer writable by the service role, while Show Tracker's own RSVP behaviour and the music and
//   presale bot tables are unchanged.

const ADMIN = 'a5300000-0000-4000-8000-0000000000ad'
const MEMBER = 'a5300000-0000-4000-8000-0000000000b1'
const OTHER = 'a5300000-0000-4000-8000-0000000000b2'
const SPOT = (n) => `WP02spotifyid${String(n).padStart(9, '0')}` // 22 characters of [A-Za-z0-9]

function helpers(db) {
  const { q, one, as, failure } = dbSession(db)
  return {
    q, one, as, failure,
    admin: (fn) => as('authenticated', ADMIN, fn),
    member: (fn) => as('authenticated', MEMBER, fn),
    other: (fn) => as('authenticated', OTHER, fn),
    server: (fn) => as('service_role', null, fn),
  }
}

async function seedPeople(db) {
  if ((await db.query('select 1 from auth.users where id = $1', [ADMIN])).rows.length) return
  const make = async (id, email, token, name) => {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  await make(ADMIN, 'wp02admin@example.test', 'wp02a', 'Ada Admin')
  await make(MEMBER, 'wp02member@example.test', 'wp02m', 'Mia Member')
  await make(OTHER, 'wp02other@example.test', 'wp02o', 'Ole Other')
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
}

const code = (e) => e?.code ?? null
const message = (e) => e?.message ?? ''

// ---------------------------------------------------------------------------------------------------------------------
// WP-02
// ---------------------------------------------------------------------------------------------------------------------
export async function wp02DatabaseChecks(db, ok) {
  const { q, one, as, failure, admin, member, server } = helpers(db)
  await seedPeople(db)
  const refused = (e, re) => e !== null && re.test(message(e))

  // -- The guard is wired and unreachable ------------------------------------------------------------------------------
  const guard = await q(`select t.tgname, t.tgenabled, (t.tgtype & 2) <> 0 as before_row, (t.tgtype & 4) <> 0 as on_insert, (t.tgtype & 16) <> 0 as on_update,
      p.prosecdef, p.proconfig
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'public.artists'::regclass and not t.tgisinternal and p.proname = 'guard_artist_spotify_identity'`)
  ok('exactly one enabled BEFORE INSERT OR UPDATE guard trigger on artists, SECURITY INVOKER with an empty search_path',
    guard.length === 1 && guard[0].tgenabled === 'O' && guard[0].before_row && guard[0].on_insert && guard[0].on_update && guard[0].prosecdef === false &&
    JSON.stringify(guard[0].proconfig) === '["search_path=\\"\\""]')
  ok('no API role can execute the guard function directly',
    (await q(`select bool_or(has_function_privilege(r, 'private.guard_artist_spotify_identity()', 'execute')) any_exec from unnest(array['anon','authenticated','service_role','public']) r`))[0].any_exec === false)

  // -- A member cannot set, change or clear a Spotify identity -----------------------------------------------------------
  const owned = (await one(`insert into artists(artist_name, spotify_id, spotify_url, is_active) values ('Owned By Spotify', $1, $2, false) returning id`,
    [SPOT(1), `https://open.spotify.com/artist/${SPOT(1)}`])).id
  const manual = (await one(`insert into artists(artist_name, is_active, created_by) values ('Manual Artist', false, $1) returning id`, [MEMBER])).id
  const memberTry = (sql, params) => member(() => failure(() => db.query(sql, params)))
  ok('a member cannot insert an artist with a Spotify id (42501)',
    refused(await memberTry('insert into artists(artist_name, spotify_id, is_active) values ($1, $2, false)', ['Blocked One', SPOT(2)]), /Only administrators can link/) &&
    code(await memberTry('insert into artists(artist_name, spotify_id, is_active) values ($1, $2, false)', ['Blocked One', SPOT(2)])) === '42501')
  ok('a member cannot insert an artist with only a Spotify link',
    refused(await memberTry('insert into artists(artist_name, spotify_url, is_active) values ($1, $2, false)', ['Blocked Two', `https://open.spotify.com/artist/${SPOT(3)}`]), /Only administrators can link/))
  ok('a member cannot set a Spotify id on an existing manual artist',
    refused(await memberTry('update artists set spotify_id = $2 where id = $1', [manual, SPOT(4)]), /Only administrators can link/))
  ok('a member cannot set a Spotify link on an existing manual artist',
    refused(await memberTry('update artists set spotify_url = $2 where id = $1', [manual, `https://open.spotify.com/artist/${SPOT(4)}`]), /Only administrators can link/))
  ok('a member cannot replace or clear the Spotify identity of a linked artist',
    refused(await memberTry('update artists set spotify_id = $2 where id = $1', [owned, SPOT(5)]), /Only administrators can link/) &&
    refused(await memberTry('update artists set spotify_id = null where id = $1', [owned]), /Only administrators can link/) &&
    refused(await memberTry('update artists set spotify_url = null where id = $1', [owned]), /Only administrators can link/))
  ok('a refused member write changed nothing',
    (await one('select spotify_id, spotify_url from artists where id = $1', [owned])).spotify_id === SPOT(1) &&
    (await one('select spotify_id from artists where id = $1', [manual])).spotify_id === null &&
    (await one("select count(*)::int c from artists where artist_name like 'Blocked %'")).c === 0)
  ok('a member still creates and edits a manual artist without a Spotify identity',
    await member(async () => {
      const id = (await one(`insert into artists(artist_name, disambiguation, is_active) values ('Member Local', 'Boston', false) returning id`)).id
      await db.query(`update artists set disambiguation = 'Somerville' where id = $1`, [id])
      return (await one('select disambiguation, spotify_id from artists where id = $1', [id])).disambiguation === 'Somerville'
    }))
  ok('an update that leaves the Spotify columns unchanged is not blocked for a member (same value written back)',
    await member(async () => { await db.query('update artists set spotify_id = spotify_id, disambiguation = $2 where id = $1', [manual, 'Cambridge']); return true }).catch(() => false))
  ok('anon cannot write artists at all', (await as('anon', null, () => failure(() => db.query(`insert into artists(artist_name, spotify_id, is_active) values ('Anon', $1, false)`, [SPOT(6)])))) !== null)

  // -- Administrators and the server keep their authority ---------------------------------------------------------------------
  ok('an administrator can set a valid Spotify id on a manual artist and the identity is unique',
    await admin(async () => {
      await db.query('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [manual, SPOT(7), `https://open.spotify.com/artist/${SPOT(7)}`])
      return (await one('select spotify_id from artists where id = $1', [manual])).spotify_id === SPOT(7)
    }))
  ok('an administrator cannot reuse a Spotify id (unique) or write a malformed one (format check)',
    (await admin(() => failure(() => db.query('update artists set spotify_id = $2 where id = $1', [manual, SPOT(1)])))) !== null &&
    (await admin(() => failure(() => db.query(`update artists set spotify_id = '../me/x' where id = $1`, [manual])))) !== null)
  ok('an administrator can clear the identity of an untracked artist',
    await admin(async () => { await db.query('update artists set spotify_id = null, spotify_url = null where id = $1', [manual]); return (await one('select spotify_id from artists where id = $1', [manual])).spotify_id === null }))
  ok('the service role (server code after its own checks) can write the identity',
    await server(async () => {
      const id = (await one(`insert into artists(artist_name, spotify_id, is_active) values ('Server Made', $1, false) returning id`, [SPOT(8)])).id
      await db.query('update artists set image_url = null where id = $1', [id])
      return true
    }))

  // -- The decision record ----------------------------------------------------------------------------------------------------
  const acl = await q(`select r.role,
      has_table_privilege(r.role, 'public.artist_identity_decisions', 'select') s, has_table_privilege(r.role, 'public.artist_identity_decisions', 'insert') i,
      has_table_privilege(r.role, 'public.artist_identity_decisions', 'update') u, has_table_privilege(r.role, 'public.artist_identity_decisions', 'delete') d,
      has_table_privilege(r.role, 'public.artist_identity_decisions', 'truncate') t
    from (select unnest(array['anon','authenticated','service_role','public']) role) r order by r.role`)
  const by = Object.fromEntries(acl.map((r) => [r.role, r]))
  ok('the decision table is backend-only: no API role reads, updates or deletes it; the service role may only insert',
    ['anon', 'authenticated', 'public'].every((r) => !by[r].s && !by[r].i && !by[r].u && !by[r].d && !by[r].t) &&
    by.service_role.i && !by.service_role.s && !by.service_role.u && !by.service_role.d && !by.service_role.t)
  ok('the decision table has row level security on and no policy',
    JSON.stringify(await q(`select relrowsecurity, (select count(*)::int from pg_policy where polrelid = c.oid) policies from pg_class c where oid = 'public.artist_identity_decisions'::regclass`)) === '[{"relrowsecurity":true,"policies":0}]')
  ok('a member cannot read the decision table',
    refused(await member(() => failure(() => db.query('select * from artist_identity_decisions'))), /permission denied/))

  const candidates = [{ id: owned, name: 'Owned By Spotify', disambiguation: null, tier: 'same_name', lineup_count: 2 }]
  const make = (role, actor, spotify, name, cands = candidates) => server(() => one('select public.create_artist_with_decision($1::jsonb, $2, $3, $4::jsonb) r',
    [JSON.stringify({ artist_name: name, spotify_id: spotify, spotify_url: `https://open.spotify.com/artist/${spotify}`, is_active: false, created_by: actor }), actor, role, JSON.stringify(cands)]))
  const memberMade = (await make('member', MEMBER, SPOT(10), 'Split Member')).r
  const adminMade = (await make('administrator', ADMIN, SPOT(11), 'Split Admin')).r
  const rowOf = (id) => one('select * from artist_identity_decisions where id = $1', [id])
  const mDec = await rowOf(memberMade.decision_id)
  const aDec = await rowOf(adminMade.decision_id)
  ok('a member\'s split is created with its decision, open and unreviewed, with the snapshot of what they saw',
    mDec.status === 'open' && mDec.decision === 'separate' && mDec.decided_role === 'member' && mDec.decided_by === MEMBER && mDec.reviewed_at === null &&
    mDec.artist_id === memberMade.artist_id && mDec.spotify_id === SPOT(10) && mDec.candidates[0].id === owned &&
    (await one('select spotify_id, is_active from artists where id = $1', [memberMade.artist_id])).spotify_id === SPOT(10))
  ok('an administrator\'s split is recorded as already confirmed (reviewed by themselves)',
    aDec.status === 'confirmed_separate' && aDec.decided_role === 'administrator' && aDec.reviewed_by === ADMIN && aDec.reviewed_at !== null)
  const countArtists = async () => (await one('select count(*)::int c from artists')).c
  const countDecisions = async () => (await one('select count(*)::int c from artist_identity_decisions')).c
  const a0 = await countArtists(), d0 = await countDecisions()
  const dupe = await failure(() => make('member', MEMBER, SPOT(10), 'Split Again'))
  ok('creation is atomic: a reused Spotify id fails and leaves neither an artist nor a decision',
    dupe !== null && await countArtists() === a0 && await countDecisions() === d0)
  const badRole = await failure(() => make('superuser', MEMBER, SPOT(12), 'Bad Role'))
  const noCands = await failure(() => make('member', MEMBER, SPOT(12), 'No Candidates', []))
  const noSpotify = await failure(() => server(() => one('select public.create_artist_with_decision($1::jsonb, $2, $3, $4::jsonb)',
    [JSON.stringify({ artist_name: 'No Spotify' }), MEMBER, 'member', JSON.stringify(candidates)])))
  const noActor = await failure(() => server(() => one('select public.create_artist_with_decision($1::jsonb, null, $2, $3::jsonb)',
    [JSON.stringify({ artist_name: 'No Actor', spotify_id: SPOT(12) }), 'member', JSON.stringify(candidates)])))
  ok('creation refuses an unknown role, no candidates, no Spotify id, or no person (22023) and writes nothing',
    [badRole, noCands, noSpotify, noActor].every((e) => code(e) === '22023') && await countArtists() === a0 && await countDecisions() === d0)
  const direct = (role, sub) => as(role, sub, () => failure(() => one('select public.create_artist_with_decision($1::jsonb, $2, $3, $4::jsonb)',
    [JSON.stringify({ artist_name: 'Direct Call', spotify_id: SPOT(13) }), MEMBER, 'member', JSON.stringify(candidates)])))
  ok('only the service role can call the creation function (members, administrators and anon are refused) and nothing is written',
    code(await direct('authenticated', MEMBER)) === '42501' && code(await direct('authenticated', ADMIN)) === '42501' && code(await direct('anon', null)) === '42501' &&
    await countArtists() === a0)

  // -- Immutability: never deleted, never rewritten -----------------------------------------------------------------------------
  ok('a decision cannot be deleted, even by the table owner',
    refused(await failure(() => db.query('delete from artist_identity_decisions where id = $1', [memberMade.decision_id])), /never deleted/))
  ok('the snapshot, the author, the spotify id and the decision kind cannot be rewritten',
    refused(await failure(() => db.query(`update artist_identity_decisions set candidates = '[{"id":"x"}]'::jsonb where id = $1`, [memberMade.decision_id])), /cannot be rewritten/) &&
    refused(await failure(() => db.query(`update artist_identity_decisions set decided_by = $2 where id = $1`, [memberMade.decision_id, OTHER])), /cannot be rewritten/) &&
    refused(await failure(() => db.query(`update artist_identity_decisions set spotify_id = $2 where id = $1`, [memberMade.decision_id, SPOT(20)])), /cannot be rewritten/) &&
    refused(await failure(() => db.query(`update artist_identity_decisions set decision = 'link' where id = $1`, [memberMade.decision_id])), /cannot be rewritten|link_is_admin|violates check/))
  ok('a closed decision cannot be reopened or changed',
    refused(await failure(() => db.query(`update artist_identity_decisions set status = 'open', reviewed_at = null where id = $1`, [adminMade.decision_id])), /cannot be rewritten/))
  const tmp = (await make('member', MEMBER, SPOT(14), 'Will Be Deleted')).r
  await db.query('delete from artists where id = $1', [tmp.artist_id])
  ok('deleting the artist later keeps the decision record (the artist reference is cleared)',
    (await one('select artist_id, status from artist_identity_decisions where id = $1', [tmp.decision_id])).artist_id === null)

  // -- Linking an existing manual artist (administrators only) -----------------------------------------------------------------
  const target = (await one(`insert into artists(artist_name, is_active, image_url) values ('Manual Link Target', false, null) returning id`)).id
  const link = (who, id, spotify, expId, expImg, img, cands) => who(() => one('select public.link_artist_spotify($1, $2, $3, $4, $5, $6::jsonb) r',
    [id, spotify, expId, expImg, img, cands === null ? null : JSON.stringify(cands)]))
  ok('a member cannot link (42501) and anon cannot call the function',
    code(await failure(() => link(member, target, SPOT(30), null, null, null, null))) === '42501' &&
    (await failure(() => link((fn) => as('anon', null, fn), target, SPOT(30), null, null, null, null))) !== null &&
    (await failure(() => link(server, target, SPOT(30), null, null, null, null))) !== null)
  ok('a malformed id, an unknown artist and a stale view are refused with a status and change nothing',
    (await link(admin, target, 'not-a-spotify-id', null, null, null, null)).r.status === 'invalid' &&
    (await link(admin, '00000000-0000-4000-8000-000000000000', SPOT(30), null, null, null, null)).r.status === 'not_found' &&
    (await link(admin, target, SPOT(30), SPOT(99), null, null, null)).r.status === 'stale' &&
    (await link(admin, target, SPOT(30), null, 'https://i.scdn.co/image/stale', null, null)).r.status === 'stale' &&
    (await one('select spotify_id from artists where id = $1', [target])).spotify_id === null)
  const clash = (await link(admin, target, SPOT(1), null, null, null, null)).r
  ok('an id already held by another artist is a conflict that names the holder',
    clash.status === 'conflict' && clash.holder.id === owned && clash.holder.artist_name === 'Owned By Spotify')
  const ddBefore = await countDecisions()
  const linked = (await link(admin, target, SPOT(31), null, null, 'https://i.scdn.co/image/linked', null)).r
  ok('an administrator links the manual artist: id, canonical link and image set, no decision recorded when none is given',
    linked.status === 'linked' && await countDecisions() === ddBefore &&
    JSON.stringify(await one('select spotify_id, spotify_url, image_url from artists where id = $1', [target])) ===
      JSON.stringify({ spotify_id: SPOT(31), spotify_url: `https://open.spotify.com/artist/${SPOT(31)}`, image_url: 'https://i.scdn.co/image/linked' }))
  const target2 = (await one(`insert into artists(artist_name, is_active) values ('Manual Link Target Two', false) returning id`)).id
  const withDecision = (await link(admin, target2, SPOT(32), null, null, null, candidates)).r
  const linkRow = await one(`select * from artist_identity_decisions where artist_id = $1 and decision = 'link'`, [target2])
  ok('a link with candidates records the administrator\'s decision, already closed as linked',
    withDecision.status === 'linked' && linkRow.status === 'linked' && linkRow.decided_by === ADMIN && linkRow.decided_role === 'administrator' && linkRow.spotify_id === SPOT(32))
  ok('a decision of kind link can never be created for a member or left open (check constraint)',
    (await failure(() => db.query(`insert into artist_identity_decisions(decided_role, decision, spotify_id, artist_id, candidates, status) values ('member', 'link', $1, $2, '[{"id":"x"}]'::jsonb, 'open')`, [SPOT(40), target2]))) !== null)

  // -- The administrator review list ---------------------------------------------------------------------------------------------
  ok('a member and anon cannot list or review decisions',
    code(await failure(() => member(() => one(`select public.list_artist_identity_decisions('open', 10)`)))) === '42501' &&
    code(await failure(() => member(() => one(`select public.review_artist_identity_decision($1, 'dismiss', null)`, [memberMade.decision_id])))) === '42501' &&
    (await failure(() => as('anon', null, () => one(`select public.list_artist_identity_decisions('open', 10)`)))) !== null)
  const open = (await admin(() => one(`select public.list_artist_identity_decisions('open', 50) r`))).r
  ok('the administrator list shows the open decision with the artist, the person and the snapshot',
    open.some((d) => d.id === memberMade.decision_id && d.artist_name === 'Split Member' && d.decided_by_name === 'Mia Member' && d.candidates[0].id === owned && d.status === 'open') &&
    open.every((d) => d.status === 'open'))
  ok('an unknown status filter is refused', code(await failure(() => admin(() => one(`select public.list_artist_identity_decisions('bogus', 10)`)))) === '22023')
  ok('an unknown action and an over-long note are refused',
    code(await failure(() => admin(() => one(`select public.review_artist_identity_decision($1, 'merge', null)`, [memberMade.decision_id])))) === '22023' &&
    code(await failure(() => admin(() => one(`select public.review_artist_identity_decision($1, 'dismiss', $2)`, [memberMade.decision_id, 'x'.repeat(501)])))) === '22023')
  ok('an unknown decision is not found', (await admin(() => one(`select public.review_artist_identity_decision('00000000-0000-4000-8000-000000000000', 'dismiss', null) r`))).r.status === 'not_found')
  const kept = (await admin(() => one(`select public.review_artist_identity_decision($1, 'keep_separate', '  fine  ') r`, [memberMade.decision_id]))).r
  const keptRow = await rowOf(memberMade.decision_id)
  ok('keep separate closes the decision as confirmed_separate with the reviewer, time and trimmed note; the artist is untouched',
    kept.status === 'confirmed_separate' && keptRow.status === 'confirmed_separate' && keptRow.reviewed_by === ADMIN && keptRow.reviewed_at !== null && keptRow.review_note === 'fine' &&
    (await one('select spotify_id from artists where id = $1', [memberMade.artist_id])).spotify_id === SPOT(10))
  ok('a second review of the same decision is stale and changes nothing',
    (await admin(() => one(`select public.review_artist_identity_decision($1, 'dismiss', null) r`, [memberMade.decision_id]))).r.status === 'stale' &&
    (await rowOf(memberMade.decision_id)).status === 'confirmed_separate')
  const second = (await make('member', OTHER, SPOT(15), 'Split Other')).r
  ok('dismiss closes an open decision as dismissed',
    (await admin(() => one(`select public.review_artist_identity_decision($1, 'dismiss', null) r`, [second.decision_id]))).r.status === 'dismissed' && (await rowOf(second.decision_id)).status === 'dismissed')
  const shapes = await q(`select p.proname, p.prosecdef, array_to_string(p.proconfig, ',') cfg,
      has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n, has_function_privilege('service_role', p.oid, 'execute') s
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('link_artist_spotify', 'list_artist_identity_decisions', 'review_artist_identity_decision') order by p.proname`)
  ok('every administrator function is SECURITY DEFINER with an empty search_path, executable by signed-in members only (they check the role inside)',
    shapes.length === 3 && shapes.every((r) => r.prosecdef === true && r.cfg === 'search_path=""' && r.a === true && r.n === false && r.s === false), JSON.stringify(shapes))

  // -- Owner source review (Bundle 1 acceptance, 2026-12-10): callable writers, stale links, provenance --------------------------
  // Every function that can be called and that writes artists.spotify_id is either administrator-gated inside or executable by
  // the service role alone. A new writer added later fails this check and must be reviewed.
  const writers = await q(`select p.oid::regprocedure::text f, p.proname, p.prosecdef,
      position('private.is_admin()' in p.prosrc) > 0 admin_gated,
      has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n,
      has_function_privilege('service_role', p.oid, 'execute') s
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prokind in ('f', 'p') and p.prorettype <> 'trigger'::regtype
      and p.prosrc ~* '(insert\\s+into|update)\\s+(public\\.)?artists\\y' and p.prosrc ~* 'spotify_id' order by p.proname`)
  ok('exactly the known functions write artists.spotify_id, and each is administrator-gated inside or service-role only',
    JSON.stringify(writers.map((w) => w.proname)) === JSON.stringify(['create_artist_with_decision', 'link_artist_spotify', 'run_show_import']) &&
    writers.every((w) => (w.admin_gated && !w.n) || (w.s && !w.a && !w.n)), JSON.stringify(writers))
  ok('the two administrator writers refuse a member inside the function, whatever the table grants say',
    writers.filter((w) => w.admin_gated).map((w) => w.proname).join() === 'link_artist_spotify,run_show_import')

  // A candidate that was linked by someone else since the list was built is never overwritten by a link made against "unlinked".
  const staleTarget = (await one(`insert into artists(artist_name, is_active) values ('Stale Link Target', false) returning id`)).id
  await admin(() => db.query('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [staleTarget, SPOT(40), `https://open.spotify.com/artist/${SPOT(40)}`]))
  const overwrite = (await admin(() => one('select public.link_artist_spotify($1, $2, null, null, null, null) r', [staleTarget, SPOT(41)]))).r
  ok('a link made against "unlinked" is stale, not an overwrite, once someone else linked the artist',
    overwrite.status === 'stale' && (await one('select spotify_id from artists where id = $1', [staleTarget])).spotify_id === SPOT(40), JSON.stringify(overwrite))

  // Provenance: who is named in the audit log for each path that writes a Spotify identity.
  const hs = dbSession(db, { headers: true })
  const sinceMark = async (m) => {
    const events = await hs.q('select * from private.audit_events where id > $1 order by id', [m])
    for (const event of events) event.changes = await hs.q('select * from private.audit_changes where event_id = $1 order by id', [event.id])
    return events
  }
  const recorded = async (fn) => { const m = (await hs.one('select coalesce(max(id), 0)::int m from private.audit_events')).m; await fn(); return sinceMark(m) }
  const artistEvents = (events) => events.filter((e) => e.changes.some((c) => c.entity_type === 'artist'))
  const spotifyOf = (events) => events.flatMap((e) => e.changes).filter((c) => c.entity_type === 'artist').map((c) => c.changes?.spotify_id?.to ?? c.changes?.spotify_id ?? null)

  let events = await recorded(() => hs.server(() => hs.one('select public.create_artist_with_decision($1::jsonb, $2, $3, $4::jsonb) r',
    [JSON.stringify({ artist_name: 'Provenance Split', spotify_id: SPOT(42), spotify_url: `https://open.spotify.com/artist/${SPOT(42)}`, is_active: false }),
      MEMBER, 'member', JSON.stringify(candidates)]), { 'x-audit-actor': MEMBER }))
  ok('a split created through the guarded function is attributed to the member who made it (not System), and records the new identity',
    artistEvents(events).length === 1 && artistEvents(events)[0].actor_kind === 'member' && artistEvents(events)[0].actor_id === MEMBER &&
    artistEvents(events)[0].changes.find((c) => c.entity_type === 'artist').operation === 'created' && JSON.stringify(spotifyOf(events)).includes(SPOT(42)), JSON.stringify(events))

  const linkTarget = (await one(`insert into artists(artist_name, is_active) values ('Provenance Link', false) returning id`)).id
  events = await recorded(() => hs.member(ADMIN, () => hs.one('select public.link_artist_spotify($1, $2, null, null, null, $3::jsonb) r', [linkTarget, SPOT(43), JSON.stringify(candidates)])))
  ok('an administrator link through the definer function is attributed to that administrator, with the Spotify change recorded',
    artistEvents(events).length === 1 && artistEvents(events)[0].actor_id === ADMIN && artistEvents(events)[0].actor_is_admin === true &&
    artistEvents(events)[0].changes.find((c) => c.entity_type === 'artist').operation === 'updated' && JSON.stringify(spotifyOf(events)).includes(SPOT(43)), JSON.stringify(events))

  const directArtist = (await one(`insert into artists(artist_name, is_active) values ('Provenance Direct', false) returning id`)).id
  events = await recorded(() => hs.member(ADMIN, () => db.query('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [directArtist, SPOT(44), `https://open.spotify.com/artist/${SPOT(44)}`])))
  ok('a direct administrator edit of the identity is attributed to that administrator and recorded',
    artistEvents(events).length === 1 && artistEvents(events)[0].actor_id === ADMIN && JSON.stringify(spotifyOf(events)).includes(SPOT(44)), JSON.stringify(events))

  // The member's refused write leaves no audit trace of a change (nothing changed).
  events = await recorded(async () => { await hs.failure(() => hs.member(MEMBER, () => db.query('update artists set spotify_id = $2 where id = $1', [directArtist, SPOT(45)]))) })
  ok('a refused member write records nothing and changes nothing', events.length === 0 && (await one('select spotify_id from artists where id = $1', [directArtist])).spotify_id === SPOT(44), JSON.stringify(events))

  // Audit lists every decision column the review needs: the decision table itself is the provenance (never deleted, never rewritten).
  ok('every decision names who decided, in what role, what they saw and who reviewed it; none can be unattributed while its person exists',
    (await q(`select count(*)::int c from artist_identity_decisions where decided_by is null or decided_role is null or candidates is null`))[0].c === 0)
}

// ---------------------------------------------------------------------------------------------------------------------
// G-07a
// ---------------------------------------------------------------------------------------------------------------------
const DISCORD_TABLES = ['public.discord_rsvps', 'public.discord_user_mapping']
const PROTECTED = ['rsvps', 'show_ticket_status', 'show_ticket_private', 'show_costs']

async function protectedDigest(db) {
  const out = {}
  for (const t of PROTECTED) out[t] = (await db.query(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h, count(*)::int n from public.${t} x`)).rows[0]
  return JSON.stringify(out)
}

export async function g07aDatabaseChecks(db, ok) {
  const { q, one, as, failure, member, server } = helpers(db)
  await seedPeople(db)

  // -- The effective privileges, not just one REVOKE ------------------------------------------------------------------------
  const owners = await q(`select c.oid::regclass::text t, pg_get_userbyid(c.relowner) owner from pg_class c where c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass])`)
  const matrix = []
  for (const table of DISCORD_TABLES) {
    for (const role of ['anon', 'authenticated', 'service_role', 'public']) {
      const r = (await q(`select has_table_privilege($1, $2, 'insert') i, has_table_privilege($1, $2, 'update') u, has_table_privilege($1, $2, 'delete') d,
          has_table_privilege($1, $2, 'truncate') t, has_table_privilege($1, $2, 'references') f, has_table_privilege($1, $2, 'select') s,
          has_any_column_privilege($1, $2, 'insert') ci, has_any_column_privilege($1, $2, 'update') cu`, [role, table]))[0]
      matrix.push({ table, role, ...r })
    }
  }
  ok('no API role, PUBLIC included, can insert, update, delete or truncate either Discord table (table and column privileges)',
    matrix.every((m) => !m.i && !m.u && !m.d && !m.t && !m.ci && !m.cu), JSON.stringify(matrix.filter((m) => m.i || m.u || m.d || m.t || m.ci || m.cu)))
  ok('the service role can still read both Discord tables (history stays inspectable); anon and members cannot',
    matrix.filter((m) => m.role === 'service_role').every((m) => m.s) && matrix.filter((m) => m.role === 'anon' || m.role === 'authenticated' || m.role === 'public').every((m) => !m.s))
  const grants = await q(`select c.oid::regclass::text t, pg_get_userbyid(a.grantee) grantee, a.privilege_type p
    from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass]) and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      and a.grantee <> c.relowner`)
  ok('the catalog lists no write grant on the Discord tables to anyone but the owner', grants.length === 0, JSON.stringify(grants))
  const inherited = await q(`select r.rolname, pg_has_role(r.rolname, c.relowner, 'member') m, pg_has_role(r.rolname, c.relowner, 'usage') u
    from pg_roles r cross join pg_class c where r.rolname in ('anon', 'authenticated', 'service_role') and c.oid = 'public.discord_rsvps'::regclass`)
  ok('no API role inherits the table owner\'s rights through role membership', inherited.every((r) => !r.u && !(r.m && r.rolname !== owners[0].owner)), JSON.stringify(inherited))
  ok('the owner (the administrative import mechanism) keeps full rights on both tables',
    (await q(`select has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'insert') i, has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'update') u,
      has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'delete') d from pg_class c where c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass])`)).every((r) => r.i && r.u && r.d))

  // -- The write path itself: bindings and function bodies -------------------------------------------------------------------------
  const triggers = await q(`select c.relname, t.tgname, t.tgenabled, p.proname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where not t.tgisinternal and c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass]) order by t.tgname`)
  ok('the only triggers on the Discord tables are the two retired bindings, still enabled (history and bindings kept, nothing dropped)',
    JSON.stringify(triggers.map((t) => [t.relname, t.tgname, t.tgenabled, t.proname])) === JSON.stringify([
      ['discord_rsvps', 'sync_discord_rsvp_delete', 'O', 'remove_discord_rsvp_from_main'],
      ['discord_rsvps', 'sync_discord_rsvp_insert_update', 'O', 'sync_discord_rsvp_to_main']]))
  const bodies = await q(`select proname, prosrc from pg_proc where proname in ('sync_discord_rsvp_to_main', 'remove_discord_rsvp_from_main') order by proname`)
  const code_ = (src) => src.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
  ok('both retired trigger functions contain no statement other than a return (no table is named in their code)',
    bodies.length === 2 && bodies.every((b) => !/\b(insert|update|delete|select|from|into|rsvps)\b/i.test(code_(b.prosrc))), JSON.stringify(bodies))
  ok('both retired trigger functions are unreachable by every API role and have an empty search_path',
    (await q(`select p.proname, array_to_string(p.proconfig, ',') c, bool_or(has_function_privilege(r, p.oid, 'execute')) x from pg_proc p cross join unnest(array['anon','authenticated','service_role','public']) r
      where p.proname in ('sync_discord_rsvp_to_main', 'remove_discord_rsvp_from_main') group by p.proname, p.proconfig`)).every((r) => r.x === false && r.c === 'search_path=""'))
  const writers = await q(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prokind in ('f', 'p')
      and p.prosrc ~* '(insert\\s+into|update|delete\\s+from|truncate(\\s+table)?|merge\\s+into)\\s+(only\\s+)?(public\\.)?discord_(rsvps|user_mapping)\\y'`)
  ok('no function in public or private writes either Discord table', writers.length === 0, JSON.stringify(writers))
  const sources = await q(`select p.oid::regprocedure::text f, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prokind in ('f', 'p')`)
  const touchers = sources.filter((s) => /discord_(rsvps|user_mapping)/i.test(code_(s.prosrc))).map((s) => s.f)
  ok('no function code at all (reader or writer, comments aside) references the Discord RSVP tables any more', touchers.length === 0, JSON.stringify(touchers))
  const dependents = await q(`select distinct c.oid::regclass::text v from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class c on c.oid = r.ev_class
    where d.refobjid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass]) and c.oid not in ('public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass)`)
  ok('no view or rule depends on the Discord RSVP tables', dependents.length === 0, JSON.stringify(dependents))

  // -- Writes by the table owner (the import mechanism) cannot change attendance, tickets or expenses -------------------------------------
  const upcoming = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Upcoming', now() + interval '30 days', 'V', '20:00') returning id`)).id
  const past = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Past', now() - interval '30 days', 'V', '20:00') returning id`)).id
  for (const [show, name] of [[upcoming, 'Legacy Sam'], [past, 'Legacy Sam']]) await db.query(`insert into rsvps (show_id, name, status) values ($1, $2, 'going')`, [show, name])
  await db.query(`insert into rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($3, $2, 'going')`, [upcoming, MEMBER, past])
  await db.query(`insert into show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured'), ($3, $2, 'secured')`, [upcoming, MEMBER, past])
  await db.query(`insert into show_ticket_private (show_id, user_id, question_state, provider_override) values ($1, $2, 'answered', 'axs')`, [upcoming, MEMBER])
  await db.query(`insert into show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 4500), ($3, $2, 'ticket', 3000)`, [upcoming, MEMBER, past])
  await db.query(`insert into rsvps (show_id, name, status) values ($1, 'Discord: histo (hd9)', 'maybe')`, [upcoming]) // a historical row the old trigger created
  const before = await protectedDigest(db)
  const step = async (label, sql, params) => { await db.query(sql, params); ok(`owner ${label}: attendance, tickets and expenses are unchanged`, await protectedDigest(db) === before) }
  await db.query(`insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d-named', 'Legacy Sam', 'sam'), ('d-member', 'Mia Member', 'mia'), ('d-anon', null, 'histo')`)
  for (const [label, show] of [['on an upcoming show', upcoming], ['on a past show', past]]) {
    await step(`insert ${label} for a mapped name`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-named', 'g', 'not_going')`, [show])
    await step(`insert ${label} for a member's display name`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-member', 'g', 'not_going')`, [show])
    await step(`insert ${label} for an unnamed mapping`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-anon', 'g', 'going')`, [show])
    await step(`update ${label}`, `update discord_rsvps set status = 'maybe', updated_at = now() where show_id = $1`, [show])
    await step(`upsert ${label}`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-named', 'g', 'going') on conflict (show_id, discord_user_id, discord_guild_id) do update set status = 'not_going'`, [show])
    await step(`delete ${label}`, `delete from discord_rsvps where show_id = $1`, [show])
  }
  ok('the historical Discord-created rsvps row and the legacy named row are still there', (await one(`select count(*)::int c from rsvps where name in ('Discord: histo (hd9)', 'Legacy Sam')`)).c === 3)
  await step('mapping update and delete', `update discord_user_mapping set user_name = 'Renamed Sam' where discord_user_id = 'd-named'`, [])
  await step('mapping delete', `delete from discord_user_mapping where discord_user_id = 'd-named'`, [])

  // -- Everything that is not the owner is refused, loudly -------------------------------------------------------------------------------
  await db.query(`insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d-keep', 'Legacy Sam', 'sam')`)
  await db.query(`insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-keep', 'g', 'going')`, [upcoming])
  const history = async () => JSON.stringify([await q('select * from discord_rsvps order by 1, 2, 3'), await q('select * from discord_user_mapping order by 1')])
  const historyBefore = await history()
  const writeAttempts = [
    ['insert a Discord RSVP', `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ('${past}', 'd-keep', 'g', 'going')`],
    ['update a Discord RSVP', `update discord_rsvps set status = 'not_going'`],
    ['delete a Discord RSVP', `delete from discord_rsvps`],
    ['truncate the Discord RSVPs', `truncate public.discord_rsvps`],
    ['insert a mapping', `insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d-new', 'Mia Member', 'mia2')`],
    ['update a mapping', `update discord_user_mapping set user_name = 'Mia Member'`],
    ['delete a mapping', `delete from discord_user_mapping`],
  ]
  for (const [who, run] of [['the service role', server], ['a signed-in member', member], ['anon', (fn) => as('anon', null, fn)]]) {
    const results = []
    for (const [label, sql] of writeAttempts) results.push([label, code(await run(() => failure(() => db.query(sql))))])
    ok(`${who} cannot write either Discord table (every statement is refused)`, results.every(([, c]) => c === '42501'), JSON.stringify(results))
  }
  ok('the refused writes changed no historical Discord row, no attendance, no ticket and no expense', await history() === historyBefore && await protectedDigest(db) === before)
  ok('the service role still reads the Discord history', await server(async () => (await one('select count(*)::int c from discord_rsvps')).c) === 1)

  // -- Music and presale bot tables are untouched -----------------------------------------------------------------------------------------
  const bot = ['discord_artist_follows', 'discord_release_posts', 'discord_annual_posts', 'presale_guild_settings', 'presale_reminders', 'presale_reminder_subscribers']
  const botPrivileges = await q(`select t, has_table_privilege('service_role', 'public.' || t, 'select') s, has_table_privilege('service_role', 'public.' || t, 'insert') i,
      has_table_privilege('service_role', 'public.' || t, 'update') u, has_table_privilege('service_role', 'public.' || t, 'delete') d
    from unnest($1::text[]) t`, [bot])
  ok('the service role keeps select, insert, update and delete on every music and presale bot table', botPrivileges.every((r) => r.s && r.i && r.u && r.d), JSON.stringify(botPrivileges))
  ok('the service role keeps its privileges on artists and releases (release announcements, follows, refresh)',
    (await q(`select has_table_privilege('service_role', 'public.artists', 'select') s, has_table_privilege('service_role', 'public.artists', 'insert') i, has_table_privilege('service_role', 'public.artists', 'update') u,
      has_table_privilege('service_role', 'public.releases', 'select') rs`)).every((r) => r.s && r.i && r.u && r.rs))
  ok('the service role can write a bot table (a release post record) and a presale reminder', await server(async () => {
    await db.query(`insert into discord_release_posts (guild_id, channel_id, release_spotify_id) values ('g', 'c', 'rel1')`)
    await db.query(`insert into presale_guild_settings (guild_id, role_id, configured_by) values ('g', 'r', 'owner')`)
    return true
  }))

  // -- Show Tracker's own RSVP functionality is unchanged ----------------------------------------------------------------------------------------
  const fresh = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Regression', now() + interval '40 days', 'V', '20:00') returning id`)).id
  const rsvp = (show, status) => q('select * from public.set_my_rsvp($1, $2)', [show, status])
  const mine = async (show) => JSON.stringify(await q('select status from rsvps where show_id = $1 and user_id = auth.uid()', [show]))
  const ticket = async (show) => JSON.stringify(await q('select status from show_ticket_status where show_id = $1 and user_id = auth.uid()', [show]))
  await member(async () => {
    await db.query(`insert into show_ticket_status (show_id, user_id, status) values ($1, auth.uid(), 'secured')`, [fresh])
    const first = await rsvp(fresh, 'going')
    ok('Going is stored for the signed-in member and keeps their ticket status', first.length === 1 && first[0].user_id === MEMBER && first[0].status === 'going' && await ticket(fresh) === '[{"status":"secured"}]')
    await rsvp(fresh, 'maybe')
    ok('Maybe updates the same RSVP in place', await mine(fresh) === '[{"status":"maybe"}]')
    await rsvp(fresh, 'not_going')
    ok('Not Going resets the ticket status and keeps the expenses', await mine(fresh) === '[{"status":"not_going"}]' && await ticket(fresh) === '[]' &&
      (await one(`select count(*)::int c from show_costs where user_id = auth.uid() and show_id = $1`, [upcoming])).c === 1)
    await db.query('delete from rsvps where show_id = $1 and user_id = auth.uid()', [fresh])
    ok('clearing an RSVP works', await mine(fresh) === '[]')
    ok('the historical rows were not touched by the member\'s own RSVP changes', (await one(`select count(*)::int c from rsvps where show_id = $1 and name = 'Discord: histo (hd9)'`, [upcoming])).c === 1)
  })
  await as('authenticated', OTHER, () => db.query(`update rsvps set status = 'not_going' where user_id = $1`, [MEMBER]).catch(() => null))
  ok("a member cannot change another member's RSVP (policy unchanged)",
    (await one(`select count(*)::int c from rsvps where user_id = $1 and status = 'not_going' and show_id = $2`, [MEMBER, upcoming])).c === 0)
}

/**
 * G-07a on a database that already holds Discord history and the rows the old trigger wrote: the hosted state. `apply`
 * runs the migration. The defect is shown to exist before it, and the migration changes no existing row.
 */
export async function g07aUpgradeChecks(db, ok, apply) {
  const { q, one, as, failure } = dbSession(db)
  await seedPeople(db)
  const show = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Upgrade', now() + interval '20 days', 'V', '20:00') returning id`)).id
  await db.query(`insert into rsvps (show_id, name, status) values ($1, 'Upgrade Sam', 'going')`, [show])
  await db.query(`insert into rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [show, MEMBER])
  await db.query(`insert into show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')`, [show, MEMBER])
  await db.query(`insert into show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 5000)`, [show, MEMBER])
  await db.query(`insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('u-sam', 'Upgrade Sam', 'sam'), ('u-histo', null, 'histo')`)
  await db.query(`insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'u-sam', 'g', 'going'), ($1, 'u-histo', 'g', 'maybe')`, [show])
  const digestAll = async () => JSON.stringify({ protected: await protectedDigest(db),
    discord: [await q('select * from discord_rsvps order by 1, 2, 3'), await q('select * from discord_user_mapping order by 1')] })
  const historical = (await one(`select count(*)::int c from rsvps where show_id = $1 and name like 'Discord: histo%'`, [show])).c
  ok('before MIG-054 the old trigger had written a historical Discord row to rsvps (the hosted state this migration must preserve)', historical === 1)
  await db.query(`update discord_rsvps set status = 'not_going' where discord_user_id = 'u-sam'`)
  ok('before MIG-054 a Discord write does change a named attendance row (the defect the migration closes)',
    (await one(`select status from rsvps where show_id = $1 and name = 'Upgrade Sam'`, [show])).status === 'not_going')
  const before = await digestAll()
  await apply()
  ok('applying MIG-054 changes no Discord row, no attendance row, no ticket status and no expense', await digestAll() === before)
  await db.query(`update discord_rsvps set status = 'going' where discord_user_id = 'u-sam'`)
  await db.query(`delete from discord_rsvps where discord_user_id = 'u-histo'`)
  await db.query(`insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'u-histo', 'g', 'going')`, [show])
  ok('after MIG-054 the same owner writes leave attendance, tickets and expenses unchanged',
    JSON.parse(await digestAll()).protected === JSON.parse(before).protected)
  ok('after MIG-054 the service role is refused on the preserved history',
    code(await as('service_role', null, () => failure(() => db.query(`update discord_rsvps set status = 'going'`)))) === '42501' &&
    (await as('service_role', null, () => one('select count(*)::int c from discord_rsvps'))).c === 2)
}
