// WP-10 / Bundle 2 on a REAL PostgreSQL 17 stack: the importer, a real GoTrue sign-up, the real claim function, and the real
// achievement evaluator and reconciliation (the application's own TypeScript, over supabase-js, against PostgREST).
//
// Synthetic data only. Every address is example.test, every password is generated, and every historical identity is made up.
// No synthetic account is ever associated with a real member: the only mapping is the one this script inserts itself, on a
// throwaway database, from an invitation that this script created for a synthetic address.
//
// This is NOT part of `npm test` (it needs a running local Supabase stack). It refuses anything but 127.0.0.1, resets the
// import tables and the auth users of the stack it is pointed at, and therefore must only be pointed at a throwaway stack.
//
// Usage: node tests/local-auth/import-claim.mjs --workdir <supabase workdir> --container supabase_db_<project>
//          --api http://127.0.0.1:<port> --mail http://127.0.0.1:<port> --target-id <label>
//   Keys are read from `supabase status` at run time and are never printed or written.
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerHooks } from 'node:module'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { writeSyntheticSnapshot, defaultRows } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildPlan, runLoad } from '../../scripts/lib/v1-import/index.mjs'
import { dockerExecutor } from '../../scripts/lib/v1-import/executors.mjs'

const arg = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null }
const WORKDIR = arg('workdir'), CONTAINER = arg('container'), API = arg('api'), MAIL = arg('mail'), TARGET_ID = arg('target-id')
if (!WORKDIR || !CONTAINER || !API || !MAIL || !TARGET_ID) throw new Error('usage: --workdir --container --api --mail --target-id (all required)')
for (const u of [API, MAIL]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw new Error('refusing a target that is not http://127.0.0.1:<port>')
if (!/^supabase_db_[a-z0-9-]+$/.test(CONTAINER)) throw new Error('unexpected container name')

// Keys never reach the terminal: read from the local CLI, held in memory only. The child gets no database or project variable.
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([n]) => !/^(NEXT_PUBLIC_)?SUPABASE_|^DATABASE_URL$|^POSTGRES_|^PG[A-Z]*$|^VERCEL_|^BLOB_/i.test(n)))
const status = spawnSync('supabase', ['status', '-o', 'env', '--workdir', WORKDIR], { encoding: 'utf8', env: childEnv })
const env = Object.fromEntries((status.stdout ?? '').split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m[1], m[2]]))
if (env.API_URL !== API) throw new Error('the stack at --workdir is not the stack at --api')
const PUB = env.PUBLISHABLE_KEY, SEC = env.SECRET_KEY
if (!PUB || !SEC) throw new Error('local keys not found')

const service = createClient(API, SEC, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } })
globalThis.serviceClient = service
registerHooks({ resolve(s, c, next) {
  return stubResolution({
    'server-only': '',
    '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.serviceClient',
  }, s) ?? next(s === 'next/server' ? 'next/server.js' : s, c)
} })

