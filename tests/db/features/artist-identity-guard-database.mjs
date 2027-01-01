import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// The artist identity guard (WP-02, MIG-053; MIG-081) inside the canonical database suite: members cannot create or clear a Spotify identity and may only link or replace it as a complete pair, the
// decision record, the guarded creation function, the administrator link function and the review list. All data is synthetic.

const ADMIN = 'a5300000-0000-4000-8000-0000000000ad'
const MEMBER = 'a5300000-0000-4000-8000-0000000000b1'
const OTHER = 'a5300000-0000-4000-8000-0000000000b2'
const SPOT = (n) => `WP02spotifyid${String(n).padStart(9, '0')}` // 22 characters of [A-Za-z0-9]
const PEOPLE = [
  { id: ADMIN, email: 'wp02admin@example.test', name: 'Ada Admin' }, { id: MEMBER, email: 'wp02member@example.test', name: 'Mia Member' },
  { id: OTHER, email: 'wp02other@example.test', name: 'Ole Other' },
]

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

const code = (e) => e?.code ?? null
const message = (e) => e?.message ?? ''

export async function artistIdentityGuardChecks(db, ok) {
  const { q, one, as, failure, admin, member, server } = helpers(db)
  await seedMembers(db, PEOPLE, [ADMIN])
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
  ok('a member cannot set a Spotify id on an existing manual artist without its link (MIG-081 needs the complete pair)',
    refused(await memberTry('update artists set spotify_id = $2 where id = $1', [manual, SPOT(4)]), /Only administrators can link/))
  ok('a member cannot set a Spotify link on an existing manual artist without its id',
    refused(await memberTry('update artists set spotify_url = $2 where id = $1', [manual, `https://open.spotify.com/artist/${SPOT(4)}`]), /Only administrators can link/))
  ok('a member cannot replace a linked artist\'s id alone, or clear its identity',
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
  // -- MIG-081: a member may link an artist, or replace its profile, with a complete pair ---------------------------------------
  const url = (n) => `https://open.spotify.com/artist/${SPOT(n)}`
  const mine = (await one(`insert into artists(artist_name, is_active, created_by) values ('Member Links This', false, $1) returning id`, [MEMBER])).id
  ok('a member links an artist that has no Spotify profile with a complete pair, and the audit log names them',
    await member(async () => {
      await db.query('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [mine, SPOT(20), url(20)])
      return (await one('select spotify_id, spotify_url from artists where id = $1', [mine])).spotify_id === SPOT(20)
    }) && (await q(`select e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = $1 and jsonb_exists(c.changes, 'spotify_id')`, [mine])).every((row) => row.actor_id === MEMBER) &&
    (await q(`select 1 from private.audit_changes where entity_id = $1 and jsonb_exists(changes, 'spotify_id')`, [mine])).length === 1)
  ok('a member replaces a linked artist\'s profile with another complete pair',
    await member(async () => {
      await db.query('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [mine, SPOT(21), url(21)])
      return (await one('select spotify_id from artists where id = $1', [mine])).spotify_id === SPOT(21)
    }))
  ok('a member cannot take a profile another artist already holds (unique)',
    (await memberTry('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [mine, SPOT(1), url(1)])) !== null &&
    (await one('select spotify_id from artists where id = $1', [mine])).spotify_id === SPOT(21))
  ok('a member cannot pair an id with another profile\'s address, or clear a linked artist\'s identity',
    refused(await memberTry('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [mine, SPOT(22), url(23)]), /Only administrators can link/) &&
    refused(await memberTry('update artists set spotify_id = null, spotify_url = null where id = $1', [mine]), /Only administrators can link/) &&
    (await one('select spotify_id from artists where id = $1', [mine])).spotify_id === SPOT(21))
  ok('a member still cannot create an artist with a Spotify identity (insert stays administrators\')',
    refused(await memberTry('insert into artists(artist_name, spotify_id, spotify_url, is_active) values ($1, $2, $3, false)', ['Still Blocked', SPOT(24), url(24)]), /Only administrators can link/))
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

  // -- Owner source review: callable writers, stale links, provenance --------------------------
  // Every function that can be called and that writes artists.spotify_id is either administrator-gated inside or executable by
  // the service role alone. A new writer added later fails this check and must be reviewed.
  const writers = await q(`select p.oid::regprocedure::text f, p.proname, p.prosecdef,
      position('private.is_admin()' in p.prosrc) > 0 admin_gated, substring(p.prosrc from 'private\\.require_permission\\(''([a-z.]+)''\\)') needs,
      has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n,
      has_function_privilege('service_role', p.oid, 'execute') s
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prokind in ('f', 'p') and p.prorettype <> 'trigger'::regtype
      and p.prosrc ~* '(insert\\s+into|update)\\s+(public\\.)?artists\\y' and p.prosrc ~* 'spotify_id' order by p.proname`)
  ok('exactly the known functions write artists.spotify_id, and each asks for an administrator or an artist permission inside, or is service-role only',
    JSON.stringify(writers.map((w) => w.proname)) === JSON.stringify(['admin_merge_artists', 'apply_directory_change', 'create_artist_with_decision', 'link_artist_spotify', 'record_artist_picture', 'record_spotify_artist_refresh', 'set_artist_platform_absent', 'unlink_artist_spotify']) &&
    writers.every((w) => ((w.admin_gated || w.needs) && !w.n) || (w.s && !w.a && !w.n)), JSON.stringify(writers))
  // apply_directory_change (V2.2.5) saves what an administrator approved in a file, compared with the value they saw, never a profile another artist holds.
  // record_artist_picture (FT-0396) and record_spotify_artist_refresh (FT-0414) write the picture alone; they read the profile to write nothing for an artist linked elsewhere since.
  // admin_merge_artists (FT-0138) only moves a profile one artist already held to the artist that stays, after a preview and an explicit choice.
  // set_artist_platform_absent (MIG-141) reads spotify_id only, to refuse marking a linked artist as not on Spotify; it never writes it.
  // unlink_artist_spotify (MIG-160) takes a wrong profile off an artist; only link_artist_spotify, for full administrators, puts one on.
  ok('the writers refuse a member inside the function, whatever the table grants say: linking and the imports for administrators, the rest by an artist permission (MIG-160)',
    writers.filter((w) => w.admin_gated).map((w) => w.proname).join() === 'apply_directory_change,link_artist_spotify' &&
    writers.filter((w) => w.needs && !w.admin_gated).map((w) => `${w.proname} ${w.needs}`).join() === 'admin_merge_artists artists.merge,set_artist_platform_absent artists.manage,unlink_artist_spotify artists.manage', JSON.stringify(writers))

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
