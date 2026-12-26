// Independent B-79 fixture and application integration on PostgreSQL permissions, inside the canonical DB suite.
// HTTP/SQL translation is simulated; grants, RLS, constraints, save_show and badge persistence are real PGlite SQL.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mock } from 'node:test'
import '../../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../../helpers/app/tsx-loader.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'

registerHooks({ resolve(s, c, next) {
  return stubResolution({
    'server-only': '',
    '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.permissionSession; export const readAsMember = async (read) => { const { supabase, user } = await getAuthenticatedUser(); return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }',
    '@/lib/supabase/admin': 'export const createSupabaseAdminClient = ({ auditActorId } = {}) => (auditActorId && globalThis.permissionAdminFor?.(auditActorId)) || ({ from: (...args) => globalThis.permissionAdmin.from(...args), rpc: (...args) => globalThis.permissionAdmin.rpc(...args) })',
    '@/lib/badges': `
      export * from ${JSON.stringify(new URL('../../../lib/badges.ts',import.meta.url).href)};
      import { evaluateAndUnlockBadges as evaluate } from ${JSON.stringify(new URL('../../../lib/badges.ts',import.meta.url).href)};
      export const evaluateAndUnlockBadges = (...args) => {
        const promise = evaluate(...args);
        globalThis.permissionEvaluations.add(promise);
        promise.then(() => globalThis.permissionEvaluations.delete(promise), () => globalThis.permissionEvaluations.delete(promise));
        return promise;
      };
    `,
  }, s) ?? next(s === 'next/server' ? 'next/server.js' : s, c)
} })

// This fixture is the historical chain (before the later incremental migrations) and the application reads the lineup columns those
// migrations added (V2.1 Task 6: set_tag, b2b_group). They are added here, with their table-level grants inherited, and removed
// again so the incremental files still apply cleanly to this database afterwards.
export async function badgePermissionChecks(db, migration, ok) {
  await db.exec('alter table public.show_lineup add column set_tag text, add column b2b_group smallint')
  // FT-0097: the spending read also asks for festival-wide expenses (MIG-089, a later incremental); an empty table stands in for them here.
  await db.exec('create table public.festival_costs (id uuid primary key default gen_random_uuid(), user_id uuid not null, series_id uuid not null references public.show_series(id), category text, amount_minor integer, note text, created_at timestamptz default now()); grant select on public.festival_costs to authenticated')
  // FT-0368: the member reads ask for the venue's region and country (MIG-094) and time zone (MIG-090), and for its stamp (MIG-117), later incrementals; never set here, so every place is its stored city.
  await db.exec('alter table public.venues add column region text, add column country text, add column time_zone text, add column stamp_design smallint')
  try {
    await runBadgePermissionChecks(db, migration, ok)
  } finally {
    await db.exec('alter table public.show_lineup drop column set_tag, drop column b2b_group; alter table public.venues drop column region, drop column country, drop column time_zone, drop column stamp_design; drop table public.festival_costs')
  }
}

