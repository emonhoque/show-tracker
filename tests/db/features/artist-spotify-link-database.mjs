import { dbSession } from '../../helpers/database/db-session.mjs'
// Linking an existing artist to Spotify, and removing the link, inside the canonical database suite. No migration was added: these confirm
// that the writes the Spotify link route makes (a member's own session, conditional on what was read) and the unlink route makes (one
// conditional update by the secret-key client, naming the administrator as the actor) work on the existing columns,
// grants, constraints, guard and audit trigger. Group removal and show preservation are covered by the Series checks and the
// audit checks in this suite. All data is synthetic.

const ADMIN = 'a1800000-0000-4000-8000-0000000000ad'
const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'
const SP2 = 'BBBBBBBBBBBBBBBBBBBBB2'
const SP3 = 'CCCCCCCCCCCCCCCCCCCCC3'
const SP4 = 'DDDDDDDDDDDDDDDDDDDDD4'
const PLAIN_MEMBER = 'a1800000-0000-4000-8000-0000000000b1'
const IMG = 'https://i.scdn.co/image/ab6761610000e5eb11111111'

export async function artistSpotifyLinkChecks(db, ok) {
  const { q, one, member, failure, as } = dbSession(db, { headers: true })
  const server = (fn, actor) => as('service_role', null, fn, actor ? { 'x-audit-actor': actor } : undefined)

  await db.query("insert into invitations(email, token_hash, expires_at) values ('m18@example.test', encode(extensions.digest('m18', 'sha256'), 'hex'), now() + interval '7 days')")
  await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'm18@example.test', '{\"provider\":\"email\"}', $2)",
    [ADMIN, JSON.stringify({ invite_token: 'm18', display_name: 'Ada Admin' })])
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
  await db.query("insert into invitations(email, token_hash, expires_at) values ('m18m@example.test', encode(extensions.digest('m18m', 'sha256'), 'hex'), now() + interval '7 days')")
  await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'm18m@example.test', '{\"provider\":\"email\"}', $2)",
    [PLAIN_MEMBER, JSON.stringify({ invite_token: 'm18m', display_name: 'Mia Member' })])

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

  // ---- Removing the link: the one conditional update the unlink route makes -------------------------------------------------
  const tracked = (await server(() => one("insert into artists(artist_name, is_active, spotify_id, spotify_url, image_url, genres) values ('Tracked Act', true, $1, $2, $3, array['dubstep']) returning id",
    [SP3, `https://open.spotify.com/artist/${SP3}`, IMG]))).id
  await server(() => q("update artists set apple_music_artist_id = '1000009', apple_music_url = 'https://music.apple.com/us/artist/tracked-act/1000009' where id = $1", [tracked]))
  await server(() => q("insert into releases(artist_id, spotify_id, name, release_type, release_date, image_url, artists) values ($1, 'REL000000000000000001', 'Old Record', 'album', '2026-01-02', $2, $3::jsonb)",
    [tracked, IMG, JSON.stringify([{ id: SP3, name: 'Tracked Act' }])]))
  await db.query("insert into shows(id, title, date_time, time_local, venue, city) values ('a1800000-0000-4000-8000-000000000501', 'Unlink Fixture', now() + interval '10 days', '20:00', 'Hall', 'City')")
  await db.query("insert into show_lineup(show_id, slot, artist_id, billed_name, billing) values ('a1800000-0000-4000-8000-000000000501', 0, $1, 'Tracked Act', 'Support')", [tracked])
  const before = await one('select * from artists where id = $1', [tracked])
  const releasesBefore = JSON.stringify(await q('select * from releases where artist_id = $1 order by id', [tracked]))
  const lineupBefore = JSON.stringify(await q('select * from show_lineup where artist_id = $1 order by id', [tracked]))
  const unlinkMark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m

  const memberClear = await failure(() => member(PLAIN_MEMBER, () => q('update artists set spotify_id = null, spotify_url = null, is_active = false where id = $1', [tracked])))
  ok('a member session cannot clear a Spotify profile (identity guard, or the column grants) and nothing changed', memberClear?.code === '42501' && (await one('select spotify_id s from artists where id = $1', [tracked])).s === SP3, memberClear?.message)
  const sessionClear = await failure(() => member(ADMIN, () => q('update artists set spotify_id = null, spotify_url = null where id = $1', [tracked])))
  ok('clearing the profile of a tracked artist is refused by artists_tracking_requires_spotify: tracking has to stop in the same write', sessionClear?.code === '23514', sessionClear?.message)
  const sessionTracking = await failure(() => member(ADMIN, () => q('update artists set is_active = false where id = $1', [tracked])))
  ok('an administrator session cannot write is_active, so the removal needs the secret-key client for the one write', sessionTracking?.code === '42501', sessionTracking?.message)

  const unlink = (artistId, expected) => server(() => q('update artists set spotify_id = null, spotify_url = null, is_active = false where id = $1 and spotify_id = $2 returning id', [artistId, expected]), ADMIN)
  ok('a stale unlink (the artist holds a different profile now) updates nothing', (await unlink(tracked, SP2)).length === 0)
  ok('the unlink writes in one statement: the identity, the Spotify address and tracking', (await unlink(tracked, SP3)).length === 1)
  const after = await one('select * from artists where id = $1', [tracked])
  ok('only spotify_id, spotify_url and is_active changed: the name, slug, artwork, genres and the Apple Music profile are as before',
    after.spotify_id === null && after.spotify_url === null && after.is_active === false &&
    ['id', 'artist_name', 'slug', 'image_url', 'genres', 'apple_music_artist_id', 'apple_music_url', 'disambiguation', 'created_at'].every((c) => JSON.stringify(after[c]) === JSON.stringify(before[c])))
  ok('the stored releases and the lineup entry are exactly as they were',
    JSON.stringify(await q('select * from releases where artist_id = $1 order by id', [tracked])) === releasesBefore &&
    JSON.stringify(await q('select * from show_lineup where artist_id = $1 order by id', [tracked])) === lineupBefore)
  const unlinkEvents = (await q('select e.actor_id, c.entity_type, c.operation, c.changes from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1 order by c.id', [unlinkMark]))
    .filter((e) => e.entity_type === 'artist' && e.operation === 'updated')
  ok('the removal is one audited artist update, under the administrator, naming the Spotify fields and tracking',
    unlinkEvents.length === 1 && unlinkEvents[0].actor_id === ADMIN && Object.keys(unlinkEvents[0].changes).sort().join() === 'is_active,spotify_id,spotify_url', JSON.stringify(unlinkEvents))
  const relink = await member(ADMIN, () => q('update artists set spotify_id = $1, spotify_url = $2 where id = $3 returning id', [SP4, `https://open.spotify.com/artist/${SP4}`, tracked]))
  ok('the unlinked artist can be linked again, to another profile, by the ordinary link write; tracking stays off', relink.length === 1 && (await one('select is_active a from artists where id = $1', [tracked])).a === false)
}
