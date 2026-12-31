// Demo Mode (TD-01b) engine: the real migrations and synthetic seed in PGlite, with each visitor's changes carried only in
// their own journal. Two separately imported copies of lib/demo/engine.ts stand in for two Vercel function instances:
// nothing a visitor does may live in an instance, so the second instance must see exactly what the journal says and the
// shared baseline must never change. Builds a fresh snapshot into a temporary directory (a few seconds).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({
  resolve(specifier, context, nextResolve) {
    return stubResolution({ 'server-only': 'export {}' }, specifier) ?? nextResolve(specifier, context)
  },
})

const { buildSnapshot } = await import('../../demo/build-snapshot.mjs')
const { DEMO_ROLES } = await import('../../lib/demo/accounts.ts')
const { emptyJournal } = await import('../../lib/demo/journal.ts')
const { SHOWS } = await import('../../demo/seed.mjs')

const { updateOrInsert } = await import('../../lib/supabase/update-or-insert.ts')
const { createClient } = await import('@supabase/supabase-js')

const JORDAN = DEMO_ROLES.member.id
const AVERY = DEMO_ROLES.admin.id
const BASE = 'https://demo.show-tracker.invalid/rest/v1/'

let workDir
let previousDir
let instanceA
let instanceB

before(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'st-demo-engine-'))
  await buildSnapshot({ outDir: join(workDir, 'demo', '.build') })
  previousDir = process.cwd()
  // The engine finds the snapshot under process.cwd()/demo/.build when it is first loaded.
  process.chdir(workDir)
  instanceA = await import('../../lib/demo/engine.ts?instance=a')
  instanceB = await import('../../lib/demo/engine.ts?instance=b')
})

