// MAINT-18 database checks inside the canonical database suite. No migration was added: these confirm that the writes the
// new Spotify link route makes (a member's own session, conditional on what was read) work on the existing columns,
// grants, constraints and audit trigger. Group removal and show preservation are covered by the Series checks and the
// MAINT-11 audit checks in this suite. All data is synthetic.

const ADMIN = 'a1800000-0000-4000-8000-0000000000ad'
const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'
const SP2 = 'BBBBBBBBBBBBBBBBBBBBB2'
const IMG = 'https://i.scdn.co/image/ab6761610000e5eb11111111'

export async function maint18DatabaseChecks(db, ok) {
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
  const member = (sub, fn) => as('authenticated', sub, fn)
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }

  await db.query("insert into invitations(email, token_hash, expires_at) values ('m18@example.test', encode(extensions.digest('m18', 'sha256'), 'hex'), now() + interval '7 days')")
  await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'm18@example.test', '{\"provider\":\"email\"}', $2)",
    [ADMIN, JSON.stringify({ invite_token: 'm18', display_name: 'Ada Admin' })])
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])

  const artist = (await member(ADMIN, () => one("insert into artists(artist_name, disambiguation, is_active) values ('Sully', 'Boston', false) returning id"))).id
  const other = (await member(ADMIN, () => one("insert into artists(artist_name, is_active, spotify_id) values ('Another', false, $1) returning id", [SP2]))).id
  const mark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m

  // The route's write: only the Spotify identity and artwork, conditional on the values it read.
  const link = (spotifyId, expectedSpotify, expectedImage, image) => member(ADMIN, () => q(
    `update artists set spotify_id = $1, spotify_url = $2, image_url = $3 where id = $4 and spotify_id is not distinct from $5 and image_url is not distinct from $6 returning id`,
    [spotifyId, `https://open.spotify.com/artist/${spotifyId}`, image, artist, expectedSpotify, expectedImage]))

  ok('a session writes the Spotify identity and artwork of an unlinked artist (existing grants and Spotify-artwork constraint)', (await link(SP1, null, null, IMG)).length === 1)
  const row = await one('select * from artists where id = $1', [artist])
  ok('linking changed only spotify_id, spotify_url and image_url: the name, note and tracking state are as before',
    row.artist_name === 'Sully' && row.disambiguation === 'Boston' && row.is_active === false && row.spotify_id === SP1 && row.image_url === IMG && row.id === artist)
  ok('a stale write (the artist changed since it was read) updates nothing', (await link(SP2, null, null, IMG)).length === 0)
  const clash = await failure(() => member(ADMIN, () => q('update artists set spotify_id = $1 where id = $2', [SP2, artist])))
  ok('a Spotify ID another artist holds is refused by the unique constraint (the route maps this to a conflict)', clash?.code === '23505', clash?.message)
  const events = await q('select e.id, c.entity_type, c.operation, c.changes from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1 order by c.id', [mark])
  const artistEvents = events.filter((e) => e.entity_type === 'artist' && e.operation === 'updated')
  ok('the link is one audited artist update naming exactly the Spotify fields', artistEvents.length === 1 &&
    Object.keys(artistEvents[0].changes).sort().join() === 'image_url,spotify_id,spotify_url', JSON.stringify(artistEvents))
  const refused = await failure(() => member(ADMIN, () => q("update artists set image_url = 'https://example.com/not-spotify.png' where id = $1", [other])))
  ok('artwork outside Spotify and the trusted store is still refused by the existing constraint', refused?.code === '23514', refused?.message)
}
