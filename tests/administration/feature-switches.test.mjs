// V2.3.6 (FT-0407, DEC-1080): a switch in Access Management reaches every address of its feature. Every API route is listed here: a new one fails this file until
// it is said what it belongs to. Then the gate itself, the route that saves the changes, and what the administrator is told before. The database's own rules:
// tests/db/features/feature-switches-database.mjs. Synthetic data only.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const state = globalThis.switchesTest = { member: null, admin: true, answers: {}, calls: [] }
const stubs = {
  'server-only': '',
  'next/headers': `export const headers = async () => new Headers({ 'x-show-tracker-member': globalThis.switchesTest.page ?? 'admin' })`,
  '@/lib/supabase/server': `export const claimedMemberOrUnchecked = async () => { const { member, unchecked } = globalThis.switchesTest; if (member instanceof Error) throw member; return unchecked === true ? 'unchecked' : member }
    export const getAuthenticatedUser = async () => ({ user: null })`,
  '@/lib/supabase/member-get': `export const memberGet = (handler) => (request) => handler({ supabase: globalThis.switchesTest.db }, request)`,
  '@/lib/admin-session.server': `export const adminReply = (body, status = 200) => Response.json(body, { status })
    export const adminSession = async () => (globalThis.switchesTest.admin ? { ok: true, supabase: globalThis.switchesTest.db, userId: 'admin' } : { ok: false, response: adminReply({ error: 'Administrator access required' }, 403) })`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { AVAILABLE_FEATURES, EVERYDAY_FEATURES, featureStatesOf, turnedOff, UNKNOWN_STATES } = await import('../../lib/feature-access.ts')
const { featureRefusal, whileOn } = await import(new URL('lib/feature-gate.server.ts', root).href)
const { badgesAreLookedFor } = await import('../../lib/feature-access.server.ts')
const admin = await import('../../lib/feature-admin.ts')
const access = await import('../../app/api/admin/access/route.ts')

const db = (answer) => ({ rpc: async (name, args) => { state.calls.push([name, args]); return typeof answer === 'function' ? answer(name, args) : answer } })
const on = (...features) => ({ data: Object.fromEntries(features.map((feature) => [feature, 'on'])), error: null })
const hush = async (run) => { const { error } = console; console.error = () => {}; try { return await run() } finally { console.error = error } }

// ---- Every address ----------------------------------------------------------------------------------------------

/** The handlers behind a switch, by route. null: goes on while it is off, for the reason beside it. */
const GATED = {
  'badges': { GET: 'badges' }, 'badges/evaluate': { POST: 'badges' }, 'badges/reveals': { POST: 'badges' }, 'members/[id]/badges': { GET: 'badges' },
  'bucket-list': { GET: 'bucket_list', POST: 'bucket_list' }, 'bucket-list/[artistId]': { PATCH: 'bucket_list', DELETE: 'bucket_list' }, 'bucket-list/history/[id]': { DELETE: 'bucket_list' },
  // Read: says that it is off. Delete: a member can always end their subscription.
  'calendar/subscription': { GET: null, POST: 'calendar_feed', DELETE: null },
  'companion': { GET: 'concert_day' }, 'companion/checklist': { POST: 'concert_day', PATCH: 'concert_day', DELETE: 'concert_day' }, 'companion/picks': { PUT: 'festival_mode' },
  // Put: the day-of information whoever manages shows writes.
  'shows/[id]/companion': { GET: 'concert_day', PUT: null }, 'shows/[id]/arrival': { PUT: 'concert_day' }, 'series/[id]/festival': { GET: 'festival_mode' },
  // Read: the answers to what a member sent before.
  'corrections': { GET: null, POST: 'corrections' },
  'costs/[costId]': { PATCH: 'spending', DELETE: 'spending' }, 'costs/shows': { GET: 'spending' }, 'costs/summary': { GET: 'spending' },
  'shows/[id]/costs': { GET: 'spending', PUT: 'spending' }, 'series/[id]/costs': { GET: 'spending', PUT: 'spending' }, 'shows/[id]/ticket/price': { GET: 'spending' },
  'goals': { GET: 'goals', POST: 'goals' }, 'goals/[id]': { PATCH: 'goals', DELETE: 'goals' }, 'goals/[id]/celebrate': { POST: 'goals' }, 'goals/start': { GET: 'goals' },
  'merch': { GET: 'merch', POST: 'merch' }, 'merch/[id]': { PUT: 'merch', DELETE: 'merch' }, 'merch/stats': { GET: 'merch' }, 'upload-merch-image': { POST: 'merch' },
  'profile/card': { GET: 'profile_card' }, 'profile/hall-of-fame': { GET: 'top_picks', PUT: 'top_picks' }, 'profile/hall-of-fame/music': { GET: 'top_picks', POST: 'top_picks' },
  'profile/showdown': { GET: 'help_me_choose', PUT: 'help_me_choose' }, 'profile/passport-stamps': { GET: 'passport', POST: 'passport' },
  'profile/recap-posters': { GET: 'recap', PUT: 'recap' }, 'recap': { GET: 'recap' },
  'shows/[id]/set-of-the-night': { GET: 'set_of_the_night', PUT: 'set_of_the_night', DELETE: 'set_of_the_night' }, 'shows/[id]/weather': { GET: 'weather' },
}
/** Ask for their feature in their own way, tested with them (tests/journal, tests/studio, tests/explore, tests/shows-and-attendance/calendar-feed*). */
const OWN_GATE = { 'journal': /journalRoute\(/, 'studio': /studioRoute\(/, 'explore': /readExploreEnabled\(|markGuide\(/, 'calendar/feed': /off\?: unknown \}\)\.off === true/ }
/** What everything else stands on: no switch. */
const CORE = [
  ['administration, with rights of its own', /^(admin|audit|badges\/(admin|backfill)|data-transfer|invitations|legacy-identities|show-import)(\/|$)/],
  ['shared records of shows, artists, venues, releases and groups', /^(artists|releases|venues)(\/|$)/],
  ['groups', /^series(\/(directory|\[id\](\/(candidates|shows|shows\/\[showId\]|festival\/(branding|info|info\/\[itemId\])))?))?$/],
  ['shows', /^shows(\/(directory|month|past|recycling|similar|upcoming|\[id\](\/(attendance(\/(preview|review))?|announcement|attendee-names|duplicate|guests|lifecycle|presales(\/\[presaleId\])?|schedule|ticket))?))?$/],
  ['answers and what a member sees of their shows', /^(rsvp(\/(batch|remove))?|rsvps\/\[show_id\]|my-shows|members\/\[id\]\/shows)$/],
  ['jobs: each asks for every member it works for (private.member_has_feature)', /^cron\/(apple-music-releases|artist-pictures|notifications)$/],
  ['the account, its choices and its export', /^profile(\/(account-checklist|activity|attendance-name-sharing|avatar|bio|export|features|introduction|kept|links|preferences|username))?$/],
  ['whether amounts are shown at once: Spending, Merch and Recap share it', /^profile\/expense-visibility$/],
  ['several features in one answer, each left out while it is off', /^(offline\/snapshot|page-answers|profile\/overview)$/],
  ['a correction already sent can be taken back', /^corrections\/\[id\]$/],
  ['health addresses: open, and off until turned on', /^health(\/database)?$/],
  ['the rest of the frame', /^(calendar\/export\/\[id\]|image-proxy|notifications(\/(preferences|push(\/test)?))?|search|upload-poster)$/],
]
const routes = (dir = 'app/api/') => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? routes(`${dir}${entry.name}/`) : entry.name === 'route.ts' ? [dir.slice('app/api/'.length, -1)] : [])
const sourceOf = (route) => readFileSync(new URL(`app/api/${route}/route.ts`, root), 'utf8').replaceAll('\r\n', '\n')

test('every address belongs to one switch, or is said to belong to none, and each handler asks for the feature written here', () => {
  const all = routes()
  assert.ok(all.length > 150)
  for (const route of all) {
    const own = Object.keys(OWN_GATE).find((name) => route === name || (name !== 'calendar/feed' && route.startsWith(`${name}/`))), core = CORE.filter(([, those]) => those.test(route))
    assert.equal(Number(Object.hasOwn(GATED, route)) + Number(own !== undefined) + core.length, 1, `${route}: say here what it belongs to`)
    const source = sourceOf(route)
    if (own) assert.match(source, OWN_GATE[own], route)
    if (core.length) assert.doesNotMatch(source, /whileOn\(/, `${route} asks for a feature and is listed as belonging to none`)
    if (!GATED[route]) continue
    const found = Object.fromEntries([...source.matchAll(/^export (?:const (\w+) = (?:whileOn\('(\w+)')?|(?:async )?function (\w+))/gm)].filter((m) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(m[1] ?? m[3])).map((m) => [m[1] ?? m[3], m[2] ?? null]))
    assert.deepEqual(found, GATED[route], route)
  }
  assert.deepEqual(Object.keys(GATED).filter((route) => !all.includes(route)), [])
  const asked = new Set(Object.values(GATED).flatMap((handlers) => Object.values(handlers)).filter(Boolean))
  assert.deepEqual(EVERYDAY_FEATURES.filter((feature) => !asked.has(feature)), [], 'no switch without an address behind it')
})

test('what starts badges looks first whether they are on', () => {
  for (const file of ['app/api/recap/route.ts', 'app/api/rsvp/route.ts', 'app/api/rsvp/batch/route.ts', 'lib/attendance-selection.ts']) {
    const source = readFileSync(new URL(file, root), 'utf8')
    assert.equal(source.match(/\bevaluateAndUnlockBadges\(/g).length, source.match(/await badgesAreLookedFor\(supabase\)\)? (?:await )?evaluateAndUnlockBadges\(|await badgesAreLookedFor\(supabase\)\) \{?\s*await evaluateAndUnlockBadges\(/g)?.length, file)
  }
  assert.match(readFileSync(new URL('lib/auth/claims.ts', root), 'utf8'), /await badgesAreLookedFor\(supabase\)\) scheduleReconciliation\(/)
})

// ---- The gate ---------------------------------------------------------------------------------------------------

test('the gate: off is refused before the handler begins, without an answer nothing runs, and signed out is the handler’s own answer', async () => {
  let ran = 0
  const handler = whileOn('recap', async (request, context) => { ran += 1; return Response.json({ request, context }) })
  const ask = async (member) => { state.member = member; const response = await handler('request', 'context'); return [response.status, response.headers.get('cache-control'), await response.json()] }
  assert.deepEqual(await ask({ supabase: db(on('recap')) }), [200, null, { request: 'request', context: 'context' }])
  assert.deepEqual(await ask({ supabase: db({ data: { recap: 'preview' }, error: null }) }), [200, null, { request: 'request', context: 'context' }], 'an administrator who tries it out')
  assert.equal(ran, 2)
  assert.deepEqual(await ask({ supabase: db(on('goals')) }), [403, 'private, no-store', { error: 'This feature is currently unavailable.', code: 'feature_off' }])
  await hush(async () => {
    for (const broken of [{ data: null, error: { code: '57014' } }, { data: [], error: null }, () => { throw new Error('down') }]) assert.equal((await ask({ supabase: db(broken) }))[0], 503)
    assert.equal((await ask(new Error('no check')))[0], 503)
  })
  assert.equal(ran, 2, 'refused or unknown: the handler never began')
  assert.equal((await ask(null))[0], 200, 'nobody is signed in: the handler refuses in its own words')
  state.unchecked = true
  try { assert.equal((await ask(null))[0], 503, 'the session could not be checked: that is not the same as nobody') } finally { state.unchecked = false }
  assert.equal(ran, 3)
  const shared = { supabase: db(on('recap', 'goals')) }; state.calls = []; state.member = shared
  assert.deepEqual([await featureRefusal('recap'), await featureRefusal('goals'), state.calls.length], [null, null, 1], 'one question for one session')
})

test('badges are looked for unless they are known to be off; pages keep what members always had when nobody can say', async () => {
  await hush(async () => assert.deepEqual([await badgesAreLookedFor(db(on('badges'))), await badgesAreLookedFor(db(on('goals'))), await badgesAreLookedFor(db({ data: null, error: { code: 'x' } }))], [true, false, true]))
  assert.deepEqual(turnedOff(UNKNOWN_STATES), AVAILABLE_FEATURES.filter((feature) => !EVERYDAY_FEATURES.includes(feature)))
  assert.deepEqual([featureStatesOf(null), featureStatesOf([]), featureStatesOf('on')], [null, null, null])
  assert.equal(featureStatesOf({ recap: 'yes' }).recap, 'off', 'only a known word lets anybody in')
  assert.equal(featureStatesOf({ studio: 'on' }).studio, 'off', 'a Studio with nothing in it is no page')
})

// ---- Saving -----------------------------------------------------------------------------------------------------

const patch = async (body, answer = { data: { status: 'updated' }, error: null }) => {
  state.calls = []; state.db = db(answer)
  const response = await access.PATCH({ json: async () => body, nextUrl: new URL('http://x/') })
  return [response.status, await response.json()]
}
const features = (changes, revision = 'seen') => ({ change: 'features', revision, changes })

test('saving: one call with everything, the own preview included, and only for a full administrator', async () => {
  const changes = [{ feature: 'merch', audience: 'nobody', preview: true }, { feature: 'goals', audience: 'selected', add: ['10000000-0000-4000-8000-000000000001'] }, { feature: 'recap', preview: false }]
  assert.deepEqual(await patch(features(changes)), [200, { status: 'updated' }])
  assert.deepEqual(state.calls, [['apply_feature_changes', { p_revision: 'seen', p_changes: changes }]])
  const [status, body] = await patch(features(changes), { data: null, error: { code: 'PT409', hint: 'stale' } })
  assert.deepEqual([status, body.stale], [409, true])
  state.page = 'another administrator'
  assert.deepEqual([(await patch(features(changes)))[0], state.calls], [409, []], 'the page was made for somebody else')
  delete state.page
  state.admin = false
  assert.deepEqual([(await patch(features(changes)))[0], state.calls], [403, []])
  state.admin = true
  assert.equal((await patch(features(changes), { data: null, error: { code: '42501' } }))[0], 403, 'the database asks again')
})

test('saving: what is not understood is refused before anything is called', async () => {
  for (const wrong of [features([{ feature: 'accounts', audience: 'nobody' }]), features([{ feature: 'merch', audience: 'all' }]), features([{ feature: 'merch', add: ['x'] }]), features([{ feature: 'merch', extra: 1 }]),
    features([{ feature: 'merch', preview: 'yes' }]), features([]), { change: 'features', changes: [{ feature: 'merch', preview: true }] }, { ...features([{ feature: 'merch', preview: true }]), previews: {} },
    { change: 'audience', feature: 'merch', audience: 'nobody', expected: 'everyone' }, null]) {
    assert.deepEqual([(await patch(wrong))[0], state.calls], [400, []], JSON.stringify(wrong))
  }
})

test('an open page asks what is off: one question, never a guess', async () => {
  const { GET } = await import('../../app/api/profile/features/route.ts')
  const ask = async (answer) => { state.db = db(answer); const response = await GET(); return [response.status, response.headers.get('cache-control'), await response.json()] }
  assert.deepEqual(await ask({ data: { recap: 'on', goals: 'preview' }, error: null }), [200, 'private, no-store', { off: AVAILABLE_FEATURES.filter((id) => !['recap', 'goals'].includes(id)) }])
  assert.equal((await hush(() => ask({ data: null, error: { code: '57014' } })))[0], 503)
})

test('a preview is a matter of the account: no cookie and no browser storage holds one, and nothing about it is sent with the question', async () => {
  for (const file of ['lib/feature-access.server.ts', 'lib/feature-gate.server.ts', 'app/api/admin/access/route.ts', 'app/api/profile/features/route.ts', 'components/features/FeatureSync.tsx', 'components/admin/FeatureAccess.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(file, root), 'utf8'), /cookies\(|localStorage|sessionStorage|p_previews/, file)
  }
  const asking = db(on('recap'))
  state.calls = []; state.member = { supabase: asking }
  await featureRefusal('recap')
  assert.deepEqual(state.calls, [['my_features', undefined]])
})

// ---- What the administrator is told -----------------------------------------------------------------------------

const person = (n, more = {}) => ({ id: `m${n}`, name: `Member ${n}`, username: null, avatar_url: null, active: true, ...more })
const PARTS = { journal: 'studio', ticket_stubs: 'studio', dream_festivals: 'studio', help_me_choose: 'top_picks', festival_mode: 'concert_day' }
const feature = (id, more = {}) => ({ feature: id, label: id, audit_id: id, audience: 'everyone', selectable: id !== 'explore', part_of: PARTS[id] ?? null, changed_at: null, changed_by: null, selected: [], ...more })
const now = (more = {}, rest = {}) => ({ members: 10, previews: [], features: AVAILABLE_FEATURES.map((id) => feature(id, more[id])), ...rest })
const effectOf = (state, draft, id) => admin.effects(state, draft).find((one) => one.feature === id)

test('Access Management lists every feature once, under a heading or inside what it belongs to, and has words for each', () => {
  const listed = admin.FEATURE_GROUPS.flatMap((group) => group.features)
  assert.deepEqual([...listed, ...Object.keys(PARTS)].toSorted(), AVAILABLE_FEATURES.toSorted())
  for (const id of AVAILABLE_FEATURES) {
    const text = admin.FEATURE_TEXT[id]
    assert.ok(text.about && text.kept, id)
    assert.match(text.kept, /kept|nothing is lost|No member data is stored|stay/i, `${id}: what stays is said`)
  }
  // Whatever has a job, a notification or another service behind it says so.
  for (const id of ['bucket_list', 'badges', 'festival_mode', 'weather', 'top_picks', 'calendar_feed', 'journal', 'spending', 'merch', 'concert_day']) assert.ok(admin.FEATURE_TEXT[id].stops?.length, id)
})

test('staging: back to how it was is no change, a list knows who was on it, a preview of a part brings the whole along', () => {
  const state = now({ goals: { audience: 'selected', selected: [person(1), person(2)] }, top_picks: { audience: 'nobody' }, help_me_choose: { audience: 'nobody' } })
  let draft = admin.stage(state, {}, 'merch', { choice: 'off' })
  assert.deepEqual(admin.requestOf(state, draft, 'r'), { change: 'features', revision: 'r', changes: [{ feature: 'merch', audience: 'nobody' }] })
  assert.deepEqual(admin.stage(state, draft, 'merch', { choice: 'everyone' }), {})
  draft = admin.stageMembers(state, {}, 'goals', [person(2), person(3)])
  assert.deepEqual(admin.requestOf(state, draft, 'r').changes, [{ feature: 'goals', add: ['m3'], remove: ['m1'] }])
  assert.deepEqual(admin.stageMembers(state, draft, 'goals', [person(2), person(1)]), {}, 'the list as it was is no change')
  assert.equal(admin.problem(state, admin.stageMembers(state, {}, 'goals', [])), 'Select at least one member for goals, or turn it off.')
  assert.deepEqual(admin.requestOf(state, admin.stage(state, {}, 'help_me_choose', { choice: 'preview' }), 'r'), { change: 'features', revision: 'r', changes: [{ feature: 'top_picks', preview: true }, { feature: 'help_me_choose', preview: true }] })
  const previewed = { ...state, previews: ['top_picks'] }
  assert.deepEqual(admin.requestOf(previewed, admin.stage(previewed, {}, 'top_picks', { choice: 'everyone' }), 'r'), { change: 'features', revision: 'r', changes: [{ feature: 'top_picks', audience: 'everyone', preview: false }] }, 'on for everybody ends the preview')
  // On a newer state, what somebody else did as well is gone from the draft.
  assert.deepEqual(admin.carryOver(admin.stage(state, {}, 'merch', { choice: 'off' }), now({ merch: { audience: 'nobody' } })), {})
})

test('what a change means: who loses and gets it by name or number, the parts that follow, what runs behind it, and what is kept', () => {
  const state = now({ goals: { audience: 'selected', selected: [person(1), person(2)] }, merch: { audience: 'nobody', selected: [person(4, { active: false })] }, help_me_choose: { audience: 'selected', selected: [person(5)] } })
  const off = effectOf(state, admin.stage(state, {}, 'concert_day', { choice: 'off' }), 'concert_day')
  assert.deepEqual([off.from, off.to, off.who], ['Everyone', 'Off', 'All 10 members lose access.'])
  assert.equal(off.also[0], 'Also removes access to festival_mode. Its setting is kept.')
  assert.match(off.also[1], /^The Today tab is hidden.*Set reminders and stage-change alerts stop\.$/, 'what stops behind it and behind its part')
  const few = effectOf(state, admin.stageMembers(state, {}, 'spending', [person(1)]), 'spending')
  assert.deepEqual([few.to, few.who], ['Selected (1)', 'All members except Member 1 lose access.'])
  assert.match(few.also[0], /^For members who lose access: /)
  assert.equal(effectOf(state, admin.stageMembers(state, {}, 'goals', [person(1)]), 'goals').who, 'Member 2 loses access.')
  assert.equal(effectOf(state, admin.stage(state, {}, 'merch', { choice: 'selected' }), 'merch').who, 'No change for members.', 'a suspended member has nothing')
  assert.equal(effectOf(state, admin.stageMembers(state, {}, 'recap', [person(1), person(7, { active: false })]), 'recap').who, 'All members except Member 1 lose access.', 'somebody suspended gets nothing, and the database refuses to add them')
  const picks = admin.effects(state, admin.stage(state, admin.stage(state, {}, 'top_picks', { choice: 'off' }), 'help_me_choose', { choice: 'everyone' }))
  assert.deepEqual(picks.map(({ feature: id, who }) => [id, who]), [['top_picks', 'All 10 members lose access.'], ['help_me_choose', 'Member 5 loses access.']], 'a part is worked out together with what it belongs to')
  const again = effectOf(now({ bucket_list: { audience: 'nobody' } }), { bucket_list: { choice: 'everyone', add: [], remove: [] } }, 'bucket_list')
  assert.deepEqual([again.who, again.also], ['All 10 members get access.', ['Alerts resume with the next new show. Missed ones are not sent.']])
  assert.equal(effectOf(now({ studio: { audience: 'nobody' }, journal: { audience: 'nobody' } }), { journal: { choice: 'everyone', add: [], remove: [] } }, 'journal').who, 'No effect yet. Unavailable while studio is off.')
})

test('the setting and the access are two things: what limits a part, how many have it, and why one member has not', () => {
  const state = now({ studio: { audience: 'selected', selected: [person(1), person(2)] }, ticket_stubs: { audience: 'selected', selected: [person(3)] }, top_picks: { audience: 'nobody' }, help_me_choose: { audience: 'nobody' } }, { previews: ['top_picks', 'help_me_choose'] })
  const of = (id) => state.features.find((one) => one.feature === id)
  assert.deepEqual(['studio', 'journal', 'ticket_stubs', 'help_me_choose', 'festival_mode'].map((id) => [admin.stateText(state, {}, of(id)), admin.limitText(state, {}, of(id)), admin.reachText(state, {}, of(id))]), [
    ['Selected (2)', null, '2 of 10 members'], ['Everyone', 'Limited to members with studio', '2 of 10 members'], ['Selected (1)', 'No selected member has studio', 'No members'],
    ['Preview for me', null, 'Only you'], ['Everyone', null, 'All 10 members'],
  ])
  assert.deepEqual(['studio', 'journal', 'ticket_stubs', 'top_picks'].map((id) => admin.accessOf(state, of(id), 'm3')), ['Not selected', 'No access to studio', 'No access to studio', 'In preview'])
  assert.equal(admin.accessOf(state, of('journal'), 'm1'), null)
})

test('a change says for its parts who gets them and who loses them: the moment the Journal goes live is said', () => {
  const state = now({ studio: { audience: 'nobody' }, journal: { audience: 'everyone' }, ticket_stubs: { audience: 'nobody' }, dream_festivals: { audience: 'selected', selected: [person(1)] } })
  const on = effectOf(state, admin.stage(state, {}, 'studio', { choice: 'everyone' }), 'studio')
  assert.equal(on.who, 'All 10 members get access.')
  assert.ok(on.also.includes('Also gives access to journal.'), on.also.join(' | '))
  assert.ok(on.also.includes('Also gives access to dream_festivals (Member 1).'), on.also.join(' | '))
  assert.doesNotMatch(on.also.join(' '), /ticket_stubs/, 'what stays off is not named')
  const live = now({ studio: { audience: 'everyone' }, journal: { audience: 'everyone' }, dream_festivals: { audience: 'nobody' } })
  const less = effectOf(live, admin.stageMembers(live, {}, 'studio', [person(1)]), 'studio')
  assert.equal(less.who, 'All members except Member 1 lose access.')
  assert.ok(less.also.includes('Also removes access to journal and ticket_stubs. Their settings are kept.'), less.also.join(' | '))
})

test('the administrator is told about their own preview: where it shows, and when it ends', () => {
  const state = now({ studio: { audience: 'selected', selected: [person(1)] }, journal: { audience: 'nobody' } })
  assert.equal(effectOf(state, admin.stage(state, {}, 'journal', { choice: 'preview' }), 'journal').who, 'Only you can see it, and only while you are selected for studio.')
  const previewed = now({ studio: { audience: 'nobody' }, journal: { audience: 'nobody' } }, { previews: ['studio', 'journal'] })
  assert.equal(effectOf(previewed, admin.stageMembers(previewed, {}, 'studio', [person(1)]), 'studio').who, 'Member 1 gets access. Your preview ends. You can preview journal only while you are selected.')
  assert.equal(effectOf(previewed, admin.stage(previewed, {}, 'studio', { choice: 'off' }), 'studio').who, 'Your preview ends, also of journal.')
  const live = now({ studio: { audience: 'selected', selected: [person(1)] }, journal: { audience: 'everyone' } })
  assert.match(effectOf(live, admin.stage(live, {}, 'journal', { choice: 'preview' }), 'journal').who, /You keep it as a preview, but only while you are selected for studio\.$/)
  const hidden = now({ studio: { audience: 'nobody' }, journal: { audience: 'everyone' } })
  assert.match(effectOf(hidden, { journal: { choice: 'preview', add: [], remove: [] } }, 'journal').who, /^No effect yet\. /, 'Studio stays off')
})
