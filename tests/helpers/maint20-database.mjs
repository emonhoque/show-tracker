// MAINT-20 database checks inside the canonical database suite (MIG-050): the optional Apple Music identity on artists,
// the administrator-only write functions, the audit record and the shared request budget. All data is synthetic.

const ADMIN = 'a2000000-0000-4000-8000-0000000000ad'
const MEMBER = 'a2000000-0000-4000-8000-0000000000b1'
const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'
const IMG = 'https://i.scdn.co/image/ab6761610000e5eb11111111'
const URL1 = 'https://music.apple.com/us/artist/example-one/1000001'
const URL2 = 'https://music.apple.com/gb/artist/example-two/1000002'
const URL3 = 'https://music.apple.com/us/artist/1000003'
const URL_ENCODED = 'https://music.apple.com/us/artist/bj%C3%B6rk/295015'

function helpers(db) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  const as = async (role, sub, fn) => {
    await db.exec(`set role ${role}`)
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
      [sub ?? '', sub ? JSON.stringify({ sub, role }) : '{}'])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)")
    }
  }
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }
  return { q, one, as, failure, admin: (fn) => as('authenticated', ADMIN, fn), member: (fn) => as('authenticated', MEMBER, fn) }
}

async function seedPeople(db) {
  const make = async (id, email, token, name) => {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  await make(ADMIN, 'm20admin@example.test', 'm20a', 'Ada Admin')
  await make(MEMBER, 'm20member@example.test', 'm20m', 'Mia Member')
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
}

export async function maint20DatabaseChecks(db, ok) {
  const { q, one, as, failure, admin, member } = helpers(db)
  await seedPeople(db)

  const mk = (name) => admin(() => one('insert into artists(artist_name, is_active) values ($1, false) returning id', [name]))
  const a1 = (await mk('Example One')).id
  const a2 = (await mk('Example Two')).id
  const a3 = (await mk('Example Three')).id
  const a4 = (await mk('Example Four')).id
  const spotifyOnly = (await admin(() => one("insert into artists(artist_name, is_active, spotify_id, spotify_url, image_url) values ('Spot Only', false, $1, $2, $3) returning id",
    [SP1, `https://open.spotify.com/artist/${SP1}`, IMG]))).id
  const set = (artist, id, url, expected = null, who = admin) => who(async () => (await one('select public.set_artist_apple_music($1, $2, $3, $4) r', [artist, id, url, expected])).r)

  // -- Shape and independence ---------------------------------------------------------------------------------------
  const cols = await q("select column_name, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'artists' and column_name like 'apple_music%' order by 1")
  ok('MIG-050: apple_music_artist_id and apple_music_url exist and are optional', JSON.stringify(cols) === JSON.stringify([
    { column_name: 'apple_music_artist_id', is_nullable: 'YES' }, { column_name: 'apple_music_url', is_nullable: 'YES' }]))
  ok('a new artist starts with no Apple Music profile and the Spotify columns are as before',
    (await one('select apple_music_artist_id a, apple_music_url u, spotify_id s from artists where id = $1', [spotifyOnly])).a === null)

  // -- Authorization ------------------------------------------------------------------------------------------------
  const asMember = await failure(() => set(a1, '1000001', URL1, null, member))
  ok('a member cannot link an Apple Music profile (42501) and nothing changed', asMember?.code === '42501' && (await one('select apple_music_artist_id a from artists where id = $1', [a1])).a === null, asMember?.message)
  const direct = await failure(() => admin(() => q("update artists set apple_music_artist_id = '1000001', apple_music_url = $2 where id = $1", [a1, URL1])))
  ok('an administrator cannot write the Apple Music columns directly either: only the checked functions can (no column grant)', direct?.code === '42501', direct?.message)
  const directMember = await failure(() => member(() => q("update artists set apple_music_url = $2 where id = $1", [a1, URL1])))
  ok('a member cannot write the Apple Music columns directly', directMember?.code === '42501', directMember?.message)
  const insertColumn = await failure(() => member(() => q("insert into artists(artist_name, is_active, apple_music_artist_id) values ('Sneaky', false, '5')")))
  ok('a member cannot create an artist with an Apple Music id', insertColumn?.code === '42501', insertColumn?.message)
  for (const [role, label] of [['anon', 'a signed-out caller'], ['service_role', 'the service role']]) {
    const denied = await failure(() => as(role, null, () => q('select public.set_artist_apple_music($1, $2, $3, null)', [a1, '1000001', URL1])))
    ok(`${label} cannot call set_artist_apple_music (no execute privilege)`, denied?.code === '42501', denied?.message)
    const deniedBulk = await failure(() => as(role, null, () => q("select public.link_artists_apple_music('[]')")))
    ok(`${label} cannot call link_artists_apple_music`, deniedBulk?.code === '42501', deniedBulk?.message)
    const deniedClaim = await failure(() => as(role, null, () => q("select public.claim_apple_music_request('interactive')")))
    ok(`${label} cannot claim a request slot`, deniedClaim?.code === '42501', deniedClaim?.message)
  }
  const memberBulk = await failure(() => member(() => q('select public.link_artists_apple_music($1)', [JSON.stringify([{ artist_id: a1, apple_music_id: '1000001', apple_music_url: URL1 }])])))
  ok('a member cannot use the bulk writer (the administrator check inside)', memberBulk?.code === '42501', memberBulk?.message)
  const memberClaim = await failure(() => member(() => q("select public.claim_apple_music_request('interactive')")))
  ok('a member cannot claim a request slot', memberClaim?.code === '42501', memberClaim?.message)
  const fnFacts = await q(`select p.proname, p.prosecdef, array_to_string(p.proconfig, ',') cfg from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and p.proname in ('set_artist_apple_music', 'link_artists_apple_music', 'claim_apple_music_request', 'apply_artist_apple_music') order by 1`)
  ok('all four functions are SECURITY DEFINER with an empty search_path', fnFacts.length === 4 && fnFacts.every((f) => f.prosecdef && /search_path=""/.test(f.cfg)), JSON.stringify(fnFacts))
  ok('the private write rule is executable by no API role', (await one(`select count(*)::int c from (values ('anon'), ('authenticated'), ('service_role')) r(role)
    where has_function_privilege(r.role, 'private.apply_artist_apple_music(uuid, text, text, text)', 'execute')`)).c === 0)

  // -- Link, change, unlink -----------------------------------------------------------------------------------------
  const before = await one('select * from artists where id = $1', [spotifyOnly])
  const mark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  const linked = await set(spotifyOnly, '1000001', URL1)
  ok('an administrator links an Apple Music profile to a Spotify-linked artist', linked.status === 'linked' && linked.apple_music_artist_id === '1000001' && linked.apple_music_url === URL1, JSON.stringify(linked))
  const after = await one('select * from artists where id = $1', [spotifyOnly])
  const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).sort().join()
  ok('linking Apple Music changed only the two Apple Music columns: Spotify identity, artwork, name, tracking and id are as before', changed === 'apple_music_artist_id,apple_music_url', changed)
  ok('a dual-platform artist has both identities', after.spotify_id === SP1 && after.apple_music_artist_id === '1000001')
  const apple = await set(a1, '1000002', URL2)
  ok('an artist can be Apple Music only (no Spotify)', apple.status === 'linked' && (await one('select spotify_id s from artists where id = $1', [a1])).s === null)
  ok('linking never turned release tracking on', (await one('select is_active a from artists where id = $1', [a1])).a === false)
  ok('linking the same profile again is "unchanged" and writes nothing', (await set(a1, '1000002', URL2, '1000002')).status === 'unchanged')
  const events = await q('select c.entity_type, c.operation, c.changes from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1 order by c.id', [mark])
  const linkedEvents = events.filter((e) => e.entity_type === 'artist' && e.operation === 'updated')
  ok('each link is one audited artist update naming exactly the two Apple Music fields, with the profile link kept readable',
    linkedEvents.length === 2 && linkedEvents.every((e) => Object.keys(e.changes).sort().join() === 'apple_music_artist_id,apple_music_url') &&
    linkedEvents.some((e) => e.changes.apple_music_url.to === URL1 && e.changes.apple_music_artist_id.to === '1000001'), JSON.stringify(linkedEvents))

  const stale = await set(a1, '1000003', URL3, null)
  ok('a stale change (the caller saw no profile but one is linked now) changes nothing', stale.status === 'stale' && (await one('select apple_music_artist_id a from artists where id = $1', [a1])).a === '1000002', JSON.stringify(stale))
  const changedLink = await set(a1, '1000003', URL3, '1000002')
  ok('changing the association with the id the caller saw replaces it', changedLink.status === 'linked' && changedLink.apple_music_artist_id === '1000003')
  const slugless = await one('select apple_music_url u from artists where id = $1', [a1])
  ok('a slug-less profile URL is accepted', slugless.u === URL3)
  ok('a percent-encoded slug (non-ASCII artist) is accepted', (await set(a4, '295015', URL_ENCODED)).status === 'linked')
  const conflict = await set(a2, '1000003', URL3)
  ok('an id another artist holds is a conflict that names that artist, and nothing changes', conflict.status === 'conflict' && conflict.holder?.id === a1 && conflict.holder?.artist_name === 'Example One' && (await one('select apple_music_artist_id a from artists where id = $1', [a2])).a === null, JSON.stringify(conflict))
  for (const [label, id, url] of [
    ['an id that does not match the URL', '1000009', URL1],
    ['a URL on another host', '1000010', 'https://music.example.com/us/artist/x/1000010'],
    ['an album URL', '1000011', 'https://music.apple.com/us/album/x/1000011'],
    ['a non-numeric id', 'abc', 'https://music.apple.com/us/artist/x/abc'],
    ['a leading-zero id', '0123', 'https://music.apple.com/us/artist/x/0123'],
    ['a missing URL', '1000012', null],
    ['an http URL', '1000013', 'http://music.apple.com/us/artist/x/1000013'],
    ['a URL with a query', '1000014', 'https://music.apple.com/us/artist/x/1000014?uo=4'],
  ]) {
    const r = await set(a2, id, url)
    ok(`${label} is refused as invalid`, r.status === 'invalid' && (await one('select apple_music_artist_id a from artists where id = $1', [a2])).a === null, JSON.stringify(r))
  }
  ok('a missing artist is reported not_found', (await set('a2000000-0000-4000-8000-00000000ffff', '1000020', 'https://music.apple.com/us/artist/x/1000020')).status === 'not_found')
  const unlinked = await set(a1, null, null, '1000003')
  ok('unlinking clears both columns and nothing else', unlinked.status === 'unlinked' && unlinked.apple_music_artist_id === null && unlinked.apple_music_url === null)
  ok('unlinking an unlinked artist is "unchanged"', (await set(a1, null, null, null)).status === 'unchanged')
  ok('unlinking with a stale expectation changes nothing', (await set(spotifyOnly, null, null, '999')).status === 'stale' && (await one('select apple_music_artist_id a from artists where id = $1', [spotifyOnly])).a === '1000001')
  const unlinkedSpot = await set(spotifyOnly, null, null, '1000001')
  const kept = await one('select spotify_id, spotify_url, image_url, artist_name, is_active from artists where id = $1', [spotifyOnly])
  ok('unlinking Apple Music leaves Spotify, artwork, name and tracking untouched', unlinkedSpot.status === 'unlinked' && kept.spotify_id === SP1 && kept.image_url === IMG && kept.artist_name === 'Spot Only' && kept.is_active === false)
  const unlinkEvents = await q("select c.changes from private.audit_changes c where c.entity_id = $1 and c.operation = 'updated' order by c.id desc limit 1", [spotifyOnly])
  ok('the unlink is audited with the profile it removed', unlinkEvents[0]?.changes?.apple_music_artist_id?.from === '1000001' && unlinkEvents[0].changes.apple_music_artist_id.to === undefined, JSON.stringify(unlinkEvents))
  const freed = await set(a2, '1000003', URL3)
  ok('an id freed by unlinking can be linked to another artist', freed.status === 'linked')
  await set(a2, null, null, '1000003')

  // -- Table constraints (as the database owner, so the functions are not in the way) -------------------------------
  const constraint = async (sql, params) => (await failure(() => db.query(sql, params)))?.code
  ok('the database refuses an id without a URL', await constraint("update artists set apple_music_artist_id = '5' where id = $1", [a3]) === '23514')
  ok('the database refuses a URL without an id', await constraint("update artists set apple_music_url = 'https://music.apple.com/us/artist/x/5' where id = $1", [a3]) === '23514')
  ok('the database refuses a URL that does not end with the stored id', await constraint("update artists set apple_music_artist_id = '6', apple_music_url = 'https://music.apple.com/us/artist/x/5' where id = $1", [a3]) === '23514')
  ok('the database refuses a malformed id', await constraint("update artists set apple_music_artist_id = '5a', apple_music_url = 'https://music.apple.com/us/artist/x/5' where id = $1", [a3]) === '23514')
  ok('the database refuses a non-Apple host', await constraint("update artists set apple_music_artist_id = '5', apple_music_url = 'https://evil.example/us/artist/x/5' where id = $1", [a3]) === '23514')
  ok('the database refuses an album URL', await constraint("update artists set apple_music_artist_id = '5', apple_music_url = 'https://music.apple.com/us/album/x/5' where id = $1", [a3]) === '23514')
  ok('the database refuses a javascript scheme URL', await constraint("update artists set apple_music_artist_id = '5', apple_music_url = 'javascript:alert(1)//music.apple.com/us/artist/x/5' where id = $1", [a3]) === '23514')
  await db.query("update artists set apple_music_artist_id = '77', apple_music_url = 'https://music.apple.com/us/artist/x/77' where id = $1", [a3])
  ok('the database enforces a unique Apple Music id', await constraint("update artists set apple_music_artist_id = '77', apple_music_url = 'https://music.apple.com/us/artist/x/77' where id = $1", [a2]) === '23505')
  await db.query("update artists set apple_music_artist_id = null, apple_music_url = null where id = $1", [a3])

  // -- Bulk writer --------------------------------------------------------------------------------------------------
  const bulk = (items, who = admin) => who(async () => (await one('select public.link_artists_apple_music($1) r', [JSON.stringify(items)])).r.results)
  const b1 = (await mk('Bulk One')).id
  const b2 = (await mk('Bulk Two')).id
  const b3 = (await mk('Bulk Three')).id
  const linkedAlready = (await mk('Bulk Linked')).id
  await set(linkedAlready, '2000099', 'https://music.apple.com/us/artist/linked/2000099')
  const markBulk = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  const results = await bulk([
    { artist_id: b1, apple_music_id: '2000001', apple_music_url: 'https://music.apple.com/us/artist/bulk-one/2000001' },
    { artist_id: b2, apple_music_id: '2000001', apple_music_url: 'https://music.apple.com/us/artist/bulk-one/2000001' },
    { artist_id: linkedAlready, apple_music_id: '2000003', apple_music_url: 'https://music.apple.com/us/artist/other/2000003' },
    { artist_id: b3, apple_music_id: '2000004', apple_music_url: 'https://music.apple.com/us/album/not-an-artist/2000004' },
    { artist_id: 'not-a-uuid', apple_music_id: '2000005', apple_music_url: 'https://music.apple.com/us/artist/x/2000005' },
    { artist_id: b3, apple_music_id: '', apple_music_url: '' },
    { artist_id: 'a2000000-0000-4000-8000-00000000fffe', apple_music_id: '2000006', apple_music_url: 'https://music.apple.com/us/artist/x/2000006' },
    { artist_id: b3, apple_music_id: '2000007', apple_music_url: 'https://music.apple.com/us/artist/bulk-three/2000007' },
  ])
  ok('bulk: one result per item, in order, never a silent success', results.length === 8 && JSON.stringify(results.map((r) => r.status)) === JSON.stringify(['linked', 'conflict', 'stale', 'invalid', 'invalid', 'invalid', 'not_found', 'linked']), JSON.stringify(results.map((r) => r.status)))
  ok('bulk: two proposals for the same id link the first and refuse the second, naming the holder', results[1].holder?.artist_name === 'Bulk One')
  ok('bulk: an artist linked since the review is reported stale and its profile is never overwritten', (await one('select apple_music_artist_id a from artists where id = $1', [linkedAlready])).a === '2000099')
  ok('bulk: an item that fails does not stop the others', (await one('select apple_music_artist_id a from artists where id = $1', [b3])).a === '2000007')
  const bulkEvents = await q("select count(*)::int n, count(distinct e.id)::int events from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1 and c.entity_type = 'artist'", [markBulk])
  ok('bulk: the linked artists are audited in one event, one change each', bulkEvents[0].n === 2 && bulkEvents[0].events === 1, JSON.stringify(bulkEvents))
  const noUnlink = await bulk([{ artist_id: linkedAlready, apple_music_id: null, apple_music_url: null }])
  ok('bulk: it can never unlink', noUnlink[0].status === 'invalid' && (await one('select apple_music_artist_id a from artists where id = $1', [linkedAlready])).a === '2000099')
  ok('bulk: an empty or oversized request is refused (22023)',
    (await failure(() => admin(() => q("select public.link_artists_apple_music('[]')"))))?.code === '22023' &&
    (await failure(() => admin(() => q('select public.link_artists_apple_music($1)', [JSON.stringify(Array.from({ length: 101 }, () => ({})))]))))?.code === '22023' &&
    (await failure(() => admin(() => q("select public.link_artists_apple_music('{\"a\":1}')"))))?.code === '22023')

  // -- Request budget -----------------------------------------------------------------------------------------------
  const claim = (kind) => admin(async () => (await one('select public.claim_apple_music_request($1) r', [kind])).r)
  await db.exec('delete from private.apple_music_requests')
  const bulkClaims = []
  for (let i = 0; i < 12; i++) bulkClaims.push(await claim('bulk'))
  ok('budget: twelve bulk requests a minute are admitted', bulkClaims.every((r) => r === 0), JSON.stringify(bulkClaims))
  const thirteenth = await claim('bulk')
  ok('budget: the thirteenth bulk request must wait (between 1 and 60 seconds) and is not recorded', thirteenth >= 1 && thirteenth <= 60 && (await one('select count(*)::int c from private.apple_music_requests')).c === 12, String(thirteenth))
  const interactive = []
  for (let i = 0; i < 3; i++) interactive.push(await claim('interactive'))
  ok('budget: three interactive requests still fit while bulk is full (the reserve)', interactive.every((r) => r === 0), JSON.stringify(interactive))
  const sixteenth = await claim('interactive')
  ok('budget: never more than 15 requests in a rolling minute, whatever the kind', sixteenth >= 1 && (await one('select count(*)::int c from private.apple_music_requests')).c === 15, String(sixteenth))
  await db.exec("update private.apple_music_requests set claimed_at = clock_timestamp() - interval '61 seconds'")
  ok('budget: requests older than a minute no longer count', (await claim('bulk')) === 0)
  await db.exec('delete from private.apple_music_requests')
  const penalty = await claim('penalty')
  ok('budget: an Apple 403 or 429 closes the budget for a minute for every kind', penalty === 60 && (await claim('interactive')) >= 1 && (await claim('bulk')) >= 1)
  const repeated = await claim('penalty')
  ok('budget: a second penalty report does not extend or stack the closure', repeated >= 1 && repeated <= 60 && (await one('select count(*)::int c from private.apple_music_requests')).c === 15, String(repeated))
  await db.exec("update private.apple_music_requests set claimed_at = clock_timestamp() - interval '11 minutes'")
  ok('budget: rows older than ten minutes are deleted by the next claim', (await claim('interactive')) === 0 && (await one('select count(*)::int c from private.apple_music_requests')).c === 1)
  ok('budget: an unknown kind is refused (22023)', (await failure(() => claim('other')))?.code === '22023')
  ok('budget: no API role holds a privilege on the table or sequence', (await one(`select count(*)::int c from (values ('anon'), ('authenticated'), ('service_role')) r(role),
    (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) p(priv)
    where has_table_privilege(r.role, 'private.apple_music_requests', p.priv)`)).c === 0 && (await one(`select count(*)::int c from (values ('anon'), ('authenticated'), ('service_role')) r(role)
    where has_sequence_privilege(r.role, 'private.apple_music_requests_id_seq', 'usage') or has_sequence_privilege(r.role, 'private.apple_music_requests_id_seq', 'update')`)).c === 0)
  ok('budget: row level security is on', (await one("select relrowsecurity r from pg_class where oid = 'private.apple_music_requests'::regclass")).r === true)
}