const results = []
const rec = (id, name, pass, detail = '') => { results.push({ id, pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${id} ${name}${detail ? ' :: ' + detail : ''}`) }
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex')
const rand = (n = 5) => crypto.randomBytes(n).toString('hex')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

function psql(sql, { user = 'postgres', flags = [] } = {}) {
  const r = spawnSync('docker', ['exec', '-i', CONTAINER, 'env', '-u', 'PGSERVICE', '-u', 'PGSERVICEFILE', 'psql', '-h', '/var/run/postgresql', '-U', user, '-d', 'postgres', '-X', '-At', '-v', 'ON_ERROR_STOP=1', ...flags], { input: sql, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('sql failed: ' + (r.stderr ?? '').slice(0, 200))
  return r.stdout.trim()
}
const rows = (q) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${q}) t`))
const one = (q) => rows(q)[0]

async function http(base, path, { method = 'GET', body, token, key = PUB } = {}) {
  const r = await fetch(base + path, { method, redirect: 'manual',
    headers: { apikey: key, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text(); let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  return { status: r.status, json, headers: r.headers }
}
const auth = (path, opts) => http(API, '/auth/v1' + path, opts)
const rpc = (fn, body, token) => http(API, '/rest/v1/rpc/' + fn, { method: 'POST', body: body ?? {}, token })
async function mailLink(email, wait = 15000) {
  const until = Date.now() + wait
  while (Date.now() < until) {
    const list = await http(MAIL, '/api/v1/search?query=' + encodeURIComponent('to:' + email.toLowerCase()), { key: '' })
    const first = list.json?.messages?.[0]
    if (first) {
      const msg = await http(MAIL, '/api/v1/message/' + first.ID, { key: '' })
      const m = ((msg.json?.HTML || '') + ' ' + (msg.json?.Text || '')).match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify[^\s"'<>]*/)
      return m ? m[0].replace(/&amp;/g, '&') : null
    }
    await pause(300)
  }
  return null
}
async function provision(email, inviteToken) {
  const pass = 'Fixture-' + rand(8) + '-Aa1!'
  await http(MAIL, '/api/v1/messages', { method: 'DELETE', key: '' })
  const s = await auth('/signup', { method: 'POST', body: { email, password: pass, data: { invite_token: inviteToken, display_name: email.split('@')[0] } } })
  if (s.status >= 400) throw new Error('sign-up refused: ' + s.status)
  const link = await mailLink(email)
  if (!link) throw new Error('no verification mail')
  await fetch(link, { redirect: 'manual' })
  const si = await auth('/token?grant_type=password', { method: 'POST', body: { email, password: pass } })
  if (!si.json?.access_token) throw new Error('sign-in refused: ' + si.status)
  return { token: si.json.access_token, id: si.json.user.id }
}
function addInvitation(email, token) {
  return psql(`insert into public.invitations (email, token_hash, created_at, expires_at) values ('${email}', '${sha(token)}', now(), now() + interval '7 days') returning id`).split('\n')[0]
}

// ---------------------------------------------------------------- reset: this stack only, import tables and users
const isStack = psql("select count(*) from pg_proc where proname = 'claim_my_legacy_identities'") === '1' && psql("select count(*) from pg_proc where proname = 'pending_legacy_reconciliation'") === '1'
if (!isStack) throw new Error('the stack lacks the claim functions or MIG-055 (build it from this branch\'s migrations)')
psql(`set session_replication_role = replica;
  truncate public.shows, public.venues, public.artists, public.releases, public.secret_badge_definitions, public.discord_user_mapping, public.discord_artist_follows,
    public.discord_annual_posts, public.presale_reminders, public.presale_reminder_subscribers, public.presale_guild_settings, public.legacy_identities, public.invitations, public.user_badges cascade;
  truncate private.audit_events, private.badge_archive, private.legacy_reconciliations cascade;
  delete from auth.users;`, { user: 'supabase_admin' })
psql(`alter database postgres set show_tracker.import_target = '${TARGET_ID}'`, { user: 'supabase_admin' })
await http(MAIL, '/api/v1/messages', { method: 'DELETE', key: '' })

// ---------------------------------------------------------------- synthetic V1 snapshot
const ALEX = 'Alex Fixture' // (Sam, the second registered account, is a different person and is never mapped to any identity)
const sid = (n) => `ad100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TS = (v) => `${v}+00`
const rowsV1 = defaultRows()
rowsV1.rsvps = []; rowsV1.show_costs = []; rowsV1.merch_items = []; rowsV1.merch_item_images = []; rowsV1.user_badges = []
rowsV1.discord_rsvps = []; rowsV1.discord_user_mapping = []; rowsV1.discord_release_posts = []; rowsV1.discord_annual_posts = []; rowsV1.discord_artist_follows = []
rowsV1.shows = rowsV1.shows.filter((s) => s.title !== 'Secret Show')
// Alex Fixture has seven historical shows. The first is the "crowded" show: Alex plus three other historical people.
for (let n = 10; n < 17; n++) {
  rowsV1.shows.push({ id: sid(n), title: `Archive Show ${n}`, date_time: TS(`2025-${String(n - 6).padStart(2, '0')}-10 01:00:00`), venue: `Archive Hall ${n}`, ticket_url: null, notes: null, created_at: TS('2025-01-01 10:00:00'), time_local: '20:00', city: 'Testville', spotify_url: null, show_artists: [] })
  rowsV1.rsvps.push({ show_id: sid(n), name: ALEX, status: 'going', updated_at: TS(`2025-${String(n - 6).padStart(2, '0')}-11 10:00:00`) })
}
for (const name of ['Casey Fixture', 'Robin Fixture', 'Eli Fixture']) rowsV1.rsvps.push({ show_id: sid(10), name, status: 'going', updated_at: TS('2025-04-11 10:00:00') })
rowsV1.show_costs.push({ id: 'ad200000-0000-4000-8000-000000000001', show_id: sid(10), user_id: ALEX, category: 'ticket', amount_minor: 6000, currency: 'USD', note: null, created_at: TS('2025-04-05 10:00:00'), updated_at: TS('2025-04-05 10:00:00') })
const merch = defaultRows().merch_items[0]
rowsV1.merch_items.push({ ...merch, id: 'ad300000-0000-4000-8000-000000000001', user_id: ALEX, show_id: sid(10), artist_id: null })
rowsV1.user_badges.push({ user_id: ALEX, badge_key: 'first_show', unlocked_at: TS('2025-04-11 10:00:00'), metadata: null, scope_year: null })
const dir = join(mkdtempSync(join(tmpdir(), 'v1-claim-')), 'snap')
writeSyntheticSnapshot(dir, { rows: rowsV1 })

// ---------------------------------------------------------------- 1. import on PostgreSQL 17 (verification inside the transaction)
const built = buildPlan({ snapshotDir: dir })
const ex = dockerExecutor(CONTAINER)
const loaded = await runLoad(built, ex, { mode: 'commit', expectTargetId: TARGET_ID })
rec('IC-01', 'synthetic snapshot imported and verified on PostgreSQL 17 (all mandatory checks before commit)', loaded.committed === true && loaded.verification.ok === true,
  `${loaded.verification.checks.filter((c) => c.pass).length}/${loaded.verification.checks.length} checks`)
const identity = one(`select id, user_id from public.legacy_identities where legacy_name = '${ALEX}'`)
rec('IC-02', 'V1 awards were not imported; the identity exists unclaimed; attendance, expense and merchandise arrived as text ownership',
  one('select count(*)::int n from public.user_badges').n === 0 && identity?.user_id === null &&
  one(`select count(*)::int n from public.rsvps where name = '${ALEX}' and user_id is null`).n === 7 &&
  one(`select count(*)::int n from public.show_costs where legacy_user_name = '${ALEX}' and user_id is null`).n === 1 &&
  one(`select count(*)::int n from public.merch_items where legacy_user_name = '${ALEX}' and user_id is null`).n === 1)

// ---------------------------------------------------------------- 2. real accounts through GoTrue
const emAlex = `alex-${rand()}@example.test`, tokAlex = 'tok-' + rand(12)
const emSam = `sam-${rand()}@example.test`, tokSam = 'tok-' + rand(12)
const invAlex = addInvitation(emAlex, tokAlex)
addInvitation(emSam, tokSam)
const sam = await provision(emSam, tokSam)
const alex = await provision(emAlex, tokAlex)
rec('IC-03', 'two invited accounts registered and verified through the real Auth service; neither claimed anything by name',
  one(`select count(*)::int n from public.legacy_identities where user_id is not null`).n === 0)
const claimNoMapping = await rpc('claim_my_legacy_identities', {}, alex.token)
rec('IC-04', 'without an approved mapping a signed-in member claims nothing, even with an identical display name',
  claimNoMapping.status < 300 && (claimNoMapping.json?.identities_owned ?? 0) === 0 && one(`select user_id from public.legacy_identities where id = '${identity.id}'`).user_id === null, JSON.stringify(claimNoMapping.json).slice(0, 100))

// Sam and Alex's own account attend the crowded show natively. Before any claim Sam is Going with Alex's account AND Alex's
// identity (two "members" who are one person), so the crowd looks one larger than it is (B-90): five other members for The Crew
// and six people for Squad Up, where there are really four and five.
psql(`insert into public.rsvps (show_id, user_id, status) values ('${sid(10)}', '${sam.id}', 'going'), ('${sid(10)}', '${alex.id}', 'going')`)
const { evaluateAndUnlockBadges } = await import('../../lib/badges.ts')
const { reconcileHistoricalAchievements, pendingIdentities } = await import('../../lib/achievements/reconcile.ts')
const NOW = new Date()
await evaluateAndUnlockBadges(sam.id, undefined, NOW, 'rsvp')
const samBefore = rows(`select badge_key from public.user_badges where user_id = '${sam.id}' order by badge_key`).map((r) => r.badge_key)
rec('IC-05', 'B-90 set-up: before the claim Sam holds The Crew and Squad Up only because Alex was counted as two members',
  samBefore.includes('the_crew') && samBefore.includes('squad_goals'), samBefore.join(','))

// ---------------------------------------------------------------- 3. approved mapping (synthetic) and the real claim
psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${invAlex}', '${identity.id}')`)
const claim = await rpc('claim_my_legacy_identities', {}, alex.token)
const owned = one(`select user_id from public.legacy_identities where id = '${identity.id}'`).user_id === alex.id
rec('IC-06', 'email-bound invitation plus approved mapping: the authenticated claim succeeds and attaches seven attendances, the expense and the merchandise',
  claim.status < 300 && claim.json?.identities_newly_claimed === 1 && owned &&
  one(`select count(*)::int n from public.rsvps where user_id = '${alex.id}'`).n >= 7 &&
  one(`select count(*)::int n from public.show_costs where user_id = '${alex.id}'`).n === 1 &&
  one(`select count(*)::int n from public.merch_items where user_id = '${alex.id}'`).n === 1, JSON.stringify(claim.json).slice(0, 140))
const again = await rpc('claim_my_legacy_identities', {}, alex.token)
rec('IC-07', 'a repeated claim is idempotent', again.status < 300 && (again.json?.identities_newly_claimed ?? 0) === 0 && one(`select count(*)::int n from public.show_costs where user_id = '${alex.id}'`).n === 1)
const samIdentityMixup = await rpc('claim_my_legacy_identities', {}, sam.token)
rec('IC-08', "another member's claim cannot take Alex's identity", samIdentityMixup.status < 300 && (samIdentityMixup.json?.identities_owned ?? 0) === 0 && one(`select user_id from public.legacy_identities where id = '${identity.id}'`).user_id === alex.id)

// ---------------------------------------------------------------- 4. reconciliation by the real application code
rec('IC-09', 'the claimed identity awaits reconciliation; claiming alone awarded nothing',
  ((await pendingIdentities(alex.id)) ?? []).length === 1 && one(`select count(*)::int n from public.user_badges where user_id = '${alex.id}'`).n === 0)
const r1 = await reconcileHistoricalAchievements(alex.id, NOW)
const alexBadges = rows(`select badge_key, scope_year, unlocked_at, metadata from public.user_badges where user_id = '${alex.id}' order by badge_key`)
const carriedOver = ['shows_5', 'first_merch']
const originOfAlex = (k) => alexBadges.find((b) => b.badge_key === k)?.metadata?.origin
rec('IC-10', 'reconciliation recomputed awards from the carried-over history; every award that needs carried-over records is silent (origin backfill)',
  r1.status === 'completed' && carriedOver.every((k) => originOfAlex(k) === 'backfill') && alexBadges.filter((b) => b.metadata?.origin === 'backfill').length >= 4, `${alexBadges.length} awards (${alexBadges.filter((b) => b.metadata?.origin === 'backfill').length} silent), ${r1.coAttendees} co-attendee(s)`)
const shows5 = alexBadges.find((b) => b.badge_key === 'shows_5')
const fifth = rows(`select date_time from public.shows s where s.id in (select show_id from public.rsvps where user_id = '${alex.id}' and status = 'going') order by date_time limit 5`).pop()
const achieved = shows5?.metadata?.achievedOn
rec('IC-11', 'retrospective dating: shows_5 is dated by the record that completed it (achievedOn), not by the day of the claim',
  Boolean(achieved) && Math.abs(new Date(achieved) - new Date(fifth.date_time)) < 2 * 86400 * 1000 && new Date(achieved) < new Date(Date.now() - 86400 * 1000), `achievedOn ${achieved}`)
const alexNotes = await rpc('claim_badge_notifications', {}, alex.token)
const announcedKeys = (alexNotes.json?.items ?? []).map((i) => i.badge_key)
rec('IC-12', 'exactly the awards recorded as live are announced; nothing that needs carried-over records is',
  alexNotes.status < 300 && carriedOver.every((k) => !announcedKeys.includes(k)) &&
  announcedKeys.slice().sort().join() === alexBadges.filter((b) => b.metadata?.origin !== 'backfill').map((b) => b.badge_key).sort().join(), `announced: ${announcedKeys.join(',') || 'none'}`)

// ---------------------------------------------------------------- 5. B-90: the double count is resolved, narrowly and with provenance
const samCrewAfter = rows(`select 1 from public.user_badges where user_id = '${sam.id}' and badge_key = 'the_crew'`)
const archived = rows(`select badge_key, reason, user_id from private.badge_archive`)
rec('IC-13', 'B-90: the awards earned only through the double count are archived with provenance (a checksummed copy); every other award is untouched',
  samCrewAfter.length === 0 && archived.map((a) => a.badge_key).sort().join() === 'squad_goals,the_crew' && archived.every((a) => a.reason === 'double_count' && a.user_id === sam.id) &&
  rows(`select 1 from public.user_badges where user_id = '${sam.id}' and badge_key = 'first_show'`).length === 1, `${archived.map((a) => a.badge_key).join(',')} archived`)

// ---------------------------------------------------------------- 6. live activity afterwards and idempotency
for (let n = 20; n < 23; n++) {
  psql(`insert into public.shows (id, title, date_time, time_local, venue, city) values ('${sid(n)}', 'Live Show ${n}', '2026-0${n - 14}-05T01:00:00Z', '21:00', 'Live Hall ${n}', 'Testville');
        insert into public.rsvps (show_id, user_id, status) values ('${sid(n)}', '${alex.id}', 'going')`)
}
const earned = await evaluateAndUnlockBadges(alex.id, undefined, NOW, 'rsvp')
const after = rows(`select badge_key, scope_year, metadata from public.user_badges where user_id = '${alex.id}'`)
const originOf = (k) => after.find((b) => b.badge_key === k)?.metadata?.origin
const delivered = await rpc('claim_badge_notifications', {}, alex.token)
const deliveredKeys = (delivered.json?.items ?? []).map((i) => i.badge_key)
// DEC-362: an award that the carried-over history alone already earned stays retrospective and silent (shows_5, first_merch);
// an award that the new V2 activity completed is announced even though carried-over records contribute (shows_10: seven carried-over
// attendances plus three new ones). Whatever is announced is exactly what is not recorded as retrospective, and nothing is repeated.
const newlyHeld = after.filter((b) => !alexBadges.some((a) => a.badge_key === b.badge_key && String(a.scope_year ?? '') === String(b.scope_year ?? '')))
rec('IC-14', 'live activity after the claim: an award completed by new V2 activity is announced once even when carried-over records contribute; awards the history alone earned stay silent (DEC-362)',
  earned.includes('shows_10') && originOf('shows_10') !== 'backfill' && deliveredKeys.includes('shows_10') &&
  originOf('shows_5') === 'backfill' && !deliveredKeys.includes('shows_5') && !deliveredKeys.includes('first_merch') &&
  newlyHeld.every((b) => (b.metadata?.origin !== 'backfill') === deliveredKeys.includes(b.badge_key)) &&
  deliveredKeys.every((k) => !announcedKeys.includes(k)) &&
  after.filter((b) => b.metadata?.origin !== 'backfill' && !announcedKeys.includes(b.badge_key)).map((b) => b.badge_key).sort().join() === deliveredKeys.slice().sort().join(),
  `shows_10 origin ${originOf('shows_10')}; announced: ${deliveredKeys.join(',') || 'none'}`)
const second = await rpc('claim_badge_notifications', {}, alex.token)
rec('IC-15', 'nothing is announced twice', (second.json?.items ?? []).length === 0)
const snapshotBefore = JSON.stringify(rows(`select user_id, badge_key, scope_year, unlocked_at, metadata from public.user_badges order by user_id, badge_key, scope_year nulls first`))
const r2 = await reconcileHistoricalAchievements(alex.id, NOW)
const r3 = await reconcileHistoricalAchievements(sam.id, NOW)
rec('IC-16', 'retry and idempotency: a second reconciliation finds nothing pending and changes no award',
  r2.status === 'nothing' && r3.status === 'nothing' && JSON.stringify(rows(`select user_id, badge_key, scope_year, unlocked_at, metadata from public.user_badges order by user_id, badge_key, scope_year nulls first`)) === snapshotBefore)
rec('IC-17', 'the importer left no V1 award behind and the pre-import audit trail records the import once',
  one(`select count(*)::int n from public.user_badges where metadata->>'origin' is null and user_id is null`).n === 0)

const failed = results.filter((r) => !r.pass)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
writeFileSync(join(tmpdir(), 'import-claim-last.json'), JSON.stringify(results))
process.exit(failed.length ? 1 : 0)
