import { dbSession } from '../../helpers/database/db-session.mjs'
// FT-0124: manual SoundCloud artist profile links inside the canonical database suite: the optional soundcloud_url on
// artists, the administrator-only writer, the stale and conflict answers, the table constraints and the audit record.
// All data is synthetic.

const ADMIN = 'f1240000-0000-4000-8000-0000000000ad'
const MEMBER = 'f1240000-0000-4000-8000-0000000000b1'
const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'
const IMG = 'https://i.scdn.co/image/ab6761610000e5eb11111111'
const URL1 = 'https://soundcloud.com/example-one'
const URL2 = 'https://soundcloud.com/example_two'
const URL3 = 'https://soundcloud.com/ex3'

async function seedPeople(db) {
  const make = async (id, email, token, name) => {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  await make(ADMIN, 'ft124admin@example.test', 'ft124a', 'Ada Admin')
  await make(MEMBER, 'ft124member@example.test', 'ft124m', 'Mia Member')
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
}

export async function artistSoundcloudChecks(db, ok) {
  const { q, one, as, failure } = dbSession(db)
  const admin = (fn) => as('authenticated', ADMIN, fn)
  const member = (fn) => as('authenticated', MEMBER, fn)
  await seedPeople(db)

  const mk = (name) => admin(() => one('insert into artists(artist_name, is_active) values ($1, false) returning id', [name]))
  const a1 = (await mk('Example One')).id
  const a2 = (await mk('Example Two')).id
  const a3 = (await mk('Example Three')).id
  const spotifyOnly = (await admin(() => one("insert into artists(artist_name, is_active, spotify_id, spotify_url, image_url) values ('Spot Only', false, $1, $2, $3) returning id",
    [SP1, `https://open.spotify.com/artist/${SP1}`, IMG]))).id
  const set = (artist, url, expected = null, who = admin) => who(async () => (await one('select public.set_artist_soundcloud($1, $2, $3) r', [artist, url, expected])).r)
  const current = async (id) => (await one('select soundcloud_url u from artists where id = $1', [id])).u

  // -- Shape ---------------------------------------------------------------------------------------------------------
  const cols = await q("select column_name, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'artists' and column_name = 'soundcloud_url'")
  ok('FT-0124: artists.soundcloud_url exists and is optional', JSON.stringify(cols) === JSON.stringify([{ column_name: 'soundcloud_url', is_nullable: 'YES' }]))
  ok('a new artist starts with no SoundCloud profile', (await current(spotifyOnly)) === null)
  ok('members can read the column (a link everyone may follow)', (await member(() => one('select soundcloud_url u from artists where id = $1', [spotifyOnly]))).u === null)

  // -- Authorization -------------------------------------------------------------------------------------------------
  const asMember = await failure(() => set(a1, URL1, null, member))
  ok('a member cannot link a SoundCloud profile (42501) and nothing changed', asMember?.code === '42501' && (await current(a1)) === null, asMember?.message)
  const direct = await failure(() => admin(() => q('update artists set soundcloud_url = $2 where id = $1', [a1, URL1])))
  ok('an administrator cannot write the column directly either: only the checked function can (no column grant)', direct?.code === '42501', direct?.message)
  const directMember = await failure(() => member(() => q('update artists set soundcloud_url = $2 where id = $1', [a1, URL1])))
  ok('a member cannot write the column directly', directMember?.code === '42501', directMember?.message)
  const insertColumn = await failure(() => member(() => q("insert into artists(artist_name, is_active, soundcloud_url) values ('Sneaky', false, $1)", [URL1])))
  ok('a member cannot create an artist with a SoundCloud link', insertColumn?.code === '42501', insertColumn?.message)
  for (const [role, label] of [['anon', 'a signed-out caller'], ['service_role', 'the service role']]) {
    const denied = await failure(() => as(role, null, () => q('select public.set_artist_soundcloud($1, $2, null)', [a1, URL1])))
    ok(`${label} cannot call set_artist_soundcloud (no execute privilege)`, denied?.code === '42501', denied?.message)
  }
  const fn = await one(`select p.prosecdef, array_to_string(p.proconfig, ',') cfg from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'set_artist_soundcloud'`)
  ok('set_artist_soundcloud is SECURITY DEFINER with an empty search_path', fn.prosecdef === true && /search_path=""/.test(fn.cfg), JSON.stringify(fn))

  // -- Link, change, unlink ------------------------------------------------------------------------------------------
  const before = await one('select * from artists where id = $1', [spotifyOnly])
  const mark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  const linked = await set(spotifyOnly, URL1)
  ok('an administrator links a SoundCloud profile to a Spotify-linked artist', linked.status === 'linked' && linked.soundcloud_url === URL1, JSON.stringify(linked))
  const after = await one('select * from artists where id = $1', [spotifyOnly])
  const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).sort().join()
  ok('linking SoundCloud changed only soundcloud_url: Spotify, Apple Music, artwork, name, tracking and id are as before', changed === 'soundcloud_url', changed)
  ok('an artist can be SoundCloud only (no Spotify, no Apple Music) and linking never turns release tracking on',
    (await set(a1, URL2)).status === 'linked' && (await one('select spotify_id s, apple_music_artist_id a, is_active t from artists where id = $1', [a1])).s === null && (await current(a1)) === URL2 && !(await one('select is_active t from artists where id = $1', [a1])).t)
  ok('linking the same profile again is "unchanged" and writes nothing', (await set(a1, URL2, URL2)).status === 'unchanged')
  const events = await q("select c.changes from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1 and c.entity_type = 'artist' and c.operation = 'updated' order by c.id", [mark])
  ok('each link is one audited artist update naming exactly soundcloud_url, with the link kept readable',
    events.length === 2 && events.every((e) => Object.keys(e.changes).join() === 'soundcloud_url') && events[0].changes.soundcloud_url.to === URL1, JSON.stringify(events))

  const stale = await set(a1, URL3, null)
  ok('a stale change (the caller saw no link but one is saved now) changes nothing', stale.status === 'stale' && stale.soundcloud_url === URL2 && (await current(a1)) === URL2, JSON.stringify(stale))
  const replaced = await set(a1, URL3, URL2)
  ok('changing the link with the value the caller saw replaces it', replaced.status === 'linked' && (await current(a1)) === URL3)
  const conflict = await set(a2, URL3)
  ok('a profile another artist holds is a conflict that names that artist, and nothing changes',
    conflict.status === 'conflict' && conflict.holder?.id === a1 && conflict.holder?.artist_name === 'Example One' && (await current(a2)) === null, JSON.stringify(conflict))
  for (const [label, url] of [
    ['another host', 'https://example.com/example-one'], ['an http link', 'http://soundcloud.com/example-two'], ['a www host', 'https://www.soundcloud.com/example-two'],
    ['upper case', 'https://soundcloud.com/Example-Two'], ['a track path', 'https://soundcloud.com/example-two/a-track'], ['a trailing slash', 'https://soundcloud.com/example-two/'],
    ['a query', 'https://soundcloud.com/example-two?x=1'], ['a two-character name', 'https://soundcloud.com/ab'], ['a 26-character name', `https://soundcloud.com/${'a'.repeat(26)}`],
    ['a dot in the name', 'https://soundcloud.com/ex.ample'], ['a javascript scheme', 'javascript:alert(1)//soundcloud.com/example-two'], ['an empty path', 'https://soundcloud.com/'],
  ]) {
    const r = await set(a2, url)
    ok(`${label} is refused as invalid and nothing changes`, r.status === 'invalid' && (await current(a2)) === null, JSON.stringify(r))
  }
  ok('a 25-character permalink is accepted', (await set(a3, `https://soundcloud.com/${'a'.repeat(25)}`)).status === 'linked')
  await set(a3, null, `https://soundcloud.com/${'a'.repeat(25)}`)
  ok('a missing artist is reported not_found', (await set('f1240000-0000-4000-8000-00000000ffff', URL1)).status === 'not_found')
  const unlinked = await set(a1, null, URL3)
  ok('unlinking clears the column and nothing else', unlinked.status === 'unlinked' && unlinked.soundcloud_url === null && (await current(a1)) === null)
  ok('unlinking an unlinked artist is "unchanged"', (await set(a1, null, null)).status === 'unchanged')
  ok('unlinking with a stale expectation changes nothing', (await set(spotifyOnly, null, 'https://soundcloud.com/other')).status === 'stale' && (await current(spotifyOnly)) === URL1)
  const unlinkedSpot = await set(spotifyOnly, null, URL1)
  const kept = await one('select spotify_id, spotify_url, image_url, artist_name, is_active from artists where id = $1', [spotifyOnly])
  ok('unlinking SoundCloud leaves Spotify, artwork, name and tracking untouched', unlinkedSpot.status === 'unlinked' && kept.spotify_id === SP1 && kept.image_url === IMG && kept.artist_name === 'Spot Only' && kept.is_active === false)
  const unlinkEvent = await q("select c.changes from private.audit_changes c where c.entity_id = $1 and c.operation = 'updated' order by c.id desc limit 1", [spotifyOnly])
  ok('the unlink is audited with the link it removed', unlinkEvent[0]?.changes?.soundcloud_url?.from === URL1 && unlinkEvent[0].changes.soundcloud_url.to === undefined, JSON.stringify(unlinkEvent))
  ok('a profile freed by unlinking can be linked to another artist', (await set(a2, URL3)).status === 'linked')
  await set(a2, null, URL3)

  // -- Table constraints (as the database owner, so the function is not in the way) ----------------------------------
  const constraint = async (sql, params) => (await failure(() => db.query(sql, params)))?.code
  ok('the database refuses a non-SoundCloud host', await constraint('update artists set soundcloud_url = $2 where id = $1', [a3, 'https://evil.example/example-one']) === '23514')
  ok('the database refuses a track URL', await constraint('update artists set soundcloud_url = $2 where id = $1', [a3, 'https://soundcloud.com/example-one/track']) === '23514')
  ok('the database refuses a javascript scheme URL', await constraint('update artists set soundcloud_url = $2 where id = $1', [a3, 'javascript:alert(1)//soundcloud.com/abc']) === '23514')
  await db.query('update artists set soundcloud_url = $2 where id = $1', [a3, 'https://soundcloud.com/unique-one'])
  ok('the database enforces one artist per SoundCloud profile', await constraint('update artists set soundcloud_url = $2 where id = $1', [a2, 'https://soundcloud.com/unique-one']) === '23505')
  await db.query('update artists set soundcloud_url = null where id = $1', [a3])

  // -- Audit coverage ------------------------------------------------------------------------------------------------
  const rule = await q("select rule from private.audit_rules() where table_name = 'artists' and column_name = 'soundcloud_url'")
  ok('the audit rules list the new column once, as a link', rule.length === 1 && rule[0].rule === 'link', JSON.stringify(rule))

  // -- FT-0383 (V2.2.1): the mark "not on Apple Music / SoundCloud" ---------------------------------------------------
  const marks = () => one('select apple_music_absent a, soundcloud_absent s from artists where id = $1', [a2])
  const absentMark = (platform, absent, who = admin, artist = a2) => who(async () => (await one('select public.set_artist_platform_absent($1, $2, $3) r', [artist, platform, absent])).r)
  ok('FT-0383: an artist starts with neither mark', JSON.stringify(await marks()) === '{"a":false,"s":false}')
  ok('an administrator marks one service, and only that one', (await absentMark('soundcloud', true)).status === 'saved' && JSON.stringify(await marks()) === '{"a":false,"s":true}')
  await set(a2, URL3)
  ok('linking a profile removes the mark for that service', (await marks()).s === false)
  ok('a linked artist cannot be marked for that service', (await absentMark('soundcloud', true)).status === 'linked' && (await marks()).s === false)
  await set(a2, null, URL3)
  await absentMark('apple', true)
  ok('the mark can be taken back', (await absentMark('apple', false)).status === 'saved' && (await marks()).a === false)
  const markedByMember = await failure(() => absentMark('apple', true, member))
  ok('a member cannot mark an artist (42501), by the function or by writing the column', markedByMember?.code === '42501' && (await failure(() => member(() => q('update artists set apple_music_absent = true where id = $1', [a2]))))?.code === '42501' && (await marks()).a === false, markedByMember?.message)
  ok('a signed-out caller has no execute right on the mark', (await failure(() => as('anon', null, () => q("select public.set_artist_platform_absent($1, 'apple', true)", [a2]))))?.code === '42501')
  ok('an unknown service is refused', (await failure(() => absentMark('tidal', true)))?.code === '22023')
  const absentRules = await q("select column_name c from private.audit_rules() where table_name = 'artists' and column_name like '%_absent' order by 1")
  ok('the audit records every mark (Spotify since MIG-141)', JSON.stringify(absentRules) === '[{"c":"apple_music_absent"},{"c":"soundcloud_absent"},{"c":"spotify_absent"}]', JSON.stringify(absentRules))
}