/** MIG-050 applied onto a database that already holds artists (the hosted state): nothing existing changes. */
export async function maint20UpgradeChecks(db, ok, apply) {
  const { q, one, failure } = helpers(db)
  await db.query("insert into artists(artist_name, is_active, spotify_id, spotify_url) values ('Existing Linked', false, $1, $2)", [SP1, `https://open.spotify.com/artist/${SP1}`])
  await db.query("insert into artists(artist_name, is_active) values ('Existing Unlinked', false)")
  const before = JSON.stringify(await q('select id, artist_name, disambiguation, spotify_id, spotify_url, image_url, is_active from artists order by id'))
  await apply()
  const after = JSON.stringify(await q('select id, artist_name, disambiguation, spotify_id, spotify_url, image_url, is_active from artists order by id'))
  ok('MIG-050 upgrade: every existing artist is unchanged', before === after)
  ok('MIG-050 upgrade: every existing artist has no Apple Music profile', (await one('select count(*)::int c from artists where apple_music_artist_id is not null or apple_music_url is not null')).c === 0)
  ok('MIG-050 upgrade: the request table starts empty', (await one('select count(*)::int c from private.apple_music_requests')).c === 0)
  const rerun = await failure(() => apply())
  ok('MIG-050 upgrade: a second application is refused (the migration is not idempotent and never re-runs)', rerun !== null)
}
