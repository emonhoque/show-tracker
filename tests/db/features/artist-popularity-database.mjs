import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-H (MIG-100, FT-0355): artist popularity. Members read snapshots and nothing else; only administrators claim a
// request, record a result or read progress; the cap of 18 holds across callers, separate sessions and restarts, and renews
// after 24 hours; one batch at a time; the year is always the one chosen, never the date; resuming and refreshing are different;
// a refresh never touches another year and keeps the last figures; a result can only be filed under the artist whose Spotify
// identity it names; a missing figure stays null. Synthetic data only. PGlite is one session, so concurrency is shown by what
// the database keeps (a counted row and a lease), not by two simultaneous connections.

const id = (n) => `98000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad)
const ADMIN_TWO = id(0xae)
const MEMBER = id(0x11)
const SPOTIFY = (c) => c.repeat(22)

export async function artistPopularityChecks(db, ok) {
  const { one, member, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) } }
  await db.query("update private.registration_policy set mode = 'open'")
  const register = (user, name) => db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
    [user, `${name.toLowerCase().replace(/ /g, '.')}@example.test`, JSON.stringify({ display_name: name })])
  for (const [user, name] of [[ADMIN, 'Ada Admin'], [ADMIN_TWO, 'Abe Admin']]) { await register(user, name); await db.query('insert into public.app_admins (user_id) values ($1)', [user]) }
  await register(MEMBER, 'Mia Member')
  const artist = async (name, spotify) => (await one('insert into public.artists (artist_name, spotify_id) values ($1, $2) returning id', [name, spotify])).id
  const [A, B, C] = [await artist('Artist A', SPOTIFY('a')), await artist('Artist B', SPOTIFY('b')), await artist('Artist C', SPOTIFY('c'))]
  const noSpotify = await one('insert into public.artists (artist_name, is_active) values ($1, false) returning id', ['Artist D'])
  const Y = (await one('select extract(year from current_date)::int y')).y
  const P = Y - 1
  const asAdmin = (sql, args, who = ADMIN) => member(who, () => one(sql, args))
  const record = (artistId, year, spotify, values) => asAdmin('select public.record_artist_popularity($1, $2, $3, $4::jsonb)', [artistId, year, spotify, JSON.stringify(values)])
  const next = (year, refresh = false, who = ADMIN) => member(who, async () => (await db.query('select artist_id from public.next_popularity_artists($1, 10, $2)', [year, refresh])).rows.map((r) => r.artist_id))

  await step('members and strangers cannot claim, record, list, lease, start a refresh or read progress', async () => {
    const calls = [
      ['select public.claim_popularity_request() r', []], ['select public.popularity_status($1) r', [Y]],
      ['select count(*) from public.next_popularity_artists($1, 3, false)', [Y]], ['select public.begin_popularity_batch() r', []],
      ['select public.end_popularity_batch() r', []], ['select public.start_popularity_refresh($1) r', [Y]],
      ['select public.record_artist_popularity($1, $2, $3, \'{}\'::jsonb)', [A, Y, SPOTIFY('a')]],
    ]
    for (const [sql, args] of calls) {
      const refused = await failure(() => member(MEMBER, () => one(sql, args)))
      if (refused?.code !== '42501') return JSON.stringify({ sql, refused })
    }
    return true
  })

  await step('the cap is 18 for every administrator together, each claim counts, and the 19th is refused', async () => {
    const seen = []
    for (let i = 0; i < 19; i++) seen.push((await asAdmin('select public.claim_popularity_request() r', [], i % 2 ? ADMIN_TWO : ADMIN)).r)
    return (seen[0] === 17 && seen[17] === 0 && seen[18] === -1 && (await asAdmin('select public.claim_popularity_request() r', [])).r === -1) || JSON.stringify(seen)
  })

  await step('the count is kept in the database, so a restart does not reset it, and it renews after 24 hours and not before', async () => {
    const kept = (await db.query(`select attempted from private.provider_quota where provider = 'songstats'`)).rows[0].attempted
    await db.query(`update private.provider_quota set period_start = now() - interval '23 hours' where provider = 'songstats'`)
    const early = (await asAdmin('select public.claim_popularity_request() r', [])).r
    await db.query(`update private.provider_quota set period_start = now() - interval '25 hours' where provider = 'songstats'`)
    const renewed = (await asAdmin('select public.claim_popularity_request() r', [])).r
    const status = (await asAdmin('select public.popularity_status($1) r', [Y])).r
    return (kept === 18 && early === -1 && renewed === 17 && status.attempted === 1 && status.cap === 18) || JSON.stringify({ kept, early, renewed, status })
  })

  await step('only one batch runs at a time: a second is refused until the first ends or its lease expires', async () => {
    const first = (await asAdmin('select public.begin_popularity_batch() r', [])).r
    const second = (await asAdmin('select public.begin_popularity_batch() r', [], ADMIN_TWO)).r
    await asAdmin('select public.end_popularity_batch()', [])
    const third = (await asAdmin('select public.begin_popularity_batch() r', [], ADMIN_TWO)).r
    await db.query(`update private.provider_quota set lease_until = now() - interval '1 second' where provider = 'songstats'`)
    const expired = (await asAdmin('select public.begin_popularity_batch() r', [])).r
    await asAdmin('select public.end_popularity_batch()', [])
    return (first === true && second === false && third === true && expired === true) || JSON.stringify({ first, second, third, expired })
  })

  await step('a result is filed only under the artist whose Spotify identity it names, and only for an allowed year', async () => {
    const wrong = await failure(() => record(A, Y, SPOTIFY('b'), { spotify_listeners: 5 }))
    const old = await failure(() => record(A, Y - 3, SPOTIFY('a'), { spotify_listeners: 5 }))
    const none = (await one('select count(*)::int n from public.artist_popularity')).n
    return (wrong?.code === '22023' && old?.code === '22023' && none === 0) || JSON.stringify({ wrong, old, none })
  })

  await step('a missing figure stays null, listeners are stored, and a member can read the snapshot but not write it', async () => {
    await record(A, Y, SPOTIFY('a'), { spotify_listeners: 6275189, beatport_dj_charts: 3758 })
    const row = await one('select * from public.artist_popularity where artist_id = $1', [A])
    const read = await member(MEMBER, () => one('select spotify_listeners l from public.artist_popularity where artist_id = $1', [A]))
    const write = await failure(() => member(MEMBER, () => one('insert into public.artist_popularity (artist_id, year, spotify_id) values ($1, $2, $3) returning 1', [B, Y, SPOTIFY('b')])))
    return (Number(row.spotify_listeners) === 6275189 && row.beatport_dj_charts === 3758 && row.spotify_followers === null && row.tracklist_unique_support === null
      && row.traxsource_dj_charts === null && row.provider === 'songstats' && Number(read.l) === 6275189 && write?.code === '42501') || JSON.stringify({ row, read, write })
  })

  await step('an empty answer records an artist the provider does not know and never overwrites a snapshot', async () => {
    await record(A, Y, SPOTIFY('a'), {})
    await record(B, Y, SPOTIFY('b'), {})
    const a = await one('select spotify_listeners l from public.artist_popularity where artist_id = $1 and year = $2', [A, Y])
    const b = await one('select spotify_listeners l, beatport_dj_charts x from public.artist_popularity where artist_id = $1 and year = $2', [B, Y])
    return (Number(a.l) === 6275189 && b.l === null && b.x === null) || JSON.stringify({ a, b })
  })

  await step('resuming takes only tracked artists with no snapshot for the chosen year, in a fixed order; another year starts afresh', async () => {
    const now = await next(Y)
    const earlier = await next(P)
    const status = (await asAdmin('select public.popularity_status($1) r', [Y])).r
    return (now.length === 1 && now[0] === C && earlier.length === 3 && earlier[0] === A && !earlier.includes(noSpotify.id)
      && status.tracked === 3 && status.done === 2 && status.unavailable === 1) || JSON.stringify({ now, earlier, status })
  })

  await step('an import resumed on a later day still writes the chosen year; the retrieval date is the day it ran', async () => {
    // The interrupted import of the earlier year resumes now (a later calendar year): the year comes from the choice, not from today.
    await record(A, P, SPOTIFY('a'), { spotify_listeners: 100 })
    const row = await one('select year, retrieved_on = current_date as today from public.artist_popularity where artist_id = $1 and year = $2', [A, P])
    const none = (await one('select count(*)::int n from public.artist_popularity where artist_id = $1 and year = $2', [A, Y + 1])).n
    return (row.year === P && row.today === true && none === 0) || JSON.stringify({ row, none })
  })

  await step('a refresh of one year takes only that year\'s older snapshots, never another year\'s, and keeps the last figures when the provider returns none', async () => {
    await db.query(`update public.artist_popularity set retrieved_on = current_date - 30 where year = $1`, [Y])
    await db.query(`update public.artist_popularity set retrieved_on = current_date - 30 where year = $1`, [P])
    const started = (await asAdmin('select public.start_popularity_refresh($1) r', [Y])).r
    const stale = await next(Y, true)
    const resume = await next(Y, false)
    // Refreshing A for the current year: a figure now missing keeps the earlier one, a new one replaces it, the earlier year is untouched.
    await record(A, Y, SPOTIFY('a'), { spotify_followers: 12 })
    const a = await one('select spotify_listeners l, spotify_followers f, retrieved_on = current_date as today from public.artist_popularity where artist_id = $1 and year = $2', [A, Y])
    const other = await one('select spotify_listeners l, retrieved_on < current_date as old from public.artist_popularity where artist_id = $1 and year = $2', [A, P])
    const after = await next(Y, true)
    return (stale.includes(A) && stale.includes(B) && stale.includes(C) === true && resume.length === 1
      && Number(a.l) === 6275189 && Number(a.f) === 12 && a.today === true && Number(other.l) === 100 && other.old === true
      && !after.includes(A) && started !== null) || JSON.stringify({ stale, resume, a, other, after })
  })

  await step('an artist the provider no longer knows leaves the refresh queue and keeps every earlier figure (MIG-105)', async () => {
    await db.query(`update public.artist_popularity set retrieved_on = current_date - 30 where artist_id = $1 and year = $2`, [A, Y])
    const before = await next(Y, true)
    await record(A, Y, SPOTIFY('a'), {})
    const row = await one('select spotify_listeners l, spotify_followers f, spotify_id s, retrieved_on = current_date as today from public.artist_popularity where artist_id = $1 and year = $2', [A, Y])
    const after = await next(Y, true)
    return (before.includes(A) && !after.includes(A) && row.today === true && Number(row.l) === 6275189 && Number(row.f) === 12 && row.s === SPOTIFY('a')) || JSON.stringify({ before, row, after })
  })

  await step('a refresh under way keeps its start day across calls, and a finished one can be started again on purpose', async () => {
    const today = (await one('select current_date::text d')).d
    const two = (await one('select (current_date - 2)::text d')).d
    await db.query(`update private.popularity_refresh set since = current_date - 2 where year = $1`, [Y])
    // Artists are still stale (older than the start day): another call keeps the start day.
    const kept = (await asAdmin('select public.start_popularity_refresh($1)::text r', [Y])).r
    // Everything refreshed: the next call begins a new refresh today.
    await db.query(`update public.artist_popularity set retrieved_on = current_date where year = $1`, [Y])
    const again = (await asAdmin('select public.start_popularity_refresh($1)::text r', [Y])).r
    const status = (await asAdmin('select public.popularity_status($1) r', [Y])).r
    return (kept === two && again === today && status.refresh_since === today && status.stale === 0) || JSON.stringify({ kept, two, again, today, status })
  })

  await step('a negative figure is refused, and deleting an artist removes its snapshots', async () => {
    const bad = await failure(() => record(C, Y, SPOTIFY('c'), { spotify_listeners: -1 }))
    await db.query('delete from public.artists where id = $1', [B])
    const left = (await one('select count(*)::int n from public.artist_popularity where artist_id = $1', [B])).n
    return (bad?.code === '23514' && left === 0) || JSON.stringify({ bad, left })
  })
}
