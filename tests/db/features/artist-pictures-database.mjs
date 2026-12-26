import { dbSession } from '../../helpers/database/db-session.mjs'
// The scheduled refresh of artist pictures (FT-0396): who may call it, which artists are due and in which order, and that a stored picture
// changes only while the artist is still as it was when Spotify was asked. Synthetic data only.

const MEMBER = '97000000-0000-4000-8000-000000000011'
const OLD = 'https://i.scdn.co/image/old'
const NEW = 'https://i.scdn.co/image/new'
const UPLOAD = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/artists/a.jpg'

export async function artistPictureChecks(db, ok) {
  const { q, one, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.message) } }
  const service = (fn) => as('service_role', null, fn)
  const artist = async (name, spotify, image) => (await one('insert into public.artists (artist_name, spotify_id, image_url, is_active) values ($1, $2, $3, $4) returning id', [name, spotify, image, spotify !== null])).id
  const spotify = (c) => c.repeat(22)
  const linked = await artist('Linked', spotify('a'), OLD)
  const bare = await artist('No picture yet', spotify('b'), null)
  const uploaded = await artist('Own picture', spotify('c'), UPLOAD)
  const unlinked = await artist('Not on Spotify', null, null)
  const due = () => service(async () => (await q('select id from public.artist_pictures_due()')).map((row) => row.id))
  const record = (id, spotifyId, expected, image) => service(async () => (await one('select public.record_artist_picture($1, $2, $3, $4) r', [id, spotifyId, expected, image])).r)
  const stored = async (id) => (await one('select image_url, artist_name from public.artists where id = $1', [id]))
  const checked = async (id, ago) => db.query("insert into private.artist_picture_checks values ($1, now() - $2::interval) on conflict (artist_id) do update set checked_at = excluded.checked_at", [id, ago])

  await step('only the service role may ask which pictures are due or record one, and nobody reads the table', async () => {
    for (const [role, user] of [['authenticated', MEMBER], ['anon', null]]) {
      for (const sql of ['select * from public.artist_pictures_due()', "select public.record_artist_picture(gen_random_uuid(), 'x', null, null)", 'select * from private.artist_picture_checks']) {
        const refused = await failure(() => as(role, user, () => q(sql)))
        if (refused?.code !== '42501') return { role, sql, refused }
      }
    }
    return (await failure(() => service(() => q('select * from private.artist_picture_checks'))))?.code === '42501'
  })

  await step('due are the linked artists without an uploaded picture, and no other', async () => {
    const ids = await due()
    return (ids.includes(linked) && ids.includes(bare) && !ids.includes(uploaded) && !ids.includes(unlinked)) || ids
  })

  await step('a changed picture is stored, the name stays, and the artist is not due again for about a week', async () => {
    const result = await record(linked, spotify('a'), OLD, NEW)
    const now = await stored(linked)
    const soon = await due()
    await checked(linked, '6 days')
    const sixDays = await due()
    await checked(linked, '7 days')
    const week = await due()
    return (result === 'changed' && now.image_url === NEW && now.artist_name === 'Linked' && !soon.includes(linked) && !sixDays.includes(linked) && week.includes(linked)) || { result, now }
  })

  await step('the change is in the audit log', async () =>
    (await one("select count(*)::int n from private.audit_changes where entity_id = $1 and operation = 'updated' and changes ? 'image_url'", [linked])).n === 1)

  await step('the same picture, or none at Spotify, changes nothing and still counts as read', async () => {
    const same = await record(linked, spotify('a'), NEW, NEW)
    const none = await record(linked, spotify('a'), NEW, null)
    return (same === 'unchanged' && none === 'unchanged' && (await stored(linked)).image_url === NEW && !(await due()).includes(linked)) || { same, none }
  })

  await step('nothing is written when the artist changed since: another picture, another profile, an upload, or gone', async () => {
    const results = [
      await record(linked, spotify('a'), OLD, 'https://i.scdn.co/image/late'),
      await record(linked, spotify('z'), NEW, 'https://i.scdn.co/image/late'),
      await record(uploaded, spotify('c'), UPLOAD, NEW),
      await record('97000000-0000-4000-8000-0000000000ff', spotify('a'), null, NEW),
    ]
    return (results.every((r) => r === 'moved_on') && (await stored(linked)).image_url === NEW && (await stored(uploaded)).image_url === UPLOAD) || results
  })

  await step('an address that is not a Spotify picture is refused', async () => {
    const refused = await failure(() => record(bare, spotify('b'), null, 'https://pictures.example.test/x.jpg'))
    return (refused?.code === '22023' && (await stored(bare)).image_url === null) || refused
  })

  await step('a run asks for ten at the least and for a sixth of all artists, longest unread first, never more than a hundred', async () => {
    await db.query("insert into public.artists (artist_name, spotify_id, image_url) select 'Many ' || n, lpad(n::text, 22, '0'), $1 from generate_series(1, 40) n", [OLD])
    const few = (await due()).length
    await checked(bare, '20 days')
    await db.query("insert into private.artist_picture_checks select id, now() - interval '8 days' from public.artists where artist_name like 'Many %' on conflict (artist_id) do update set checked_at = excluded.checked_at")
    const oldest = (await due())[0] === bare
    await db.query("insert into public.artists (artist_name, spotify_id, image_url) select 'More ' || n, 'm' || lpad(n::text, 21, '0'), $1 from generate_series(1, 200) n", [OLD])
    const total = (await one("select count(*)::int n from public.artists where spotify_id is not null and (image_url is null or image_url like 'https://i.scdn.co/%')")).n
    const sixth = (await due()).length
    await db.query("insert into public.artists (artist_name, spotify_id, image_url) select 'Lots ' || n, 'l' || lpad(n::text, 21, '0'), $1 from generate_series(1, 600) n", [OLD])
    const most = (await due()).length
    return (few === 10 && oldest && sixth === Math.ceil(total / 6) && most === 100) || { few, oldest, sixth, total, most }
  })

  await step('removing an artist removes its record', async () => {
    await db.query('delete from public.artists where id = $1', [linked])
    return (await one('select count(*)::int n from private.artist_picture_checks where artist_id = $1', [linked])).n === 0
  })
}
