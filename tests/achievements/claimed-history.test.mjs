// A member whose attendance was carried over under an old name claims it (DEC-362), on a SYNTHETIC history and a PGlite copy of the
// schema: awards the carried-over records earn are recorded silently (origin 'backfill'), while an award that needed the member's own
// later activity to complete is announced, even when carried-over records contribute to it.
// HTTP/SQL translation is the same small simulation the other application-on-database checks use; grants, RLS, constraints,
// triggers and every database function are real.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { registerHooks } from 'node:module'
import '../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { pgliteApi } from '../helpers/database/pglite-api.mjs'
import { dbSession } from '../helpers/database/db-session.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'

registerHooks({ resolve(s, c, next) {
  return stubResolution({
    'server-only': '',
    '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => ({ from: (...args) => globalThis.permissionAdmin.from(...args), rpc: (...args) => globalThis.permissionAdmin.rpc(...args) })',
  }, s) ?? next(s === 'next/server' ? 'next/server.js' : s, c)
} })

const ALEX = 'ad000000-0000-4000-8000-0000000000a1'
const NOW = new Date('2026-12-01T12:00:00Z')
const showId = (n) => `ad100000-0000-4000-8000-${String(n).padStart(12, '0')}`

/**
 * The carried-over history: attendance under a name, without an account, as every old record is kept. Alex went to two shows at one hall
 * (Sam to the first of them) and to `archive` more; "Alex Second", another old name of the same person, went to `second` shows.
 */
async function carriedOverHistory(db, { archive = 5, second = 0 }) {
  const month = (n) => String(n).padStart(2, '0')
  const shows = [
    { n: 1, day: '2025-03-01', hall: 'The Hall', names: ['Alex', 'Sam'] }, { n: 2, day: '2025-06-01', hall: 'The Hall', names: ['Alex'] },
    ...Array.from({ length: archive }, (_, i) => ({ n: 10 + i, day: `2025-${month(2 + i)}-10`, hall: `Archive Hall ${i}`, names: ['Alex'] })),
    ...Array.from({ length: second }, (_, i) => ({ n: 30 + i, day: `2024-${month(2 + i)}-10`, hall: `Second Hall ${i}`, names: ['Alex Second'] })),
  ]
  for (const { n, day, hall, names } of shows) {
    await db.query("insert into shows(id, title, date_time, time_local, venue, city) values ($1, $2, $3, '21:00', $4, 'Testville')", [showId(n), `Old Show ${n}`, `${day}T01:00:00Z`, hall])
    for (const name of names) await db.query("insert into rsvps(show_id, name, status) values ($1, $2, 'going')", [showId(n), name])
  }
  await db.query('insert into legacy_identities(legacy_name) select distinct name from rsvps where user_id is null')
}

/** The carried-over history, the application on the database, and a registered member who has not claimed anything yet. */
async function world(options = {}) {
  const db = await buildV2Target()
  const { q, one, as } = dbSession(db)
  await carriedOverHistory(db, options)
  const api = pgliteApi(db, { cap: 2 })
  const service = api.client('service_role', null)
  globalThis.permissionAdmin = { from: (t) => service.from(t), rpc: (n, a) => service.rpc(n, a) }
  globalThis.permissionEvaluations = new Set()
  const { evaluateAndUnlockBadges } = await import('../../lib/badges.ts')
  const { reconcileHistoricalAchievements, pendingIdentities } = await import('../../lib/achievements/reconcile.ts')
  await db.query("insert into invitations(email, token_hash, expires_at) values ('alex-claims@example.test', encode(extensions.digest('alextoken', 'sha256'), 'hex'), now() + interval '7 days')")
  await db.query("insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'alex-claims@example.test', now(), '{\"provider\":\"email\"}', $2)",
    [ALEX, JSON.stringify({ invite_token: 'alextoken', display_name: 'Alex Account' })])
  const w = {
    db, api, service, q, one, evaluateAndUnlockBadges, reconcileHistoricalAchievements, pendingIdentities,
    rows: () => q('select badge_key, scope_year, metadata from user_badges where user_id = $1 order by badge_key, scope_year nulls first', [ALEX]),
    notifications: () => as('authenticated', ALEX, async () => (await one('select public.claim_badge_notifications() r')).r),
    key: (r) => `${r.badge_key}${r.scope_year ? ':' + r.scope_year : ''}`,
    originOf: async (key) => (await w.rows()).find((r) => w.key(r) === key)?.metadata.origin,
    /** Maps a legacy name to the invitation (an approved mapping, never a name match) and applies the claim. */
    async claim(name) {
      const identity = await one('select id from legacy_identities where legacy_name = $1', [name])
      await db.query('insert into invitation_legacy_identities(invitation_id, legacy_identity_id) select i.id, $1 from invitations i where i.email = $2', [identity.id, 'alex-claims@example.test'])
      const result = await service.rpc('admin_apply_legacy_claims', { p_user: ALEX })
      assert.ok(result.data.identities_newly_claimed >= 1, JSON.stringify(result))
      return result.data
    },
    /** A live (native) show Alex attended, on the given day. */
    async liveShow(n, day) {
      await db.query("insert into shows(id, title, date_time, time_local, venue, city) values ($1, $2, $3, '21:00', $4, 'Testville')", [showId(n), `Live Show ${n}`, `${day}T01:00:00Z`, `Live Hall ${n}`])
      await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [showId(n), ALEX])
    },
    async close() { await sleep(300); await db.close() },
  }
  return w
}

