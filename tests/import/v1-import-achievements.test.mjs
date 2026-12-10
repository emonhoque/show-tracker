// WP-10 and Bundle 2 together, on a SYNTHETIC snapshot and a PGlite copy of the V2 schema: the importer carries V1 attendance
// but never V1 awards; a member who claims the carried-over identity gets awards recomputed by the real V2 evaluator and
// reconciliation, the historical ones silently (origin 'backfill'), while an award earned live afterwards is announced.
// HTTP/SQL translation is the same small simulation the other application-on-database checks use; grants, RLS, constraints,
// triggers and every database function are real.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { registerHooks } from 'node:module'
import '../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { pgliteApi } from '../helpers/database/pglite-api.mjs'
import { dbSession } from '../helpers/database/db-session.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { writeSyntheticSnapshot, defaultRows } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildPlan, runLoad } from '../../scripts/lib/v1-import/index.mjs'
import { pgliteExecutor } from '../../scripts/lib/v1-import/executors.mjs'

registerHooks({ resolve(s, c, next) {
  return stubResolution({
    'server-only': '',
    '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => ({ from: (...args) => globalThis.permissionAdmin.from(...args), rpc: (...args) => globalThis.permissionAdmin.rpc(...args) })',
  }, s) ?? next(s === 'next/server' ? 'next/server.js' : s, c)
} })

const ALEX = 'ad000000-0000-4000-8000-0000000000a1'
const NOW = new Date('2026-12-01T12:00:00Z')
const TS = (v) => `${v}+00`
const showId = (n) => `ad100000-0000-4000-8000-${String(n).padStart(12, '0')}`

// Alex has seven past shows in the V1 data (the importer's synthetic snapshot already has two). Each is a "going" RSVP by name.
function snapshotRows() {
  const rows = defaultRows()
  for (let n = 10; n < 15; n++) {
    rows.shows.push({ id: showId(n), title: `Archive Show ${n}`, date_time: TS(`2025-0${n - 8}-10 01:00:00`), venue: `Archive Hall ${n}`, ticket_url: null, notes: null, created_at: TS('2025-01-01 10:00:00'), time_local: '21:00', city: 'Testville', spotify_url: null, apple_music_url: null, google_photos_url: null, poster_url: null, show_artists: [] })
    rows.rsvps.push({ show_id: showId(n), name: 'Alex', status: 'going', updated_at: TS(`2025-0${n - 8}-11 10:00:00`) })
  }
  return rows
}

