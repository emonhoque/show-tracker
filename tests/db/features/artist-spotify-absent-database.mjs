import { dbSession } from '../../helpers/database/db-session.mjs'
// FT-0383, MIG-141: the mark "not on Spotify", beside "not on Apple Music" and "not on SoundCloud".
// Administrators only, reversible, refused for a linked artist, cleared by linking Spotify by any route, independent of the other two marks,
// and it never unlinks, never changes tracking and never touches the artist's lineup. All data is synthetic.

const ADMIN = 'f3830000-0000-4000-8000-0000000000ad'
const MEMBER = 'f3830000-0000-4000-8000-0000000000b1'
const SP1 = 'BBBBBBBBBBBBBBBBBBBBB1'
const SP2 = 'BBBBBBBBBBBBBBBBBBBBB2'

export async function artistSpotifyAbsentChecks(db, ok) {
  const { q, one, as, failure } = dbSession(db)
  const admin = (fn) => as('authenticated', ADMIN, fn)
  const member = (fn) => as('authenticated', MEMBER, fn)
  const make = async (id, email, token, name) => {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  await make(ADMIN, 'ft383admin@example.test', 'ft383a', 'Ada Admin')
  await make(MEMBER, 'ft383member@example.test', 'ft383m', 'Mia Member')
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])

  const mk = (name) => admin(() => one('insert into artists(artist_name, is_active) values ($1, false) returning id', [name]))
  const plain = (await mk('Local Opener')).id
  const other = (await mk('Other Act')).id
  // A tracked, linked artist, as the release tracker leaves one (written by the server, not through the member policies).
  const linked = (await one("insert into artists(artist_name, is_active, spotify_id, spotify_url) values ('Linked Act', true, $1, $2) returning id",
    [SP1, `https://open.spotify.com/artist/${SP1}`])).id
  const mark = (artist, absent, who = admin, platform = 'spotify') => who(async () => (await one('select public.set_artist_platform_absent($1, $2, $3) r', [artist, platform, absent])).r)
  const state = (id) => one('select spotify_absent sp, apple_music_absent am, soundcloud_absent sc, spotify_id, is_active from artists where id = $1', [id])

  const column = await q("select is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'artists' and column_name = 'spotify_absent'")
  ok('MIG-141: artists.spotify_absent exists, is required and starts false', column.length === 1 && column[0].is_nullable === 'NO' && /false/.test(column[0].column_default ?? ''), JSON.stringify(column))
  ok('an artist starts without the mark', (await state(plain)).sp === false)

  ok('an administrator marks an artist as not on Spotify, and only that mark changes', (await mark(plain, true)).status === 'saved'
    && JSON.stringify(await state(plain)) === JSON.stringify({ sp: true, am: false, sc: false, spotify_id: null, is_active: false }))
  ok('the other services stay open: Apple Music and SoundCloud can still be marked or linked on a Spotify-marked artist', (await mark(plain, true, admin, 'apple')).status === 'saved'
    && (await mark(plain, false, admin, 'apple')).status === 'saved' && (await state(plain)).sp === true)
  ok('the mark can be taken back', (await mark(plain, false)).status === 'saved' && (await state(plain)).sp === false)
  ok('a linked artist cannot be marked: the link is never removed and tracking never changes', (await mark(linked, true)).status === 'linked'
    && JSON.stringify(await state(linked)) === JSON.stringify({ sp: false, am: false, sc: false, spotify_id: SP1, is_active: true }))
  ok('an unknown artist is reported as not found', (await mark('f3830000-0000-4000-8000-00000000dead', true)).status === 'not_found')

  await mark(plain, true)
  await admin(() => q('update artists set spotify_id = $2, spotify_url = $3 where id = $1', [plain, SP2, `https://open.spotify.com/artist/${SP2}`]))
  ok('linking a Spotify profile clears the mark', JSON.stringify(await state(plain)) === JSON.stringify({ sp: false, am: false, sc: false, spotify_id: SP2, is_active: false }))
  await admin(() => q('update artists set spotify_id = null, spotify_url = null where id = $1', [plain]))
  ok('removing the link afterwards does not bring the mark back: a missing profile is not an unavailable one', (await state(plain)).sp === false)

  const byMember = await failure(() => mark(other, true, member))
  const columnByMember = await failure(() => member(() => q('update artists set spotify_absent = true where id = $1', [other])))
  ok('a member cannot mark an artist, by the function (42501) or by writing the column', byMember?.code === '42501' && columnByMember?.code === '42501' && (await state(other)).sp === false,
    `${byMember?.message} / ${columnByMember?.message}`)
  const columnByAdmin = await failure(() => admin(() => q('update artists set spotify_absent = true where id = $1', [other])))
  ok('an administrator cannot write the column directly either: only the checked function can', columnByAdmin?.code === '42501', columnByAdmin?.message)
  for (const role of ['anon', 'service_role']) {
    const denied = await failure(() => as(role, null, () => q("select public.set_artist_platform_absent($1, 'spotify', true)", [other])))
    ok(`${role} cannot call the mark (no execute privilege)`, denied?.code === '42501', denied?.message)
  }
  ok('members read the mark, like the other two', (await member(() => one('select spotify_absent v from artists where id = $1', [other]))).v === false)
  const rule = await q("select rule from private.audit_rules() where table_name = 'artists' and column_name = 'spotify_absent'")
  ok('the audit history records the mark as a value', rule.length === 1 && rule[0].rule === 'value', JSON.stringify(rule))
}
