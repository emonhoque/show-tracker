// The importer and the application together, on a SYNTHETIC snapshot and a PGlite copy of the V2 schema: the importer carries V1 attendance
// but never V1 awards, and a member who claims the carried-over identity gets the awards it earns recomputed, silently (origin 'backfill').
// What happens after a claim does not depend on the importer and is checked without it: tests/achievements/claimed-history.test.mjs.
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

// Alex has five past shows in the V1 data beyond the importer's synthetic two. Each is a "going" RSVP by name.
function snapshotRows() {
  const rows = defaultRows()
  for (let n = 10; n < 15; n++) {
    rows.shows.push({ id: showId(n), title: `Archive Show ${n}`, date_time: TS(`2025-0${n - 8}-10 01:00:00`), venue: `Archive Hall ${n}`, ticket_url: null, notes: null, created_at: TS('2025-01-01 10:00:00'), time_local: '21:00', city: 'Testville', spotify_url: null, apple_music_url: null, google_photos_url: null, poster_url: null, show_artists: [] })
    rows.rsvps.push({ show_id: showId(n), name: 'Alex', status: 'going', updated_at: TS(`2025-0${n - 8}-11 10:00:00`) })
  }
  return rows
}

/** A committed synthetic import, the application on the database, and a registered member who has not claimed anything yet. */
async function world() {
  const dir = join(mkdtempSync(join(tmpdir(), 'v1-import-ach-')), 'snap')
  writeSyntheticSnapshot(dir, { rows: snapshotRows() })
  const db = await buildV2Target()
  const { q, one, as } = dbSession(db)
  const ex = await pgliteExecutor(db)
  const built = buildPlan({ snapshotDir: dir })
  const real = await runLoad(built, ex, { mode: 'commit' })
  assert.deepEqual(real.verification.checks.filter((c) => !c.pass), [])
  const api = pgliteApi(db, { cap: 2 })
  const service = api.client('service_role', null)
  globalThis.permissionAdmin = { from: (t) => service.from(t), rpc: (n, a) => service.rpc(n, a) }
  globalThis.permissionEvaluations = new Set()
  const { reconcileHistoricalAchievements, pendingIdentities } = await import('../../lib/achievements/reconcile.ts')
  await db.query("insert into invitations(email, token_hash, expires_at) values ('alex-import@example.test', encode(extensions.digest('alextoken', 'sha256'), 'hex'), now() + interval '7 days')")
  await db.query("insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'alex-import@example.test', now(), '{\"provider\":\"email\"}', $2)",
    [ALEX, JSON.stringify({ invite_token: 'alextoken', display_name: 'Alex Account' })])
  const w = {
    db, api, service, q, one, reconcileHistoricalAchievements, pendingIdentities,
    rows: () => q('select badge_key, scope_year, metadata from user_badges where user_id = $1 order by badge_key, scope_year nulls first', [ALEX]),
    notifications: () => as('authenticated', ALEX, async () => (await one('select public.claim_badge_notifications() r')).r),
    key: (r) => `${r.badge_key}${r.scope_year ? ':' + r.scope_year : ''}`,
    originOf: async (key) => (await w.rows()).find((r) => w.key(r) === key)?.metadata.origin,
    /** Maps a legacy name to the invitation (an approved mapping, never a name match) and applies the claim. */
    async claim(name) {
      const identity = await one('select id from legacy_identities where legacy_name = $1', [name])
      await db.query('insert into invitation_legacy_identities(invitation_id, legacy_identity_id) select i.id, $1 from invitations i where i.email = $2', [identity.id, 'alex-import@example.test'])
      const result = await service.rpc('admin_apply_legacy_claims', { p_user: ALEX })
      assert.ok(result.data.identities_newly_claimed >= 1, JSON.stringify(result))
      return result.data
    },
    async close() { await sleep(300); await db.close() },
  }
  return w
}

test('V1 awards are not imported, and a verified claim of an imported identity recomputes them silently', async () => {
  const w = await world()
  const { one, rows, notifications } = w
  assert.equal((await one('select count(*)::int n from user_badges')).n, 0, 'no V1 award was imported')
  assert.equal((await one('select count(*)::int n from private.badge_archive')).n, 0)
  assert.equal((await one("select user_id from legacy_identities where legacy_name = 'Alex'")).user_id, null, 'the legacy identity exists, unclaimed')
  assert.equal((await one("select count(*)::int n from rsvps where name = 'Alex' and user_id is null")).n, 7, "Alex's attendance arrived as text ownership")
  assert.equal((await one('select count(*)::int n from user_badges where user_id = $1', [ALEX])).n, 0, 'a new account holds no awards')
  assert.equal((await one("select user_id from legacy_identities where legacy_name = 'Alex'")).user_id, null, 'registering never claims by name')

  const claim = await w.claim('Alex')
  assert.equal(claim.attached.rsvps, 7, 'seven carried-over attendances attach')
  assert.equal((await w.pendingIdentities(ALEX)).length, 1, 'the claimed identity awaits its reconciliation')
  assert.equal((await rows()).length, 0, 'claiming alone awards nothing')

  // Seven carried-over shows earn the five-show award: retrospective, silent.
  const result = await w.reconcileHistoricalAchievements(ALEX, NOW); await w.api.idle()
  assert.equal(result.status, 'completed')
  const history = await rows()
  assert.equal(await w.originOf('shows_5'), 'backfill', 'seven historical shows earn shows_5 silently')
  assert.ok(history.every((r) => r.metadata.origin === 'backfill'), 'every award so far is historical')
  assert.equal((await notifications()).items.length, 0, 'nothing historical is announced')
  await w.close()
})
