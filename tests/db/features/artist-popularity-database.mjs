import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-H (MIG-100, FT-0355): artist popularity. Members read snapshots and nothing else; only administrators claim a
// request, record a result or read progress; the cap of 18 holds and renews after 24 hours; a result can only be filed under
// the artist whose Spotify identity it names; a missing figure stays null; an empty answer never overwrites a snapshot.
// Synthetic data only. PGlite is one session.

const id = (n) => `98000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad)
const MEMBER = id(0x11)
const SPOTIFY = (c) => c.repeat(22)

export async function artistPopularityChecks(db, ok) {
  const { one, member, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) } }
  await db.query("update private.registration_policy set mode = 'open'")
  const register = (user, name) => db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
    [user, `${name.toLowerCase().replace(/ /g, '.')}@example.test`, JSON.stringify({ display_name: name })])
  await register(ADMIN, 'Ada Admin'); await db.query('insert into public.app_admins (user_id) values ($1)', [ADMIN])
  await register(MEMBER, 'Mia Member')
  const artist = async (name, spotify) => (await one('insert into public.artists (artist_name, spotify_id) values ($1, $2) returning id', [name, spotify])).id
  const [A, B, C] = [await artist('Artist A', SPOTIFY('a')), await artist('Artist B', SPOTIFY('b')), await artist('Artist C', SPOTIFY('c'))]
  const noSpotify = await one('insert into public.artists (artist_name, is_active) values ($1, false) returning id', ['Artist D'])
  const asAdmin = (sql, args) => member(ADMIN, () => one(sql, args))

  await step('members and strangers cannot claim, record, list or read progress', async () => {
    const calls = [
      ['select public.claim_popularity_request() r', []],
      ['select public.popularity_status(2026) r', []],
      ['select count(*) from public.next_popularity_artists(2026, 3)', []],
      [`select public.record_artist_popularity($1, 2026, $2, '{}'::jsonb)`, [A, SPOTIFY('a')]],
    ]
    for (const [sql, args] of calls) {
      const refused = await failure(() => member(MEMBER, () => one(sql, args)))
      if (refused?.code !== '42501') return JSON.stringify({ sql, refused })
    }
    return true
  })

  await step('the cap is 18, every claim counts, and the 19th is refused', async () => {
    const seen = []
    for (let i = 0; i < 19; i++) seen.push((await asAdmin('select public.claim_popularity_request() r', [])).r)
    return (seen[0] === 17 && seen[17] === 0 && seen[18] === -1 && (await asAdmin('select public.claim_popularity_request() r', [])).r === -1) || JSON.stringify(seen)
  })

  await step('the budget renews after 24 hours and not before', async () => {
    await db.query(`update private.provider_quota set period_start = now() - interval '23 hours' where provider = 'songstats'`)
    const early = (await asAdmin('select public.claim_popularity_request() r', [])).r
    await db.query(`update private.provider_quota set period_start = now() - interval '25 hours' where provider = 'songstats'`)
    const renewed = (await asAdmin('select public.claim_popularity_request() r', [])).r
    const status = (await asAdmin('select public.popularity_status(2026) r', [])).r
    return (early === -1 && renewed === 17 && status.attempted === 1 && status.cap === 18) || JSON.stringify({ early, renewed, status })
  })

  await step('a result is filed only under the artist whose Spotify identity it names', async () => {
    const wrong = await failure(() => asAdmin(`select public.record_artist_popularity($1, 2026, $2, '{"spotify_listeners": 5}'::jsonb)`, [A, SPOTIFY('b')]))
    const none = (await one('select count(*)::int n from public.artist_popularity')).n
    return (wrong?.code === '22023' && none === 0) || JSON.stringify({ wrong, none })
  })

  await step('a missing figure stays null, listeners are stored, and a member can read the snapshot but not write it', async () => {
    await asAdmin(`select public.record_artist_popularity($1, 2026, $2, '{"spotify_listeners": 6275189, "beatport_dj_charts": 3758}'::jsonb)`, [A, SPOTIFY('a')])
    const row = await one('select * from public.artist_popularity where artist_id = $1', [A])
    const read = await member(MEMBER, () => one('select spotify_listeners l from public.artist_popularity where artist_id = $1', [A]))
    const write = await failure(() => member(MEMBER, () => one('insert into public.artist_popularity (artist_id, year, spotify_id) values ($1, 2027, $2) returning 1', [B, SPOTIFY('b')])))
    return (Number(row.spotify_listeners) === 6275189 && row.beatport_dj_charts === 3758 && row.spotify_followers === null && row.tracklist_unique_support === null
      && row.traxsource_dj_charts === null && row.provider === 'songstats' && Number(read.l) === 6275189 && write?.code === '42501') || JSON.stringify({ row, read, write })
  })

  await step('an empty answer records an artist the provider does not know and never overwrites a snapshot', async () => {
    await asAdmin(`select public.record_artist_popularity($1, 2026, $2, '{}'::jsonb)`, [A, SPOTIFY('a')])
    await asAdmin(`select public.record_artist_popularity($1, 2026, $2, '{}'::jsonb)`, [B, SPOTIFY('b')])
    const a = await one('select spotify_listeners l from public.artist_popularity where artist_id = $1 and year = 2026', [A])
    const b = await one('select spotify_listeners l, beatport_dj_charts x from public.artist_popularity where artist_id = $1 and year = 2026', [B])
    return (Number(a.l) === 6275189 && b.l === null && b.x === null) || JSON.stringify({ a, b })
  })

  await step('the next list holds only tracked artists without a snapshot this year, in a fixed order, and a new year starts again', async () => {
    const next = (year) => member(ADMIN, async () => (await db.query('select artist_id from public.next_popularity_artists($1, 10)', [year])).rows.map((r) => r.artist_id))
    const now = await next(2026)
    const later = await next(2027)
    const status = (await asAdmin('select public.popularity_status(2026) r', [])).r
    return (now.length === 1 && now[0] === C && later.length === 3 && later[0] === A && !later.includes(noSpotify.id)
      && status.tracked === 3 && status.done === 2 && status.unavailable === 1) || JSON.stringify({ now, later, status })
  })

  await step('a negative figure is refused, and deleting an artist removes its snapshots', async () => {
    const bad = await failure(() => asAdmin(`select public.record_artist_popularity($1, 2026, $2, '{"spotify_listeners": -1}'::jsonb)`, [C, SPOTIFY('c')]))
    await db.query('delete from public.artists where id = $1', [B])
    const left = (await one('select count(*)::int n from public.artist_popularity where artist_id = $1', [B])).n
    return (bad?.code === '23514' && left === 0) || JSON.stringify({ bad, left })
  })
}