after(async () => {
  await instanceA?.closeDemoDatabase()
  await instanceB?.closeDemoDatabase()
  if (previousDir) process.chdir(previousDir)
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

const claimsFor = (sub) => ({ sub, role: 'authenticated', aud: 'authenticated', aal: 'aal1', amr: [{ method: 'password', timestamp: 0 }] })

function rest(engine, { method = 'GET', path, body = null, as = null, journal = emptyJournal(), prefer = null }) {
  const headers = new Headers({ accept: 'application/json' })
  if (prefer) headers.set('prefer', prefer)
  if (body !== null) headers.set('content-type', 'application/json')
  return engine.executeRest({
    method,
    url: new URL(path, BASE),
    headers,
    body,
    role: as ? 'authenticated' : 'anon',
    claims: as ? claimsFor(as) : null,
    journal,
  })
}

async function bioOf(engine, journal, user = JORDAN) {
  const { response } = await rest(engine, { path: `profiles?select=bio&id=eq.${user}`, as: user, journal })
  assert.equal(response.status, 200)
  const rows = await response.json()
  assert.equal(rows.length, 1)
  return rows[0].bio
}

test('two engine copies are separate instances that load the same baseline', async () => {
  assert.notEqual(instanceA, instanceB)
  assert.equal(instanceA.demoMeta().snapshotSha256, instanceB.demoMeta().snapshotSha256)
  const a = await instanceA.warmDemoDatabase()
  const b = await instanceB.warmDemoDatabase()
  assert.equal(a.shows, SHOWS.length)
  assert.equal(b.shows, SHOWS.length)
  // Members' badges are awarded at build time by the app's own backfill, so a first visit writes nothing for them.
  assert.ok(instanceA.demoMeta().counts.badges >= 50, `pre-awarded badges: ${instanceA.demoMeta().counts.badges}`)
})

test('a visitor change lives only in their journal, and any instance replays it', async () => {
  const before = await bioOf(instanceA, emptyJournal())
  const write = await rest(instanceA, {
    method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { bio: 'Front row at every show.' }, as: JORDAN, prefer: 'return=representation',
  })
  assert.equal(write.response.status, 200)
  assert.equal(write.changed, true)
  assert.ok(write.journal.e.length >= 1)

  // The same visitor's next request reaches the other instance: the journal carries the change there.
  assert.equal(await bioOf(instanceB, write.journal), 'Front row at every show.')
  // The baseline itself is untouched on both instances, so a second visitor (no journal) still sees the original.
  assert.equal(await bioOf(instanceA, emptyJournal()), before)
  assert.equal(await bioOf(instanceB, emptyJournal()), before)
})

// A save that PostgREST would refuse must be refused here too: `upsert` sets every column it is sent, the key included, and these
// tables grant UPDATE on the value only. The Demo once left the key out, which hid a festival colour nobody could save.
test('festival colour and explored guides save with the member\'s own grants; an upsert over an ungranted key is refused as in production', async () => {
  let journal = emptyJournal()
  const client = (as) => createClient('https://demo.show-tracker.invalid', 'synthetic', { auth: { persistSession: false }, global: { fetch: async (input, init = {}) => {
    const url = new URL(input)
    const headers = new Headers(init.headers)
    const result = await instanceA.executeRest({ method: init.method ?? 'GET', url, headers, body: init.body ? JSON.parse(init.body) : null, role: 'authenticated', claims: claimsFor(as), journal })
    journal = result.journal
    return result.response
  } } })
  const admin = client(AVERY)
  const member = client(JORDAN)
  const { data: groups } = await admin.from('show_series').select('id, name').eq('type', 'festival').order('name')
  const branded = groups.find((g) => g.name === 'Spring Bloom Festival')
  const accentOf = async (id) => (await member.from('festival_branding').select('accent').eq('series_id', id).maybeSingle()).data?.accent ?? null

  const refused = await admin.from('festival_branding').upsert({ series_id: branded.id, accent: '#d6336c' }, { onConflict: 'series_id' })
  assert.equal(refused.error?.code, '42501')

  // Change, remove, then add again: the update path, and the insert path.
  assert.equal((await updateOrInsert(admin, 'festival_branding', { series_id: branded.id }, { accent: '#d6336c' })).error, null)
  assert.equal(await accentOf(branded.id), '#d6336c')
  assert.equal((await admin.from('festival_branding').delete().eq('series_id', branded.id)).error, null)
  assert.equal(await accentOf(branded.id), null)
  assert.equal((await updateOrInsert(admin, 'festival_branding', { series_id: branded.id }, { accent: '#2f9e6f' })).error, null)
  assert.equal(await accentOf(branded.id), '#2f9e6f')
  // A member who is not an administrator changes nothing.
  assert.equal((await updateOrInsert(member, 'festival_branding', { series_id: branded.id }, { accent: '#000000' })).error?.code, '42501')
  assert.equal(await accentOf(branded.id), '#2f9e6f')

  const revisionOf = async (key) => (await member.from('explore_progress').select('revision').eq('guide_key', key).eq('user_id', JORDAN).maybeSingle()).data?.revision ?? null
  await admin.rpc('apply_feature_changes', { p_revision: (await admin.rpc('admin_features')).data.revision, p_changes: [{ feature: 'explore', audience: 'everyone' }] })
  for (const revision of [1, 2]) {
    assert.equal((await updateOrInsert(member, 'explore_progress', { guide_key: 'your-account' }, { revision })).error, null)
    assert.equal(await revisionOf('your-account'), revision)
  }

  // MIG-192: the counts of feature use are those of the made-up members, for the Demo's administrator only.
  const { data: usage, error } = await admin.rpc('admin_feature_usage')
  assert.equal(error, null)
  assert.ok(usage.members > 1 && usage.figures.answers.all[0] > 1 && usage.figures.answers.all[1] > usage.figures.answers.all[0])
  assert.equal((await member.rpc('admin_feature_usage')).error?.code, '42501')
})

test('row level security still applies: a member cannot change someone else, and nothing is journalled', async () => {
  const before = await bioOf(instanceA, emptyJournal(), AVERY)
  const attempt = await rest(instanceA, {
    method: 'PATCH', path: `profiles?id=eq.${AVERY}`, body: { bio: 'hijacked' }, as: JORDAN, prefer: 'return=representation',
  })
  // A statement-level trigger still bumps private.badge_input_epoch (as it does in production); no profile row changes.
  assert.deepEqual(attempt.journal.e.filter((entry) => entry.t === 'public.profiles'), [])
  assert.deepEqual(await attempt.response.json(), [])
  assert.equal(await bioOf(instanceB, emptyJournal(), AVERY), before)

  // Deleting a venue is administrator-only in production RLS, and stays that way here.
  const venues = await (await rest(instanceA, { path: 'venues?select=id&limit=1', as: JORDAN })).response.json()
  const del = await rest(instanceA, { method: 'DELETE', path: `venues?id=eq.${venues[0].id}`, as: JORDAN })
  assert.deepEqual(del.journal.e.filter((entry) => entry.t === 'public.venues'), [])
  const still = await (await rest(instanceB, { path: `venues?select=id&id=eq.${venues[0].id}`, as: JORDAN })).response.json()
  assert.equal(still.length, 1)
})

// V2.1 Task 8: optional pronouns work in Demo Mode like any other profile field: the visitor's change lives in their own journal, the
// same filters the profile route sends (compare with what was read) are understood, and the database's own rules still refuse bad values.
test('pronouns in Demo Mode: a visitor adds, edits and clears their own in their journal; the rules and row level security still apply', async () => {
  const pronounsOf = async (engine, journal, user = JORDAN) => {
    const { response } = await rest(engine, { path: `profiles?select=pronouns&id=eq.${user}`, as: user, journal })
    assert.equal(response.status, 200)
    return (await response.json())[0].pronouns
  }
  // The fictional members include a few with pronouns; both visitor accounts start with none, so a visitor can try adding.
  assert.equal(await pronounsOf(instanceA, emptyJournal()), null)
  assert.equal(await pronounsOf(instanceA, emptyJournal(), AVERY), null)
  const seeded = await (await rest(instanceA, { path: 'profiles?select=username,pronouns&pronouns=not.is.null&order=username', as: JORDAN })).response.json()
  assert.deepEqual(seeded.map((row) => `${row.username}:${row.pronouns}`), ['lena:they/them', 'maya:she/they', 'priya:she/her', 'theo:he/him'])

  const patch = (journal, filter, pronouns, as = JORDAN, id = JORDAN) => rest(instanceA, {
    method: 'PATCH', path: `profiles?id=eq.${id}${filter}`, body: { pronouns }, as, journal, prefer: 'return=representation',
  })
  const added = await patch(emptyJournal(), '&pronouns=is.null', 'They/Them ✦')
  assert.equal(added.response.status, 200)
  assert.equal(added.changed, true)
  assert.equal(await pronounsOf(instanceB, added.journal), 'They/Them ✦', 'the other instance replays the journal')
  assert.equal(await pronounsOf(instanceB, emptyJournal()), null, 'the baseline, and every other visitor, is untouched')

  const stale = await patch(added.journal, '&pronouns=is.null', 'she/her')
  assert.deepEqual(await stale.response.json(), [], 'a change compared with what was read does not apply to a value that has since changed')
  const edited = await patch(added.journal, '&pronouns=eq.They/Them ✦', 'they/them/theirs')
  assert.equal(await pronounsOf(instanceB, edited.journal), 'they/them/theirs')
  const cleared = await patch(edited.journal, '&pronouns=eq.they/them/theirs', null)
  assert.equal(await pronounsOf(instanceB, cleared.journal), null)

  for (const bad of ['x'.repeat(51), 'he\nhim', ' he/him', '']) {
    const refused = await patch(emptyJournal(), '', bad)
    assert.ok(refused.response.status >= 400, JSON.stringify(bad))
    assert.equal(refused.changed, false)
  }
  const other = await patch(emptyJournal(), '', 'hijacked', JORDAN, AVERY)
  assert.deepEqual(await other.response.json(), [])
  assert.deepEqual(other.journal.e.filter((entry) => entry.t === 'public.profiles'), [])
})

test('signed-out requests get nothing private and cannot write', async () => {
  const profiles = await rest(instanceA, { path: 'profiles?select=id' })
  if (profiles.response.status === 200) assert.deepEqual(await profiles.response.json(), [])
  else assert.ok([401, 403].includes(profiles.response.status))
  const write = await rest(instanceA, { method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { bio: 'anon' } })
  assert.equal(write.changed, false)
  assert.equal(await bioOf(instanceA, emptyJournal()) === 'anon', false)
})

test('an RSVP flows through the real constraints and is independent per visitor', async () => {
  const upcoming = await (await rest(instanceA, {
    path: `shows?select=id&date_time=gt.${new Date().toISOString()}&order=date_time.asc&limit=1`, as: JORDAN,
  })).response.json()
  assert.equal(upcoming.length, 1)
  const showId = upcoming[0].id
  const mine = await (await rest(instanceA, { path: `rsvps?select=id,status&show_id=eq.${showId}&user_id=eq.${JORDAN}`, as: JORDAN })).response.json()

  const next = mine[0]?.status === 'going' ? 'maybe' : 'going'
  const write = await rest(instanceA, { method: 'POST', path: 'rpc/set_my_rsvp', body: { p_show_id: showId, p_status: next }, as: JORDAN })
  assert.ok(write.response.status < 300, `RSVP write returned ${write.response.status}`)
  assert.equal(write.changed, true)

  const read = async (engine, journal) => (await (await rest(engine, { path: `rsvps?select=status&show_id=eq.${showId}&user_id=eq.${JORDAN}`, as: JORDAN, journal })).response.json())
  const after = await read(instanceB, write.journal)
  assert.equal(after.length, 1)
  assert.notDeepEqual(after, mine.map(({ status }) => ({ status })))
  assert.deepEqual(await read(instanceB, emptyJournal()), mine.map(({ status }) => ({ status })))

  // An invalid status is refused by the real function, and the journal does not change.
  const bad = await rest(instanceA, { method: 'POST', path: 'rpc/set_my_rsvp', body: { p_show_id: showId, p_status: 'definitely' }, as: JORDAN, journal: write.journal })
  assert.equal(bad.response.status, 400)
  assert.equal(bad.journal, write.journal)
})

test('Not going persists: a deleted row with a composite key replays, and the rest of the journal survives', async () => {
  // set_my_rsvp('not_going') also deletes the visitor's own show_ticket_status row (primary key show_id, user_id). Replaying
  // that delete once failed, and the replay fallback then threw away the visitor's whole journal (RSVP and earlier changes).
  const ticketed = await (await rest(instanceA, {
    path: `show_ticket_status?select=show_id,status&user_id=eq.${JORDAN}&status=eq.secured`, as: JORDAN,
  })).response.json()
  const shows = await (await rest(instanceA, {
    path: `shows?select=id&date_time=gt.${new Date().toISOString()}&id=in.(${ticketed.map((t) => t.show_id).join(',')})&order=date_time.asc&limit=1`, as: JORDAN,
  })).response.json()
  assert.equal(shows.length, 1, 'the seed gives Jordan a secured ticket for an upcoming show')
  const showId = shows[0].id

  const bio = await rest(instanceA, { method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { bio: 'kept across Not going' }, as: JORDAN })
  const notGoing = await rest(instanceA, { method: 'POST', path: 'rpc/set_my_rsvp', body: { p_show_id: showId, p_status: 'not_going' }, as: JORDAN, journal: bio.journal })
  assert.equal(notGoing.response.status, 200, await notGoing.response.clone().text())
  const deleted = notGoing.journal.e.filter((entry) => entry.t === 'public.show_ticket_status' && entry.r === null)
  assert.deepEqual(deleted.map((entry) => Object.keys(entry.k).sort()), [['show_id', 'user_id']])

  // The next request, on another instance, replays the journal: nothing is lost and the ticket status stays cleared.
  const status = await rest(instanceB, { path: `rsvps?select=status&show_id=eq.${showId}&user_id=eq.${JORDAN}`, as: JORDAN, journal: notGoing.journal })
  assert.deepEqual(status.journal, notGoing.journal, 'the journal replays in full')
  assert.equal(status.changed, false)
  assert.deepEqual(await status.response.json(), [{ status: 'not_going' }])
  const ticket = await (await rest(instanceB, { path: `show_ticket_status?select=status&show_id=eq.${showId}&user_id=eq.${JORDAN}`, as: JORDAN, journal: notGoing.journal })).response.json()
  assert.deepEqual(ticket, [])
  assert.equal(await bioOf(instanceB, notGoing.journal), 'kept across Not going')
  // Other members' ticket statuses for the show are untouched, and the baseline still holds Jordan's.
  const baseline = await (await rest(instanceB, { path: `show_ticket_status?select=status&show_id=eq.${showId}&user_id=eq.${JORDAN}`, as: JORDAN })).response.json()
  assert.deepEqual(baseline, [{ status: 'secured' }])

  // Going again afterwards keeps working on top of the replayed delete.
  const going = await rest(instanceB, { method: 'POST', path: 'rpc/set_my_rsvp', body: { p_show_id: showId, p_status: 'going' }, as: JORDAN, journal: notGoing.journal })
  assert.equal(going.response.status, 200)
  const again = await (await rest(instanceA, { path: `rsvps?select=status&show_id=eq.${showId}&user_id=eq.${JORDAN}`, as: JORDAN, journal: going.journal })).response.json()
  assert.deepEqual(again, [{ status: 'going' }])
})

test('a deleted row of a table without a primary key replays by its whole row (user_badges)', async () => {
  const before = await (await rest(instanceA, { path: `user_badges?select=badge_key,scope_year&user_id=eq.${JORDAN}&order=badge_key.asc,scope_year.asc`, as: JORDAN })).response.json()
  assert.ok(before.length >= 2, 'the seed pre-awards Jordan several badges')
  const { journal } = await rest(instanceA, { method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { bio: 'badge replay' }, as: JORDAN })
  // A delete the way the journal records one for user_badges: every column is the key (journalKeys()).
  const target = (await (await rest(instanceA, { path: `user_badges?select=*&user_id=eq.${JORDAN}&badge_key=eq.${before[0].badge_key}&scope_year=${before[0].scope_year === null ? "is.null" : "eq." + before[0].scope_year}`, as: JORDAN })).response.json())[0]
  journal.e.push({ t: 'public.user_badges', k: target, r: null, f: false, b: false, s: ++journal.n })
  const read = await rest(instanceB, { path: `user_badges?select=badge_key,scope_year&user_id=eq.${JORDAN}&order=badge_key.asc,scope_year.asc`, as: JORDAN, journal })
  assert.deepEqual(read.journal, journal, 'the journal replays in full')
  assert.deepEqual(await read.response.json(), before.slice(1))
  assert.equal(await bioOf(instanceA, journal), 'badge replay')
})

test('saving a show runs the real RPC for a member and is refused when signed out', async () => {
  const venue = (await (await rest(instanceA, { path: 'venues?select=id,name,city&limit=1', as: AVERY })).response.json())[0]
  const date = new Date(Date.now() + 40 * 86400000).toISOString()
  const payload = {
    p_show_id: null,
    p_show: { title: 'Engine Test Night', date_time: date, time_local: '20:00', venue: venue.name, city: venue.city, venue_id: venue.id },
    p_lineup: [{ name: 'Engine Test Band', position: 'Headliner' }],
  }
  const saved = await rest(instanceA, { method: 'POST', path: 'rpc/save_show', body: payload, as: AVERY })
  assert.equal(saved.response.status, 200, await saved.response.clone().text())
  assert.equal(saved.changed, true)
  const find = async (engine, journal) => (await (await rest(engine, { path: 'shows?select=id&title=eq.Engine%20Test%20Night', as: AVERY, journal })).response.json()).length
  assert.equal(await find(instanceB, saved.journal), 1)
  assert.equal(await find(instanceB, emptyJournal()), 0)

  // Production lets any member add a show (private.is_member()); signed-out callers are refused.
  const denied = await rest(instanceA, { method: 'POST', path: 'rpc/save_show', body: payload })
  assert.ok(denied.response.status >= 400)
  assert.deepEqual(denied.journal.e.filter((entry) => entry.t === 'public.shows'), [])
})

// The database completes an audit entry about a lineup or a timetable when the transaction commits; the Demo's never does (DR-538).
test('the Audit Log tells what a visitor did to a lineup and to set times, in their journal only', async () => {
  const { auditHeadline } = await import('../../lib/audit.ts')
  const log = async (engine, journal) => {
    const { response } = await rest(engine, { method: 'POST', path: 'rpc/admin_audit_log', body: { p_filter: { record: 'show' } }, as: AVERY, journal })
    assert.equal(response.status, 200, await response.clone().text())
    return (await response.json()).events
  }
  const before = await log(instanceA, emptyJournal())
  const shows = await (await rest(instanceA, { path: 'shows?select=id,title,lineup_revision,date_time,show_artists&order=date_time.desc', as: AVERY })).response.json()
  const show = shows.find((one) => one.show_artists?.length > 1)
  const names = show.show_artists.map((entry) => entry.artist)
  const save = (journal, lineup, revision) => rest(instanceA, { method: 'POST', path: 'rpc/set_show_lineup', body: { p_show_id: show.id, p_lineup: lineup, p_expected_revision: revision }, as: AVERY, journal })
  const entries = show.show_artists.map((entry) => ({ entry_id: entry.entry_id, name: entry.artist, position: entry.position }))
  const latest = async (engine, journal) => {
    const events = await log(engine, journal)
    return [events.findIndex((entry) => entry.id === before[0].id), events[0], events[0].changes.find((change) => change.entity_type === 'lineup')]
  }

  const added = await save(emptyJournal(), [...entries, { name: 'Late Addition', position: 'Local' }], show.lineup_revision)
  assert.ok(added.response.status < 300, await added.response.clone().text())
  // The other instance has only the journal, and shows the finished entry.
  let [more, event, lineup] = await latest(instanceB, added.journal)
  assert.equal(more, 1)
  assert.deepEqual([lineup.changes.from.map((entry) => entry.name), lineup.changes.to.map((entry) => entry.name)], [names, [...names, 'Late Addition']])
  assert.equal(lineup.entity_label, show.title)
  assert.match(lineup.entity_detail, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(auditHeadline(event).title, `Updated lineup of “${show.title}”`)

  // Another change in a later request is an entry of its own, and the first stays as it was.
  const revisionNow = async (journal) => (await (await rest(instanceB, { path: `shows?select=lineup_revision&id=eq.${show.id}`, as: AVERY, journal })).response.json())[0].lineup_revision
  const removed = await save(added.journal, entries.slice(1), await revisionNow(added.journal))
  ;[more, event, lineup] = await latest(instanceB, removed.journal)
  assert.equal(more, 2)
  assert.deepEqual(lineup.changes.to.map((entry) => entry.name), names.slice(1))

  const starts = new Date(Date.parse(show.date_time) + 3_600_000).toISOString()
  const timed = await rest(instanceA, { method: 'POST', path: 'rpc/save_show_schedule', as: AVERY,
    body: { p_show_id: show.id, p_items: [{ kind: 'other', label: 'Secret set', starts_at: starts, ends_at: null, stage: null }], p_known_ids: [] } })
  assert.ok(timed.response.status < 300, await timed.response.clone().text())
  const times = (await log(instanceB, timed.journal))[0].changes.find((change) => change.entity_type === 'timetable')
  assert.deepEqual([times.entity_label, times.changes.counts.added, times.changes.added[0].label], [show.title, 1, 'Secret set'])

  // Nobody else sees any of it, and neither instance kept it.
  for (const engine of [instanceA, instanceB]) assert.deepEqual(await log(engine, emptyJournal()), before)
})

test('a journal changes only what the visitor who carries it sees', async () => {
  // A journal is signed in its cookie (lib/demo/session.ts), so a visitor can only ever replay their own. Even a valid
  // journal never reaches another visitor: their requests start from the baseline.
  const write = await rest(instanceA, { method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { bio: 'mine only' }, as: JORDAN })
  assert.equal(await bioOf(instanceA, write.journal), 'mine only')
  assert.notEqual(await bioOf(instanceA, emptyJournal()), 'mine only')
})

test('a journal that no longer fits the release falls back to the baseline instead of failing every request', async () => {
  const write = await rest(instanceA, { method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { bio: 'before the upgrade' }, as: JORDAN })
  // As if an upgrade changed a column type: the recorded value cannot be replayed any more.
  const stale = structuredClone(write.journal)
  for (const entry of stale.e) if (entry.t === 'public.profiles') entry.r = { ...entry.r, updated_at: 'not a timestamp' }
  const read = await rest(instanceB, { path: `profiles?select=bio&id=eq.${JORDAN}`, as: JORDAN, journal: stale })
  assert.equal(read.response.status, 200)
  assert.notEqual((await read.response.json())[0].bio, 'before the upgrade')
  assert.equal(read.changed, true)
  assert.deepEqual(read.journal, emptyJournal())
  // The visitor carries on normally from there.
  const next = await rest(instanceB, { method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { bio: 'after the upgrade' }, as: JORDAN, journal: read.journal })
  assert.equal(await bioOf(instanceA, next.journal), 'after the upgrade')
})

test('both demo accounts start without a chosen look, and a switch can hand one over (owner correction D-02)', async () => {
  for (const user of [JORDAN, AVERY]) {
    const rows = await (await rest(instanceA, { path: `profiles?select=theme_id,appearance_mode&id=eq.${user}`, as: user })).response.json()
    assert.deepEqual(rows, [{ theme_id: null, appearance_mode: 'system' }])
    const record = await instanceA.readAuthUser(emptyJournal(), user)
    assert.equal(record.raw_user_meta_data.profile_setup_complete, true)
    const claim = await rest(instanceA, { method: 'POST', path: 'rpc/claim_introduction', body: {}, as: user })
    assert.equal(await claim.response.json(), true, 'the introduction is still to be offered')
  }
  // What lib/demo/routes.server.ts does when the visitor switches: the new account reads the previous account's look
  // (members may read profiles) and saves it on its own row, then claims its introduction.
  const chosen = await rest(instanceA, { method: 'PATCH', path: `profiles?id=eq.${JORDAN}`, body: { theme_id: 'lemonade', appearance_mode: 'light' }, as: JORDAN })
  const prior = await (await rest(instanceB, { path: `profiles?select=theme_id,appearance_mode&id=eq.${JORDAN}`, as: AVERY, journal: chosen.journal })).response.json()
  assert.deepEqual(prior, [{ theme_id: 'lemonade', appearance_mode: 'light' }])
  const handed = await rest(instanceB, { method: 'PATCH', path: `profiles?id=eq.${AVERY}`, body: prior[0], as: AVERY, journal: chosen.journal })
  const claimed = await rest(instanceA, { method: 'POST', path: 'rpc/claim_introduction', body: {}, as: AVERY, journal: handed.journal })
  assert.equal(await claimed.response.json(), true)
  const again = await rest(instanceB, { method: 'POST', path: 'rpc/claim_introduction', body: {}, as: AVERY, journal: claimed.journal })
  assert.equal(await again.response.json(), false, 'claimed once per visitor')
  const avery = await (await rest(instanceA, { path: `profiles?select=theme_id&id=eq.${AVERY}`, as: AVERY, journal: claimed.journal })).response.json()
  assert.equal(avery[0].theme_id, 'lemonade')
  // A fresh visitor (or one after Reset demo) is back to the first-visit experience.
  const fresh = await (await rest(instanceA, { path: `profiles?select=theme_id&id=eq.${AVERY}`, as: AVERY })).response.json()
  assert.equal(fresh[0].theme_id, null)
})

test('artist, release, poster and merchandise images point at the demo\'s own artwork', async () => {
  const artists = await (await rest(instanceA, { path: 'artists?select=image_url', as: JORDAN })).response.json()
  assert.ok(artists.length >= 16 && artists.every((a) => /^\/demo-art\/artists\/[a-z]+\.webp$/.test(a.image_url)))
  const releases = await (await rest(instanceA, { path: 'releases?select=image_url', as: JORDAN })).response.json()
  assert.ok(releases.length >= 21 && releases.every((r) => /^\/demo-art\/covers\/[a-z0-9-]+\.webp$/.test(r.image_url)))
  const shows = await (await rest(instanceA, { path: 'shows?select=poster_url', as: JORDAN })).response.json()
  // The one in the Recycle Bin is not among them.
  assert.equal(shows.filter((s) => s.poster_url === null).length, SHOWS.filter((s) => !s[6]).length - 1)
  // The widened artwork rule accepts only the demo's own artist image paths, not other local paths.
  const bad = await rest(instanceA, { method: 'PATCH', path: `artists?artist_name=eq.Kestrel`, body: { image_url: '/api/profile' }, as: AVERY })
  assert.notEqual(bad.response.status, 200)
})

test('the sample journal cards say what the application would say about their shows, on this week\'s dates, with the demo\'s own artwork', async () => {
  const { readCardShow } = await import('../../lib/journal/server/facts.server.ts')
  const { cardLayoutSchema, photoIdsOf } = await import('../../lib/journal/layout.ts')
  const { followFacts } = await import('../../lib/journal/draw/designs.ts')
  const { demoJournalPhoto } = await import('../../lib/demo/journal-photos.ts')
  let cards = 0
  for (const [member, other] of [[JORDAN, AVERY], [AVERY, JORDAN]]) {
    const db = createClient('https://demo.show-tracker.invalid', 'synthetic', { auth: { persistSession: false }, global: { fetch: async (input, init = {}) => (
      (await instanceA.executeRest({ method: init.method ?? 'GET', url: new URL(input), headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body) : null, role: 'authenticated', claims: claimsFor(member), journal: emptyJournal() })).response
    ) } })
    const { data, error } = await db.from('journal_cards').select('id, user_id, show_id, facts, layout, photos:journal_photos(id, file, kind)')
    assert.equal(error, null)
    assert.ok(data.length >= 3 && data.every((card) => card.user_id === member), `only the member's own, never those of ${other}`)
    for (const { show_id, facts, layout, photos } of data) {
      assert.deepEqual(facts, (await readCardShow(db, member, show_id)).facts, facts.showName)
      const read = followFacts(layout, facts)
      assert.equal(cardLayoutSchema.safeParse(read).success, true, facts.showName)
      assert.deepEqual(photoIdsOf(read).sort(), photos.map(({ id }) => id).sort(), facts.showName)
      for (const { file } of photos) assert.ok(existsSync(join(previousDir, 'demo/art', demoJournalPhoto(file).replace('/demo-art/', ''))), file)
      cards += 1
    }
  }
  assert.equal(cards, 10)
})

test('the sample stubs say what the application would print about their shows, on this week\'s dates, and the festivals are ones it accepts', async () => {
  const { readStudio } = await import('../../lib/studio/server/creations.server.ts')
  const made = []
  for (const member of [JORDAN, AVERY]) {
    const db = createClient('https://demo.show-tracker.invalid', 'synthetic', { auth: { persistSession: false }, global: { fetch: async (input, init = {}) => (
      (await instanceA.executeRest({ method: init.method ?? 'GET', url: new URL(input), headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body) : null, role: 'authenticated', claims: claimsFor(member), journal: emptyJournal() })).response
    ) } })
    assert.equal((await db.rpc('my_features')).data.studio, 'on')
    const { shows, stubs, festivals } = await readStudio(db, member, new Date())
    for (const { showId, facts } of stubs) assert.deepEqual(facts, shows.find((show) => show.showId === showId).facts, facts.showName)
    made.push([stubs.length, festivals.length])
  }
  assert.deepEqual(made, [[6, 1], [2, 1]])
})