test('a verified claim recomputes silently, and an award completed by V2 activity is announced although history contributes', async () => {
  const w = await world()
  const { one, rows, notifications, key } = w
  assert.equal((await one("select user_id from legacy_identities where legacy_name = 'Alex'")).user_id, null, 'the legacy identity exists, unclaimed')
  assert.equal((await one("select count(*)::int n from rsvps where name = 'Alex' and user_id is null")).n, 7, "Alex's attendance belongs to a name, not to an account")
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

  // The same member then completes three shows in V2 and reaches ten in total: completed by V2 activity, so it is announced.
  for (let n = 20; n < 23; n++) await w.liveShow(n, `2026-${String(n - 12).padStart(2, '0')}-05`)
  const earned = await w.evaluateAndUnlockBadges(ALEX, undefined, NOW, 'rsvp'); await w.api.idle()
  assert.ok(earned.includes('shows_10'), `ten shows in total unlock shows_10, got ${earned.join()}`)
  assert.equal(await w.originOf('shows_10'), 'rsvp', 'shows_10 was completed by V2 activity: live although carried-over shows contribute')
  assert.equal(await w.originOf('shows_5'), 'backfill', 'the earlier historical award stays silent and is not re-recorded')
  const delivered = await notifications()
  assert.ok(delivered.items.some((i) => i.badge_key === 'shows_10'), 'shows_10 is announced')
  assert.ok(!delivered.items.some((i) => i.badge_key === 'shows_5'), 'the historical five-show award is never announced')
  const recordedLive = new Set((await rows()).filter((r) => r.metadata.origin !== 'backfill').map(key))
  assert.ok(delivered.items.every((i) => recordedLive.has(i.badge_key + (i.scope_year ? ':' + i.scope_year : ''))), 'only awards recorded as live are announced')
  assert.equal((await notifications()).items.length, 0, 'and none is announced again')

  // Repeated historical recalculation: nothing pending, nothing re-recorded, nothing re-announced.
  const before = JSON.stringify(await rows())
  const again = await w.reconcileHistoricalAchievements(ALEX, NOW); await w.api.idle()
  assert.equal(again.status, 'nothing')
  assert.equal(await w.evaluateAndUnlockBadges(ALEX, undefined, NOW, 'badges').then((r) => r.length), 0)
  assert.equal(JSON.stringify(await rows()), before)
  assert.equal((await notifications()).items.length, 0)
  await w.close()
})

