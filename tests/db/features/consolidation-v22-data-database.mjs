import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-Q (MIG-099, Q-03, Q-11, Q-15): a consolidation carries the goals, bucket list, Explore progress, Home dismissal and
// "I'm Here" check-ins to the kept account, archives what is not kept, counts it in the preview, and never drops a row silently.
// Also: an artist on a private list cannot be deleted (Q-04). Synthetic data only. PGlite is one session.

const id = (n) => `99000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad)

export async function consolidationV22Checks(db, ok) {
  const { q, one, member, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) } }
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  const register = (user, name) => db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
    [user, `${name.toLowerCase().replace(/ /g, '.')}@example.test`, JSON.stringify({ display_name: name })])
  await register(ADMIN, 'Ada Admin'); await db.query('insert into public.app_admins (user_id) values ($1)', [ADMIN])
  const pair = async (n, label) => {
    const kept = id(n * 10 + 1), dup = id(n * 10 + 2)
    await register(kept, `Kay ${label}`); await register(dup, `Dee ${label}`)
    await member(kept, () => one('select public.set_my_username($1)', [`kept_${label}`])); await member(dup, () => one('select public.set_my_username($1)', [`dup_${label}`]))
    await db.query('update auth.users set banned_until = now() + interval \'30 days\' where id = $1', [dup])
    return { kept, dup, confirm: `keep kept_${label} retire dup_${label}` }
  }
  const run = async (p) => {
    const plan = (await one('select private.preview_consolidation($1, $2) r', [p.kept, p.dup])).r
    const done = (await one('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false) r', [p.kept, p.dup, ADMIN, 'signed_in_to_both', plan.digest, p.confirm])).r
    return { plan, done }
  }
  const artist = async (name) => (await one('insert into public.artists (artist_name, spotify_id) values ($1, $2) returning id', [name, `sp${name.replace(/\W/g, '')}${'X'.repeat(22)}`.slice(0, 22)])).id
  const [A, B, C, D] = [await artist('Artist A'), await artist('Artist B'), await artist('Artist C'), await artist('Artist D')]
  const goal = (user, kind, target, artistId, period = 'year', year = 2026) => db.query(
    `insert into public.member_goals (user_id, kind, target, artist_id, period_kind, period_start, period_end) values ($1, $2, $3, $4, $5, $6, $7)`,
    [user, kind, target, artistId, period, period === 'year' ? `${year}-01-01` : null, period === 'year' ? `${year}-12-31` : null])
  const count = async (table, user) => (await one(`select count(*)::int n from public.${table} where user_id = $1`, [user])).n
  const shows = []
  for (const title of ['One', 'Two']) shows.push((await one(`insert into public.shows (title, date_time, venue, time_local) values ($1, now() - interval '3 days', 'Hall', '20:00') returning id`, [title])).id)

  // One account pair with data in every V2.2 table.
  const P = await pair(1, 'a')
  await goal(P.kept, 'shows', 10); await goal(P.dup, 'shows', 10)                               // identical: one stays, its celebration carries
  await db.query(`update public.member_goals set celebrated_at = now() - interval '2 days' where user_id = $1`, [P.dup])
  await goal(P.kept, 'unique_artists', 8); await goal(P.dup, 'unique_artists', 5)               // same period, another target: kept stands, other archived
  await goal(P.dup, 'cities', 3, null, 'lifetime'); await goal(P.dup, 'artist', 2, A, 'lifetime') // distinct: both move
  await db.query(`insert into public.artist_bucket_list (user_id, artist_id, alerts, created_at) values ($1, $2, false, '2025-01-01'), ($1, $3, true, '2025-02-01'), ($4, $2, true, '2026-05-01'), ($4, $5, false, '2026-06-01')`, [P.kept, A, B, P.dup, C])
  await db.query(`insert into public.explore_progress (user_id, guide_key, revision) values ($1, 'one', 1), ($1, 'two', 2), ($2, 'one', 3), ($2, 'two', 1), ($2, 'three', 1)`, [P.kept, P.dup])
  await db.query(`insert into public.explore_home_dismissal (user_id) values ($1)`, [P.dup])
  await db.query(`insert into public.companion_arrivals (user_id, show_id, arrived_at) values ($1, $2, '2026-01-01T20:00:00Z'), ($3, $2, '2026-01-02T20:00:00Z'), ($3, $4, '2026-01-02T21:00:00Z')`, [P.kept, shows[0], P.dup, shows[1]])
  // MIG-107: the duplicate listed A and C again after seeing them; the kept account listed A again once too.
  await db.query(`insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values ($1, $2, '2024-01-01', '2025-01-01'), ($3, $2, '2024-03-01', '2026-05-01'), ($3, $4, '2025-06-01', '2026-06-01')`, [P.kept, A, P.dup, C])
  const before = await Promise.all(['member_goals', 'artist_bucket_list', 'artist_bucket_history', 'explore_progress', 'explore_home_dismissal', 'companion_arrivals'].map(async (t) => [t, (await count(t, P.kept)) + (await count(t, P.dup))]))
  await db.query(`update auth.sessions set created_at = now() - interval '2 hours' where user_id = $1`, [P.dup])
  const first = await run(P)

  await step('MIG-099: the preview counts the goals that are identical, differ only in target or fall beyond the limit, and the other V2.2 rows', async () => {
    const p = first.plan
    return (p.goals.secondary === 4 && p.goals.identical === 1 && p.goals.same_period_other_target === 1 && p.goals.beyond_limit === 0
      && p.bucket_list.secondary === 2 && p.bucket_list.both === 1 && p.bucket_list.earlier === 2 && p.explore_progress.secondary === 3 && p.explore_progress.both === 2 && p.explore_progress.secondary_ahead === 1
      && p.explore_dismissal.secondary === 1 && p.explore_dismissal.both === 0 && p.arrivals.secondary === 2 && p.arrivals.both === 1) || JSON.stringify(first.plan)
  })
  await step('MIG-099: goals: the identical goal stands once with its celebration, a goal with another target is archived, distinct goals move', async () => {
    const kept = await q('select kind, target, artist_id, celebrated_at from public.member_goals where user_id = $1 order by kind, target', [P.kept])
    const key = kept.map((r) => `${r.kind}:${r.target}`).join()
    const celebrated = kept.find((r) => r.kind === 'shows')?.celebrated_at
    const archived = await q(`select row_data from private.consolidation_archive where consolidation_id = $1 and source = 'member_goals' and reason = 'superseded'`, [first.done.consolidation_id])
    return (key === 'artist:2,cities:3,shows:10,unique_artists:8' && celebrated !== null && archived.length === 2
      && archived.map((r) => r.row_data.detail).sort().join() === 'identical,same_period_other_target' && (await count('member_goals', P.dup)) === 0
      && /one such goal/.test(first.plan.goals.explanation) && /another target/.test(first.plan.goals.explanation)
      && (() => { const o = archived.find((r) => r.row_data.detail === 'same_period_other_target')?.row_data; return o?.target === 5 && o.kind === 'unique_artists' && o.period_kind === 'year' && o.period_start === '2026-01-01' && o.user_id === P.dup })()) || JSON.stringify({ key, celebrated, archived, explanation: first.plan.goals.explanation })
  })
  await step('MIG-099: bucket list: the kept account\'s entry keeps its date and alert choice, the others move with their dates, the other is archived', async () => {
    const rows = await q('select artist_id, alerts, created_at::date::text as d from public.artist_bucket_list where user_id = $1 order by created_at', [P.kept])
    const byArtist = Object.fromEntries(rows.map((r) => [r.artist_id, r]))
    return (rows.length === 3 && byArtist[A].alerts === false && byArtist[A].d === '2025-01-01' && byArtist[B].alerts === true && byArtist[C].d === '2026-06-01'
      && (await count('artist_bucket_list', P.dup)) === 0) || JSON.stringify(rows)
  })
  await step('MIG-107: earlier listings: every one moves to the kept account with both of its dates, and none is invented for the archived entry', async () => {
    const rows = (await q('select listed_at::date::text a, ended_at::date::text b from public.artist_bucket_history where user_id = $1 order by listed_at', [P.kept])).map((r) => `${r.a} ${r.b}`).join()
    const moved = (await one(`select count(*)::int n from private.consolidation_archive where consolidation_id = $1 and source = 'artist_bucket_history' and reason = 'moved'`, [first.done.consolidation_id])).n
    return (rows === '2024-01-01 2025-01-01,2024-03-01 2026-05-01,2025-06-01 2026-06-01' && moved === 2 && (await count('artist_bucket_history', P.dup)) === 0) || JSON.stringify({ rows, moved })
  })
  await step('MIG-099: Explore progress keeps every guide at the higher revision; the Home dismissal and the check-ins carry over', async () => {
    const progress = Object.fromEntries((await q('select guide_key, revision from public.explore_progress where user_id = $1', [P.kept])).map((r) => [r.guide_key, r.revision]))
    const arr = await q('select show_id, arrived_at from public.companion_arrivals where user_id = $1 order by arrived_at', [P.kept])
    return (progress.one === 3 && progress.two === 2 && progress.three === 1 && (await count('explore_home_dismissal', P.kept)) === 1
      && arr.length === 2 && new Date(arr[0].arrived_at).toISOString() === '2026-01-01T20:00:00.000Z') || JSON.stringify({ progress, arr })
  })
  await step('MIG-099: every row is on the kept account or in the archive, and the duplicate holds nothing', async () => {
    const after = await Promise.all(before.map(async ([t]) => [t, await count(t, P.kept), await count(t, P.dup)]))
    const archived = Object.fromEntries((await q(`select source, count(*)::int n from private.consolidation_archive where consolidation_id = $1 and reason = 'superseded' group by source`, [first.done.consolidation_id])).map((r) => [r.source, r.n]))
    return after.every(([t, k, d], i) => d === 0 && k + (archived[t] ?? 0) === before[i][1]) || JSON.stringify({ before, after, archived })
  })
  await step('MIG-099: running it again changes nothing', async () => {
    const again = (await one('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false) r', [P.kept, P.dup, ADMIN, 'signed_in_to_both', first.plan.digest, P.confirm])).r
    return again.status === 'already_consolidated' || JSON.stringify(again)
  })
  await step('MIG-099: no other member can read the moved rows', async () => {
    const other = id(900); await register(other, 'Otto Other')
    const seen = await member(other, () => one(`select (select count(*) from public.member_goals) + (select count(*) from public.artist_bucket_list) + (select count(*) from public.explore_progress) as n`))
    return Number(seen.n) === 0 || JSON.stringify(seen)
  })

  // The 12-goal limit: nothing is dropped without being named.
  const L = await pair(2, 'b')
  for (let i = 1; i <= 11; i++) await goal(L.kept, 'shows', i, null, 'year', 2009 + i)
  await goal(L.dup, 'cities', 4, null, 'lifetime'); await goal(L.dup, 'new_venues', 3); await goal(L.dup, 'festivals', 1)
  await db.query(`update public.member_goals set created_at = now() - interval '5 days' where user_id = $1 and kind = 'cities'`, [L.dup])
  await db.query(`update public.member_goals set created_at = now() - interval '4 days' where user_id = $1 and kind = 'new_venues'`, [L.dup])
  await db.query(`update auth.sessions set created_at = now() - interval '2 hours' where user_id = $1`, [L.dup])
  const limited = await run(L)
  await step('MIG-099: beyond the 12-goal limit the preview says so, the oldest goals move and the rest stay in the archive', async () => {
    const kinds = (await q('select kind from public.member_goals where user_id = $1 and kind <> $2', [L.kept, 'shows'])).map((r) => r.kind).join()
    const archived = await q(`select row_data from private.consolidation_archive where consolidation_id = $1 and source = 'member_goals' and reason = 'superseded'`, [limited.done.consolidation_id])
    return (limited.plan.goals.beyond_limit === 2 && (await count('member_goals', L.kept)) === 12 && kinds === 'cities' && archived.length === 2
      && archived.every((r) => r.row_data.detail === 'over_limit') && (await count('member_goals', L.dup)) === 0) || JSON.stringify({ plan: limited.plan.goals, kinds, archived: archived.length })
  })

  // A dismissal on both, and a pair with nothing in the V2.2 tables.
  const E = await pair(3, 'c')
  await db.query(`insert into public.explore_home_dismissal (user_id) values ($1), ($2)`, [E.kept, E.dup])
  await db.query(`update auth.sessions set created_at = now() - interval '2 hours' where user_id = $1`, [E.dup])
  await step('MIG-099: a dismissal on both accounts stays once; an account with none of this data consolidates as before', async () => {
    const r = await run(E)
    return (r.done.status === 'consolidated' && (await count('explore_home_dismissal', E.kept)) === 1 && (await count('explore_home_dismissal', E.dup)) === 0) || JSON.stringify(r.done)
  })

  // Artist deletion (Q-04).
  await step('MIG-099: an artist on a private bucket list or goal cannot be deleted, and the message names no member', async () => {
    await db.query('update public.artists set is_active = false where id = $1', [D])
    await db.query(`insert into public.artist_bucket_list (user_id, artist_id) values ($1, $2)`, [P.kept, D])
    const refused = await failure(() => member(ADMIN, () => one('select public.delete_unused_artist($1)', [D])))
    await db.query('delete from public.artist_bucket_list where artist_id = $1', [D])
    await db.query(`insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values ($1, $2, '2025-01-01', '2026-01-01')`, [P.kept, D])
    const refusedEarlier = await failure(() => member(ADMIN, () => one('select public.delete_unused_artist($1)', [D])))
    await db.query('delete from public.artist_bucket_history where artist_id = $1', [D])
    await goal(P.kept, 'artist', 1, D, 'lifetime')
    const refusedGoal = await failure(() => member(ADMIN, () => one('select public.delete_unused_artist($1)', [D])))
    const still = (await one('select count(*)::int n from public.artists where id = $1', [D])).n
    await db.query('delete from public.member_goals where artist_id = $1', [D])
    await member(ADMIN, () => one('select public.delete_unused_artist($1)', [D]))
    const gone = (await one('select count(*)::int n from public.artists where id = $1', [D])).n
    const text = `${refused?.message}${refusedGoal?.message}`
    return (refused?.code === '23503' && refusedGoal?.code === '23503' && refusedEarlier?.code === '23503' && still === 1 && gone === 0 && !/kept_a|dup_a|Kay|Dee/.test(text)) || JSON.stringify({ refused, refusedGoal, still, gone })
  })
  // Member removal (WS-Q): the preview states the cascading rows as counts only, and the removal still works.
  await step('MIG-099: the removal preview counts the V2.2 member data, only as numbers, and removing the member then leaves none of it', async () => {
    const live = {
      goals: await count('member_goals', P.kept), bucket_list: (await count('artist_bucket_list', P.kept)) + (await count('artist_bucket_history', P.kept)),
      explore_progress: await count('explore_progress', P.kept), arrivals: await count('companion_arrivals', P.kept),
    }
    const plan = (await one('select private.member_removal_plan($1) p', [P.kept])).p
    const a = plan.also_removed
    const numbersOnly = Object.values(a).every((v) => Number.isInteger(v))
    const digest = (await one('select private.member_removal_digest($1) d', [JSON.stringify(plan)])).d
    await db.exec('begin')
    await db.query('select private.remove_member_data($1, $2, $3, $4)', [P.kept, ADMIN, plan.confirm_with, digest])
    await db.query(`select set_config('show_tracker.member_removal', $1, true)`, [P.kept])
    await db.query('delete from auth.users where id = $1', [P.kept])
    await db.exec('commit')
    const left = (await one(`select (select count(*) from public.member_goals where user_id = $1)::int + (select count(*) from public.artist_bucket_list where user_id = $1)::int + (select count(*) from public.artist_bucket_history where user_id = $1)::int
      + (select count(*) from public.explore_progress where user_id = $1)::int + (select count(*) from public.companion_arrivals where user_id = $1)::int n`, [P.kept])).n
    return (numbersOnly && live.goals > 0 && a.goals === live.goals && a.bucket_list === live.bucket_list && a.explore_progress === live.explore_progress
      && a.companion_items === live.arrivals && left === 0) || JSON.stringify({ a, live, left })
  })
}