test('V1 awards are not imported; a verified claim recomputes silently, and a live award afterwards is announced', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'v1-import-ach-')), 'snap')
  writeSyntheticSnapshot(dir, { rows: snapshotRows() })
  const db = await buildV2Target()
  const { q, one, as } = dbSession(db)
  const ex = await pgliteExecutor(db)
  const built = buildPlan({ snapshotDir: dir })

  // 1. Import. The synthetic V1 data holds two award rows; neither arrives, and nothing is archived or announced.
  const real = await runLoad(built, ex, { mode: 'commit' })
  assert.deepEqual(real.verification.checks.filter((c) => !c.pass), [])
  assert.equal((await one('select count(*)::int n from user_badges')).n, 0, 'no V1 award was imported')
  assert.equal((await one('select count(*)::int n from private.badge_archive')).n, 0)
  const identity = (await one("select id, user_id from legacy_identities where legacy_name = 'Alex'"))
  assert.ok(identity.id && identity.user_id === null, 'the legacy identity exists, unclaimed')
  assert.equal((await one("select count(*)::int n from rsvps where name = 'Alex' and user_id is null")).n, 7, "Alex's attendance arrived as text ownership")

  // 2. The application on the database.
  const api = pgliteApi(db, { cap: 2 })
  const service = api.client('service_role', null)
  globalThis.permissionAdmin = { from: (t) => service.from(t), rpc: (n, a) => service.rpc(n, a) }
  globalThis.permissionEvaluations = new Set()
  const { evaluateAndUnlockBadges } = await import('../../lib/badges.ts')
  const { reconcileHistoricalAchievements, pendingIdentities } = await import('../../lib/achievements/reconcile.ts')
  const rows = () => q('select badge_key, scope_year, metadata from user_badges where user_id = $1 order by badge_key, scope_year nulls first', [ALEX])
  const notifications = () => as('authenticated', ALEX, async () => (await one('select public.claim_badge_notifications() r')).r)

  // 3. A registered member with an email-bound invitation, an approved mapping (never a name match), and the claim.
  await db.query("insert into invitations(email, token_hash, expires_at) values ('alex-import@example.test', encode(extensions.digest('alextoken', 'sha256'), 'hex'), now() + interval '7 days')")
  await db.query("insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'alex-import@example.test', now(), '{\"provider\":\"email\"}', $2)",
    [ALEX, JSON.stringify({ invite_token: 'alextoken', display_name: 'Alex Account' })])
  assert.equal((await one('select count(*)::int n from user_badges where user_id = $1', [ALEX])).n, 0, 'a new account holds no awards')
  assert.equal((await one("select user_id from legacy_identities where legacy_name = 'Alex'")).user_id, null, 'registering never claims by name')
  await db.query('insert into invitation_legacy_identities(invitation_id, legacy_identity_id) select i.id, $1 from invitations i where i.email = $2', [identity.id, 'alex-import@example.test'])
  const claim = await service.rpc('admin_apply_legacy_claims', { p_user: ALEX })
  assert.equal(claim.data.identities_newly_claimed, 1)
  assert.equal(claim.data.attached.rsvps, 7, 'seven carried-over attendances attach')
  assert.equal((await pendingIdentities(ALEX)).length, 1, 'the claimed identity awaits its reconciliation')
  assert.equal((await rows()).length, 0, 'claiming alone awards nothing')

  // 4. The reconciliation: history is recorded silently, with the origin that keeps it out of the notification queue.
  const result = await reconcileHistoricalAchievements(ALEX, NOW); await api.idle()
  assert.equal(result.status, 'completed')
  const history = await rows()
  const shows5 = history.find((r) => r.badge_key === 'shows_5')
  assert.ok(shows5, 'five or more carried-over shows earn shows_5')
  assert.equal(shows5.metadata.origin, 'backfill', 'a historical award is silent')
  assert.ok(history.every((r) => r.metadata.origin === 'backfill'), 'every award so far is historical')
  const quiet = await notifications()
  assert.equal(quiet.items.length, 0, 'nothing historical is announced')

  // 5. Live activity after the claim: Alex attends three more shows natively, in the same evaluation that also crosses ten shows
  //    in total. An award that exists only because of carried-over history stays silent; one earned from live records is announced.
  for (let n = 20; n < 23; n++) {
    await db.query("insert into shows(id, title, date_time, time_local, venue, city) values ($1, $2, $3, '21:00', $4, 'Testville')", [showId(n), `Live Show ${n}`, `2026-${String(n - 12).padStart(2, '0')}-05T01:00:00Z`, `Live Hall ${n}`])
    await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [showId(n), ALEX])
  }
  const earned = await evaluateAndUnlockBadges(ALEX, undefined, NOW, 'rsvp'); await api.idle()
  assert.ok(earned.includes('shows_10'), `ten shows in total unlock shows_10, got ${earned.join()}`)
  const after = await rows()
  const originOf = (key) => after.find((r) => `${r.badge_key}${r.scope_year ? ':' + r.scope_year : ''}` === key).metadata.origin
  assert.equal(originOf('shows_10'), 'backfill', 'shows_10 needs the carried-over shows, so it is recorded as history')
  const liveKeys = earned.filter((k) => originOf(k) !== 'backfill')
  assert.ok(liveKeys.length >= 1, `at least one award is earned purely from live records (got ${earned.join()})`)
  const delivered = await notifications()
  assert.deepEqual(delivered.items.map((i) => i.badge_key + (i.scope_year ? ':' + i.scope_year : '')).sort(), [...liveKeys].sort(), 'exactly the live awards are announced, once')
  assert.ok(!delivered.items.some((i) => ['shows_5', 'shows_10'].includes(i.badge_key)), 'no award that depends on carried-over history is ever announced')
  assert.equal((await notifications()).items.length, 0, 'and none is announced again')

  // 6. Repetition changes nothing.
  const before = JSON.stringify(await rows())
  const again = await reconcileHistoricalAchievements(ALEX, NOW); await api.idle()
  assert.equal(again.status, 'nothing')
  assert.equal(JSON.stringify(await rows()), before)
  await sleep(300); await db.close()
})