test('a new record for a previously unrecorded past show is live activity, with the correct historical achievement date', async () => {
  const w = await world({ archive: 2 }) // four historical shows in all: one short of five
  await w.claim('Alex')
  await w.reconcileHistoricalAchievements(ALEX, NOW); await w.api.idle()
  assert.equal((await w.rows()).some((r) => r.badge_key === 'shows_5'), false, 'four shows are not five')
  assert.equal((await w.notifications()).items.length, 0)

  // A show in 2024 that nobody recorded before; Alex records it now (a native RSVP on a past date).
  await w.liveShow(40, '2024-06-01')
  const earned = await w.evaluateAndUnlockBadges(ALEX, undefined, NOW, 'rsvp'); await w.api.idle()
  assert.ok(earned.includes('shows_5'), `the new record completes five, got ${earned.join()}`)
  assert.equal(await w.originOf('shows_5'), 'rsvp', 'completed by a new V2 record: live')
  const award = (await w.rows()).find((r) => r.badge_key === 'shows_5')
  const fifth = (await w.one(`select to_char(max(s.date_time) at time zone 'America/New_York', 'YYYY-MM-DD') d from shows s join rsvps r on r.show_id = s.id where r.user_id = $1 and r.status = 'going'`, [ALEX])).d
  assert.equal(award.metadata.achievedOn, fifth, 'dated by the show that completed the fifth place, not by the day it was recorded')
  assert.notEqual(award.metadata.achievedOn, '2026-12-01')
  const delivered = await w.notifications()
  assert.ok(delivered.items.some((i) => i.badge_key === 'shows_5'), 'announced once')
  assert.equal((await w.notifications()).items.length, 0)
  await w.close()
})

test('live activity before the reconciliation finishes is classified exactly as it would be afterwards, and nothing is announced twice', async () => {
  const w = await world()
  await w.claim('Alex')
  // The claimant is active before any reconciliation ran: three V2 shows, and an ordinary evaluation (no archive pass).
  for (let n = 20; n < 23; n++) await w.liveShow(n, `2026-${String(n - 12).padStart(2, '0')}-05`)
  await w.evaluateAndUnlockBadges(ALEX, undefined, NOW, 'rsvp'); await w.api.idle()
  const early = Object.fromEntries((await w.rows()).map((r) => [w.key(r), r.metadata.origin]))
  assert.equal(early.shows_5, 'backfill', 'seven historical shows earn the five-show award: silent, even in an ordinary evaluation')
  assert.equal(early.shows_10, 'rsvp', 'ten needed the V2 shows: live')
  const first = await w.notifications()
  assert.ok(first.items.some((i) => i.badge_key === 'shows_10') && !first.items.some((i) => i.badge_key === 'shows_5'))
  // The reconciliation then runs (late): it changes no classification, records nothing twice and announces nothing.
  const result = await w.reconcileHistoricalAchievements(ALEX, NOW); await w.api.idle()
  assert.equal(result.status, 'completed')
  assert.deepEqual(Object.fromEntries((await w.rows()).map((r) => [w.key(r), r.metadata.origin])), early)
  assert.equal((await w.notifications()).items.length, 0)
  await w.close()
})

test('two identities claimed at different times: whichever order, awards the historical records earn together stay silent', async () => {
  const w = await world({ archive: 1, second: 6 }) // Alex: three shows; Alex Second: six more (nine together; ten needs one more)
  await w.claim('Alex')
  await w.reconcileHistoricalAchievements(ALEX, NOW); await w.api.idle()
  assert.equal(await w.originOf('first_show'), 'backfill')
  assert.equal((await w.rows()).some((r) => r.badge_key === 'shows_5'), false, 'three shows are not five')
  await w.claim('Alex Second')
  const result = await w.reconcileHistoricalAchievements(ALEX, NOW); await w.api.idle()
  assert.equal(result.status, 'completed')
  assert.equal(await w.originOf('shows_5'), 'backfill', 'nine historical shows across two identities earn five, silently')
  assert.equal((await w.notifications()).items.length, 0, 'nothing historical is announced')
  // One V2 show then completes ten: live.
  await w.liveShow(41, '2026-03-01')
  await w.evaluateAndUnlockBadges(ALEX, undefined, NOW, 'rsvp'); await w.api.idle()
  assert.equal(await w.originOf('shows_10'), 'rsvp')
  assert.ok((await w.notifications()).items.some((i) => i.badge_key === 'shows_10'))
  await w.close()
})