async function runBadgePermissionChecks(db, migration, ok) {
  const A = 'a0000000-0000-4000-8000-000000000001'
  const B = 'a0000000-0000-4000-8000-000000000002'
  const id = (n) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const artist = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const venue = (n) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const q = async (sql, params) => (await db.query(sql, params)).rows
  for (const [i, uid] of [A, B].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`permission${i}@example.test`, `fixture${i}`])
    await db.query("insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values ($1,$2,'{\"provider\":\"email\"}',$3)", [uid, `permission${i}@example.test`, JSON.stringify({ invite_token: `fixture${i}`, display_name: `Fixture ${i}` })])
  }
  const names = ['Aurora Vale', 'Kit Marlow', 'Echo', 'Echo', 'DJ Nova', 'Glass Pilot']
  for (const [i, name] of names.entries()) await db.query('insert into artists(id,artist_name,spotify_id,is_active) values ($1,$2,$3,false)', [artist(i + 1), name, i === 1 ? null : String(i + 1).repeat(22)])
  for (let n = 1; n <= 3; n++) await db.query('insert into venues(id,name,city) values ($1,$2,$3)', [venue(n), `Venue ${n}`, 'City'])
  const lineups = [
    [['Aurora Vale', 1, 'Headliner'], ['The Larks', null, 'Support'], ['Kit Marlow', 2, 'Local']],
    [['Aurora Vale', 1, 'Headliner'], ['Echo', 3, 'Support'], ['DJ Nova', 5, 'Support']],
    [['Aurora Vale', 1, 'Headliner'], ['Aurora Vale', 1, 'Support'], ['dj nova', null, 'Local']],
    [['Echo', 4, 'Headliner'], ['Glass Pilot', 6, 'Headliner'], ['Aurora Vale', 1, 'Support'], ['D.J. Nova', null, 'Support'], ['The Larks', null, 'Support'], ['Kit Marlow', 2, 'Local'], ['Kit Marlow b2b DJ Nova', null, 'Local']],
    [['Aurora Vale', 1, 'Headliner']], [],
  ]
  for (let n = 1; n <= 6; n++) {
    await db.query('insert into shows(id,title,date_time,time_local,venue,city,venue_id) values ($1,$2,$3,$4,$5,$6,$7)', [id(n), `Fixture ${n}`, `2026-0${n === 5 ? 8 : n === 6 ? 5 : n}-10T01:00:00Z`, '21:00', n === 6 ? 'Historical Hall' : `Venue ${n % 3 + 1}`, 'City', n === 6 ? null : venue(n % 3 + 1)])
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${A}',false)`)
    try {
      await db.query('select public.set_show_lineup($1,$2)', [id(n), JSON.stringify(lineups[n - 1].map(([name, a, position]) => ({ name, position, artist_id: a ? artist(a) : null })))])
    } finally { await db.exec('reset role') }
    await db.query("insert into rsvps(show_id,user_id,status) values ($1,$2,'going')", [id(n), A])
    if (n !== 5) await db.query("insert into show_costs(show_id,user_id,category,amount_minor) values ($1,$2,'ticket',6000)", [id(n), A])
  }
  for (const n of [2, 4]) await db.query("insert into rsvps(show_id,user_id,status) values ($1,$2,'going')", [id(n), B])
  await db.query("insert into rsvps(show_id,name,status) values ($1,'Old Friend','going')", [id(1)])
  await db.query("insert into user_badges(user_id,badge_key,unlocked_at,metadata) values ($1,'artist_devotee','2026-01-01T00:00:00Z','{\"preserve\":true}')", [A])
  const earned = JSON.stringify(await q('select * from user_badges where user_id=$1', [A]))
  const api = pgliteApi(db, { cap: 2 })
  globalThis.permissionEvaluations = new Set()
  const drain = async () => {
    while(globalThis.permissionEvaluations.size) await Promise.allSettled([...globalThis.permissionEvaluations])
    await api.idle()
  }
  globalThis.permissionAdmin = api.client('service_role', null)
  globalThis.permissionSession = { user: { id: A }, supabase: api.client('authenticated', A) }
  const { evaluateAndUnlockBadges, backfillAllUsers, getOwnAchievements } = await import('../../../lib/badges.ts')
  const { GET: badges } = await import('../../../app/api/badges/route.ts')
  const { POST: backfill } = await import('../../../app/api/badges/backfill/route.ts')
  const { GET: recap } = await import('../../../app/api/recap/route.ts')
  const { GET: summary } = await import('../../../app/api/costs/summary/route.ts')
  const { fetchAttendance } = await import('../../../lib/dashboard/queries.ts')
  const { readMemberProfile, readMemberBadges } = await import('../../../lib/member-profile-read.ts')
  const { NextRequest } = await import('next/server.js')
  const logs = [], originalLog = console.error, originalSecret = process.env.CRON_SECRET
  console.error = (...args) => logs.push(args)
  process.env.CRON_SECRET = 'synthetic-permission-test'
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-15T16:00:00Z') })
  const request = (path) => new NextRequest(`http://localhost${path}`)
  const backfillRequest = () => new NextRequest('http://localhost/api/badges/backfill', { method: 'POST', headers: { authorization: 'Bearer synthetic-permission-test' } })
  try {
    assert.equal((await q("select has_table_privilege('service_role','public.show_lineup','select') p"))[0].p, false)
    await assert.rejects(evaluateAndUnlockBadges(A), /Could not evaluate/)
    // A failed evaluation leaves its other reads queued; they must finish before this connection is used directly.
    await drain()
    assert.equal((await badges(request('/api/badges'))).status, 500)
    await drain()
    const failed = await backfill(backfillRequest())
    assert.equal(failed.status, 500)
    assert.equal((await failed.json()).failed, 2)
    await drain()
    assert.equal(JSON.stringify(await q('select * from user_badges where user_id=$1', [A])), earned)
    assert.match(JSON.stringify(logs), /42501.*permission denied for table show_lineup/)
    assert.ok(!JSON.stringify(logs).includes(A))
    ok('MIG-033 negative control: fourteen migrations reproduce 42501, badge API 500, backfill failure, no awards', true)
    const boundary = async () => JSON.stringify(await q("select relrowsecurity, (select jsonb_agg(to_jsonb(p)) from pg_policies p where p.tablename='show_lineup') policies, (select jsonb_agg(to_jsonb(g)) from information_schema.column_privileges g where g.table_name='show_lineup' and g.grantee in ('anon','authenticated','PUBLIC')) member_acl from pg_class where oid='public.show_lineup'::regclass"))
    const before = await boundary()
    await db.exec(migration)
    await db.exec(migration) // owner's manually-present grant is safe; formal registration remains separate
    assert.equal(await boundary(), before)
    assert.deepEqual(await q("select privilege_type p from information_schema.role_table_grants where table_name='show_lineup' and grantee='service_role' order by 1"), [{ p: 'SELECT' }])
    const direct = await globalThis.permissionAdmin.from('show_lineup').select('show_id, slot').limit(1)
    assert.equal(direct.error, null); assert.equal(direct.data.length, 1)
    for (const table of ['shows', 'rsvps', 'artists', 'show_lineup', 'user_badges', 'merch_items', 'secret_badge_definitions']) {
      const result = await globalThis.permissionAdmin.from(table).select('*').limit(1)
      assert.equal(result.error, null, table)
    }
    const denied = await globalThis.permissionAdmin.from('show_lineup').insert({ show_id: id(1), slot: 10, billed_name: 'Forbidden' })
    assert.equal(denied.error.code, '42501')
    const anonymous = await api.client('anon', null).from('show_lineup').select('show_id')
    assert.equal(anonymous.error.code, '42501')
    const nonmember = await api.client('authenticated', 'a0000000-0000-4000-8000-000000000099').from('show_lineup').select('show_id')
    assert.deepEqual(nonmember.data, [])
    ok('MIG-033 positive control: SELECT only, idempotent, unchanged member/anonymous ACLs and RLS; badge tables readable', true)
    const grants = await evaluateAndUnlockBadges(A)
    assert.ok(grants.includes('diverse_taste_5')); assert.ok(grants.includes('first_show'))
    const page = await badges(request('/api/badges'))
    assert.equal(page.status, 200)
    const pageData = await page.json()
    assert.ok(pageData.awards.some((award) => award.key === 'first_show' && award.achievedOn === '2026-01-09'), 'new awards carry their Eastern achievement date')
    assert.ok(!pageData.awards.some((award) => /^secret_/.test(award.key)))
    await drain()
    assert.deepEqual(await evaluateAndUnlockBadges(A), [])
    const prior = await q("select * from user_badges where user_id=$1 and badge_key='artist_devotee'", [A])
    assert.equal(JSON.stringify(prior), earned)
    const response = await recap(request('/api/recap?year=2026'))
    assert.equal(response.status, 200)
    const data = await response.json()
    await drain()
    const profile = await readMemberProfile(globalThis.permissionSession.supabase, A)
    const home = await fetchAttendance(globalThis.permissionSession.supabase, A, new Date())
    assert.equal(profile.status, 'ok'); assert.deepEqual(profile.data.unavailable, [])
    assert.deepEqual([home.thisYear.uniqueArtists, profile.stats.byYear[2026].uniqueArtists, data.personal.artists.unique.total], [10,10,10])
    assert.equal(data.personal.artists.ranking.reduce((n,a) => n+a.count,0),15)
    assert.equal(data.community.artists.ranking.reduce((n,a) => n+a.count,0),28)
    assert.equal(data.personal.artists.ranking.find((a) => a.artistId===artist(1)).count,4)
    assert.equal(data.community.artists.ranking.find((a) => a.artistId===artist(1)).count,7)
    assert.equal(data.personal.totalShows,5)
    assert.deepEqual([profile.stats.byYear[2026].uniqueVenues,data.personal.venues.unique.total],[4,4])
    const costResponse = await summary(request('/api/costs/summary?year=2026'))
    assert.equal(costResponse.status,200)
    const costs = await costResponse.json()
    assert.deepEqual([costs.attended_spend,costs.cost_per_artist],[300,18.75])
    const own = await getOwnAchievements(globalThis.permissionSession.supabase, A)
    assert.ok(own.awards.some((award) => award.key === 'first_show' && award.achievedOn === '2026-01-09'))
    const completed = await backfill(backfillRequest())
    assert.equal(completed.status,200)
    const result = await completed.json()
    assert.deepEqual([result.processed,result.failed],[2,0])
    assert.deepEqual(await backfillAllUsers(),{processed:2,failed:0,totalNewBadges:0})
    assert.ok((await q("select count(*)::int n from private.audit_changes where entity_type='badge_backfill'"))[0].n>=2,'each backfill run is audited with counts only')
    assert.equal((await backfill(request('/api/badges/backfill'))).status,401)
    // MAINT-09.7: the same job through the real session proxy, with no session, against the real award permissions.
    {
      const { throughBoundary } = await import('../../helpers/app/app-boundary.mjs')
      const job = (authorization, method = 'POST') => throughBoundary({ POST: backfill },
        new NextRequest('http://localhost/api/badges/backfill', { method, headers: authorization ? { authorization } : {} }))
      const awards = async () => JSON.stringify(await q('select * from user_badges order by user_id, badge_key, scope_year'))
      await db.query("delete from user_badges where user_id=$1 and badge_key='first_show'", [A])
      const missingOne = await awards(), asked = api.requests.length
      for (const authorization of [null, 'Bearer wrong', 'synthetic-permission-test']) assert.equal((await job(authorization)).status, 401)
      assert.equal((await job('Bearer synthetic-permission-test', 'GET')).status, 405)
      assert.equal(await awards(), missingOne)
      assert.equal(api.requests.length, asked, 'a refused request reads and writes nothing')
      const allowed = await job('Bearer synthetic-permission-test')
      assert.equal(allowed.status, 200)
      assert.deepEqual(await allowed.json(), { processed: 2, failed: 0, totalNewBadges: 1 })
      assert.equal((await q("select count(*)::int n from user_badges where user_id=$1 and badge_key='first_show'", [A]))[0].n, 1)
      assert.equal(JSON.stringify(await q("select * from user_badges where user_id=$1 and badge_key='artist_devotee'", [A])), earned)
      await drain()
      ok('backfill through the session proxy: refused requests write nothing; the secret alone restores a missing award and keeps earned ones', true)
    }
    assert.ok(api.requests.some((r) => r.table==='rsvps' && Number(r.params.get('offset'))>0))
    ok('MIG-033 application paths: artist and non-artist awards, earned retention, Badges 200, Recap + badge data, paged backfill + zero awards',true)
    ok('Independent SQL B-79: 10 unique / 15 actual credits / 28 community credits / Aurora 4 and 7 / 5 shows / 4 venues / $300 ÷ 16 = $18.75',true)
    // Reproduce the audit's claim edge with the actual claim function, rather than assigning user_id in a double.
    for (const name of ['Imported Person', 'ImportedPerson']) {
      await db.query('insert into legacy_identities(legacy_name) values ($1)', [name])
      await db.query("insert into invitation_legacy_identities(invitation_id,legacy_identity_id) select i.id,l.id from invitations i,legacy_identities l where i.email='permission1@example.test' and l.legacy_name=$1",[name])
      await db.query("insert into rsvps(show_id,name,status) values ($1,$2,'going')",[id(1),name])
    }
    const claimBefore=await (await recap(request('/api/recap?year=2026'))).json()
    await drain()
    await db.query('update auth.users set email_confirmed_at=now() where id=$1',[B])
    await db.query('select private.apply_legacy_claims($1)',[B])
    const residual=await q("select user_id from rsvps where show_id=$1 and name in ('Imported Person','ImportedPerson')",[id(1)])
    assert.equal(residual.filter(r=>r.user_id===B).length,1)
    assert.equal(residual.filter(r=>r.user_id===null).length,1)
    const claimAfter=await (await recap(request('/api/recap?year=2026'))).json()
    await drain()
    assert.equal(claimBefore.community.artists.ranking.find(a=>a.artistId===artist(1)).count,9)
    // B-81: before the claim the two spellings are two unclaimed people; after it the leftover row is that one member.
    assert.equal(claimAfter.community.artists.ranking.find(a=>a.artistId===artist(1)).count,8)
    assert.equal(claimAfter.community.attendances,claimBefore.community.attendances-1)
    assert.equal((await q("select count(*)::int c from rsvps where show_id=$1 and name in ('Imported Person','ImportedPerson')",[id(1)]))[0].c,2)
    ok('Claim regression (B-81): the actual claim attaches one spelling and keeps the other row; community counts that member once, no row deleted',true)

    const photo = 'https://i.scdn.co/image/fixture-photo'
    const custom = 'https://i.scdn.co/image/fixture-custom'
    const key = 'secret_presentation_fixture'
    const twin = 'secret_merch_presentation_fixture'
    await db.query('update artists set image_url=$1 where id=$2', [photo, artist(1)])
    await db.query("insert into secret_badge_definitions(key, spotify_id, name, description, scope) values ($1,$2,'Fixture Award','Synthetic','lifetime'), ('secret_presentation_hidden',$3,'Hidden fixture','Synthetic','lifetime')",
      [key, '1'.repeat(22), '9'.repeat(22)])
    await db.query("insert into user_badges(user_id,badge_key,unlocked_at,metadata) values ($1,$2,'2025-01-01T00:00:00Z',$4), ($1,$3,clock_timestamp() + interval '1 second',$5)",
      [A, key, twin, JSON.stringify({ preserve: true }), JSON.stringify({ v: 1, achievedOn: '2026-06-10', origin: 'merch' })])
    const beforeArt = await q('select badge_key, unlocked_at, metadata from user_badges where badge_key in ($1,$2) order by badge_key', [key, twin])
    const owner = globalThis.permissionSession.supabase
    const viewer = api.client('authenticated', B)
    const { claimNotifications } = await import('../../../lib/achievements/notify.ts')
    const { fetchSecretBadgeRows, dashboardAwards, recentBadgesFrom } = await import('../../../lib/dashboard/queries.ts')
    const { enrichEarnedSecretArtwork } = await import('../../../lib/badges.ts')
    const notices = await claimNotifications(owner)
    assert.equal(notices.items.find((item) => item.key === twin)?.secretArtwork?.photoUrl, photo)
    assert.ok(!notices.items.some((item) => item.key === key), 'historical awards are never notified as new')
    const profileWithPhoto = await readMemberProfile(viewer, A)
    const shownBadges = [...profileWithPhoto.data.badges.featured, ...profileWithPhoto.data.badges.more]
    assert.equal(shownBadges.find((badge) => badge.id === key)?.secretArtwork?.photoUrl, photo)
    assert.equal(shownBadges.find((badge) => badge.id === twin)?.secretArtwork?.kind, 'merch')
    assert.ok(!JSON.stringify(profileWithPhoto.data.badges).includes('secret_presentation_hidden'))
    // The full list a visitor asks for comes from the same projection: as many as the profile counts, and no secret that was not earned.
    const everyBadge = await readMemberBadges(viewer, A)
    assert.equal(everyBadge.length, profileWithPhoto.data.badges.total)
    assert.ok(shownBadges.every((badge) => everyBadge.some((entry) => entry.id === badge.id)))
    assert.ok(everyBadge.some((badge) => badge.id === key) && !JSON.stringify(everyBadge).includes('secret_presentation_hidden'))

    await db.query('update secret_badge_definitions set image_url=$1 where key=$2', [custom, key])
    const display = await getOwnAchievements(owner, A, new Date())
    const secret = display.awards.find((award) => award.key === key).secret
    assert.equal(secret.customUrl, custom)
    assert.equal(secret.photoUrl, photo, 'the artist remains available as a fallback when custom artwork fails')
    assert.deepEqual(display.details.current[`${key}|`].map((record) => record.kind), Array(4).fill('shows'))
    assert.ok(!JSON.stringify(display).includes('secret_presentation_hidden'))

    const projected = await fetchSecretBadgeRows(owner, A, [{ badge_key: key }])
    const dashboard = recentBadgesFrom(dashboardAwards(projected, await enrichEarnedSecretArtwork(owner, projected)))
    assert.equal(dashboard.find((badge) => badge.secretArtwork?.kind === 'merch')?.secretArtwork.customUrl, custom)
    const recapBadges = await (await badges(request('/api/badges?acknowledge=false'))).json()
    assert.equal(recapBadges.awards.find((award) => award.key === twin)?.secret?.photoUrl, photo)
    assert.ok(!('qualifying' in recapBadges) && recapBadges.awards.every((award) => award.evidence === null))
    // MAINT-15 D4 supersedes "historical metadata is never rewritten" for achieved dates only. The historical award
    // gains the date its records support, as a backfill award, keeping its key, recorded date and other metadata. The
    // merch twin's stored date is supported by no current record, so it is withdrawn (MAINT-15 final corrections): the
    // award, its recorded date and its origin stay, and it shows "Recorded" until a record supports a date again.
    const afterArt = await q('select badge_key, unlocked_at, metadata from user_badges where badge_key in ($1,$2) order by badge_key', [key, twin])
    assert.deepEqual(afterArt.map((row) => [row.badge_key, String(row.unlocked_at)]), beforeArt.map((row) => [row.badge_key, String(row.unlocked_at)]))
    assert.deepEqual(afterArt[0].metadata, { ...beforeArt[0].metadata, achievedOn: null, evidence: {}, rule: `${twin}@1` })
    assert.deepEqual(afterArt[1].metadata, {
      ...beforeArt[1].metadata, v: 1, origin: 'backfill', achievedOn: afterArt[1].metadata.achievedOn,
      evidence: afterArt[1].metadata.evidence, rule: `${key}@1`,
    })
    const [evidenceShow] = await q("select to_char(date_time at time zone 'America/New_York', 'YYYY-MM-DD') as day from shows where id = $1", [afterArt[1].metadata.evidence.shows[0]])
    assert.equal(afterArt[1].metadata.achievedOn, evidenceShow.day, 'the Eastern date of the qualifying show, never the recorded date')
    assert.ok(!(await claimNotifications(owner)).items.some((item) => item.key === key), 'a dated historical award is still never announced')
    ok('presentation: historical and new secrets resolve artwork, merch stays distinct, and private records stay owner-only; MAINT-15 D4 dates the historical award without announcing it', true)
  } finally {
    await drain(); mock.timers.reset(); console.error=originalLog
    if(originalSecret===undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET=originalSecret
    delete globalThis.permissionSession; delete globalThis.permissionAdmin
    delete globalThis.permissionEvaluations
  }
}
