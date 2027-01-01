// Administrative audit log (MAINT-11): the read route's boundary and the wording the admin page shows. Capture,
// privacy, attribution and database permissions are in the canonical database suite (tests/db/features/audit-log.mjs) and
// the local real-Auth suite.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'
import { throughBoundary } from '../helpers/app/app-boundary.mjs'

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const STORE_URL = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'
const PERSON = '0b000000-0000-4000-8000-000000000001'
const SHOW = '0b000000-0000-4000-8000-000000000002'

const calls = []
let admin = true
let answers
globalThis.auditSession = {
  user: { id: PERSON },
  supabase: { rpc: async (name, args) => { calls.push([name, args]); return answers[name] }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: PERSON }, error: null }) }) }) }) },
}
globalThis.auditAdmin = {
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: admin ? { user_id: PERSON } : null }) }) }) }),
}
const stubs = {
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.auditSession; export const readAsMember = async (read) => { const { supabase, user } = globalThis.auditSession; return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.auditAdmin',
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const route = await import('../../app/api/audit/admin/route.ts')
const audit = await import('../../lib/audit.ts')

const request = (query = '') => new NextRequest(`http://localhost/api/audit/admin${query}`)
const page = { events: [], more: false }
const reset = () => {
  calls.length = 0
  admin = true
  answers = { admin_audit_log: { data: page, error: null }, admin_audit_actors: { data: [{ id: PERSON, name: 'Alex' }], error: null } }
}

test('audit route: only a signed-in administrator reaches the database, and every answer is private', async () => {
  reset()
  assert.equal((await throughBoundary(route, request())).status, 401)

  const saved = globalThis.auditSession
  globalThis.auditSession = { ...saved, user: null }
  const anonymous = await route.GET(request())
  globalThis.auditSession = saved
  assert.equal(anonymous.status, 401)

  admin = false
  const member = await route.GET(request())
  assert.equal(member.status, 403)
  assert.equal(calls.length, 0)

  reset()
  const allowed = await route.GET(request())
  assert.equal(allowed.status, 200)
  assert.deepEqual(await allowed.json(), { ...page, actors: [{ id: PERSON, name: 'Alex' }] })
  for (const response of [anonymous, member, allowed]) assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(Object.keys(route).filter((name) => /^(POST|PUT|PATCH|DELETE)$/.test(name)), [], 'there is no write route')
})

test('audit route: filters are validated, and dates become whole Eastern days including the end day', async () => {
  reset()
  for (const query of ['?record=lineup', '?action=purge', '?actor=nobody', '?from=2027-02-30', '?before_at=2027-01-01T00:00:00Z',
    '?before_id=4', `?search=${'x'.repeat(101)}`, '?table=shows']) {
    const response = await route.GET(request(query))
    assert.equal(response.status, 400, query)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
  }
  assert.equal(calls.length, 0)

  await route.GET(request(`?search=%20nova%20&record=show&action=deleted&actor=${PERSON}&entity=${SHOW}&from=2027-03-13&to=2027-03-14`))
  assert.deepEqual(calls[0], ['admin_audit_log', {
    p_filter: {
      kinds: 'all_and_accounts', search: 'nova', record: 'show', action: 'deleted', actor: PERSON, entity: SHOW,
      // 14 March 2027 is the start of daylight saving, so the exclusive end is 04:00 UTC, not 05:00.
      from: '2027-03-13T05:00:00.000Z', to: '2027-03-15T04:00:00.000Z',
    },
  }])

  reset()
  const next = await route.GET(request('?before_at=2027-01-01T00:00:00.123456%2B00:00&before_id=4'))
  assert.equal(next.status, 200)
  assert.deepEqual(calls.map((call) => call[0]), ['admin_audit_log'], 'a later page does not reload the person list')
  assert.equal(calls[0][1].p_filter.before_at, '2027-01-01T00:00:00.123456+00:00', 'the page position keeps its precision')
})

test('audit route: a database refusal is 403 and any other failure says nothing about the database', async () => {
  reset()
  answers.admin_audit_log = { data: null, error: { code: '42501', message: 'Only administrators can read the audit log.' } }
  assert.equal((await route.GET(request())).status, 403)
  answers.admin_audit_log = { data: null, error: { code: 'XX000', message: 'relation private.audit_events is broken' } }
  const failed = await route.GET(request())
  assert.equal(failed.status, 500)
  assert.deepEqual(await failed.json(), { error: 'Could not load the audit log' })
  assert.equal(failed.headers.get('cache-control'), 'private, no-store')
})

const change = (entity_type, changes, extra = {}) =>
  ({ entity_type, entity_id: SHOW, entity_label: 'Night Signals', entity_detail: null, operation: 'updated', changes, replaced: null, ...extra })
const event = (changes, extra = {}) => ({
  id: 1, occurred_at: '2027-03-06T21:00:00Z', actor_kind: 'member', actor_id: PERSON, actor_name: 'Alex', actor_username: 'alex', actor_is_admin: false, summary: null, changes, ...extra,
})
const entry = (id, name, extra = {}) => ({ id, name, billing: 'Support', artist_id: null, artist: null, ...extra })
const words = (lines) => lines.map((line) => line.parts.map((part) => (typeof part === 'string' ? part : part.was ?? part.now)).join(''))

test('audit wording: lineup changes are told apart', () => {
  const lines = audit.auditLineupLines(change('lineup', {
    from: [entry('a', 'Paper Kites'), entry('b', 'Mira Vale'), entry('c', 'Neon'), entry('f', 'Old Act'), entry('g', 'Two', { artist_id: 'x', artist: 'Two (US)' }), entry('h', 'Gone')],
    to: [
      entry('b', 'Mira Vail'), entry('e', 'Glass Harbor'), entry('c', 'Neon', { artist_id: 'n', artist: 'Neon Orchard', billing: 'Headliner' }),
      entry('f', 'Old Act'), entry('g', 'Two', { artist_id: 'y', artist: 'Two (UK)' }), entry('d', 'Sunday Static'),
    ],
  }, { replaced: [{ from: 'a', to: 'e' }] }))
  assert.deepEqual(words(lines), [
    'Spelling corrected: Mira Vale → Mira Vail',
    'Replaced Paper Kites with Glass Harbor (Support)',
    'Linked Neon to the artist profile Neon Orchard',
    'Billing changed for Neon: Support → Headliner',
    'Artist profile corrected for Two: Two (US) → Two (UK)',
    'Added Sunday Static (Support)',
    'Removed Gone (Support)',
  ])
  const reordered = audit.auditLineupLines(change('lineup', { from: [entry('a', 'One'), entry('b', 'Two')], to: [entry('b', 'Two'), entry('a', 'One')] }))
  assert.deepEqual(words(reordered), ['Order changed from One, Two to Two, One'])
})

// MIG-082: any member can change a show's times; the record is one change per show with counts and the entries that moved.
const slot = (label, start, end, extra = {}) => ({ kind: 'set', label, starts_at: start, ...(end ? { ends_at: end } : {}), ...extra })
const timetable = (changes) => change('timetable', changes)

test('audit wording: timetable changes list what was added, changed and removed, and join their show', () => {
  // 2027-03-06 is standard time in New York: 21:00Z is 4:00 PM.
  const record = timetable({
    counts: { added: 1, changed: 2, removed: 1 },
    added: [slot('Glass Harbor', '2027-03-07T01:00:00Z', '2027-03-07T02:00:00Z', { stage: 'Main' })],
    removed: [slot('Old Act', '2027-03-06T21:00:00Z')],
    changed: [
      { from: slot('Mira Vale', '2027-03-06T22:00:00Z', '2027-03-06T23:00:00Z'), to: slot('Mira Vail', '2027-03-06T22:30:00Z', '2027-03-06T23:30:00Z') },
      { from: slot('Neon', '2027-03-06T23:00:00Z', null, { stage: 'Tent' }), to: slot('Neon', '2027-03-06T23:00:00Z', null, { kind: 'other' }) },
    ],
  })
  assert.deepEqual(words(audit.auditTimetableLines(record)), [
    'Added Glass Harbor (Main), 8:00 PM–9:00 PM',
    'Mira Vail: Renamed: Mira Vale → Mira Vail; Time: 5:00 PM–6:00 PM → 5:30 PM–6:30 PM',
    'Neon: Type: Set → Other; Stage: Tent → None',
    'Removed Old Act, 4:00 PM',
  ])
  assert.equal(audit.timetableSummary(record), '1 added, 2 changed, 1 removed')
  assert.equal(audit.timetableSummary(timetable({ counts: { added: 0, changed: 0, removed: 3 } })), '3 removed')
  const headline = audit.auditHeadline(event([record]))
  assert.deepEqual(headline, { title: 'Updated times of “Night Signals”', detail: '1 added, 2 changed, 1 removed', kind: 'updated' })
  // With the show's own change it is one record (the same key), named in the detail like the lineup is.
  assert.equal(audit.recordKey(record), audit.recordKey(change('show', {})))
  assert.equal(audit.recordKey(record), audit.recordKey(change('lineup', {})))
  assert.deepEqual(audit.auditHeadline(event([change('show', { venue: {} }), record])), { title: 'Updated show “Night Signals”', detail: 'Venue, times', kind: 'updated' })
  assert.equal(audit.auditHeadline(event([change('lineup', { from: [], to: [] }), record])).title, 'Updated lineup and times of “Night Signals”')
  assert.deepEqual(audit.auditFieldRows(record), [])
})

test('audit wording: unlinked artwork and links are told, and a copied name cannot pass for another actor', () => {
  const lines = audit.auditLineupLines(change('lineup', {
    from: [entry('a', 'One', { image: 'i1', spotify_url: 's1' }), entry('b', 'Two', { image: 'i2' })],
    to: [entry('a', 'One', { image: 'i9', spotify_url: 's9' }), entry('b', 'Two', { artist_id: 'x', artist: 'Two (US)' })],
  }))
  assert.deepEqual(words(lines), ['Artwork changed for One', 'Spotify link changed for One: s1 → s9', 'Linked Two to the artist profile Two (US)'])
  const named = (extra) => audit.auditActorName(event([], extra))
  assert.equal(named({ actor_name: 'Database operator' }), 'Database operator (@alex)')
  assert.equal(named({ actor_name: 'Bea (@bea)', actor_username: null }), 'Bea (@bea) (no username)')
  assert.equal(named({ actor_name: null, actor_username: null }), 'Unnamed member (no username)')
})

test('audit wording: field rows never invent private text, and long values are marked for stacking', () => {
  const rows = audit.auditFieldRows(change('show', {
    notes: { redacted: true, from: 'set', to: 'empty' },
    ticket_url: { from: 'https://example.com/…', to: 'https://example.com/…' },
    venue: { from: 'Town Hall', to: 'Lantern Room' },
    poster_url: { from: 'https://elsewhere.example/…', to: `${STORE_URL}/posters/a.jpg` },
    ticket_provider: { to: 'axs' },
  }))
  assert.deepEqual(rows.map((row) => row.label), ['Venue', 'Ticket provider', 'Ticket link', 'Poster', 'Notes'])
  const by = Object.fromEntries(rows.map((row) => [row.field, row]))
  assert.equal(by.notes.note, 'Removed. Note text is not kept.')
  assert.equal(by.notes.before, null)
  assert.equal(by.ticket_url.note, 'Changed only in a part that is not kept.')
  assert.equal(by.venue.long, false)
  assert.equal(by.ticket_url.long, false)
  assert.deepEqual(by.ticket_provider.after, { text: 'AXS' })
  // Only trusted hosts are drawn; any other address stays text.
  assert.deepEqual(by.poster_url.before, { text: 'https://elsewhere.example/…' })
  assert.deepEqual(by.poster_url.after, { image: `${STORE_URL}/posters/a.jpg` })
  assert.equal(by.poster_url.long, true)
})

test('audit wording: moved festival pictures are drawn, and pictures in a billing are named with their artist', () => {
  const look = change('group', { festival_look: { redacted: true, from: 'set', to: 'set' }, logo_url: { from: `${STORE_URL}/posters/l.png`, to: `${STORE_URL}/festivals/l.png` }, banner_url: { from: `${STORE_URL}/posters/b.jpg`, to: `${STORE_URL}/festivals/b.jpg` } })
  assert.deepEqual(audit.auditFieldRows(look).map((r) => [r.label, r.before, r.after]), [
    ['Logo', { image: `${STORE_URL}/posters/l.png` }, { image: `${STORE_URL}/festivals/l.png` }],
    ['Banner', { image: `${STORE_URL}/posters/b.jpg` }, { image: `${STORE_URL}/festivals/b.jpg` }],
    ['Festival look', null, null],
  ])
  const [row] = audit.auditFieldRows(change('show', { billing_pictures: { from: [`Guest · ${STORE_URL}/posters/g.webp`], to: [`Guest · ${STORE_URL}/artists/g.webp`] } }))
  assert.deepEqual([row.label, row.before, row.after, row.long], ['Pictures in the billing', { text: `Guest · ${STORE_URL}/posters/g.webp` }, { text: `Guest · ${STORE_URL}/artists/g.webp` }, true])
})

test('audit wording: each event reads as one sentence', () => {
  const headline = (changes, extra) => audit.auditHeadline(event(changes, extra))
  assert.deepEqual(headline([change('show', { notes: {}, venue: {}, venue_id: {} }), change('lineup', { from: [], to: [] })]),
    { title: 'Updated show “Night Signals”', detail: 'Venue, notes, lineup', kind: 'updated' })
  assert.deepEqual(headline([change('show', {}, { operation: 'deleted', entity_detail: '2025-06-12' }),
    change('lineup', { from: [entry('a', 'A'), entry('b', 'B')], to: [] }, { operation: 'deleted' })]),
  { title: 'Deleted show “Night Signals” (Jun 12, 2025)', detail: '2 lineup entries removed', kind: 'deleted' })
  const moved = (id) => change('show', { series_id: { to: { id: 'g', name: 'Harbor Lights' } } }, { entity_id: id })
  assert.equal(headline([moved('1'), moved('2'), moved('3')]).title, 'Added 3 shows to “Harbor Lights”')
  assert.deepEqual(headline([
    change('group', {}, { entity_id: 'g', entity_label: 'Harbor Lights', operation: 'deleted' }),
    change('show', { series_id: { from: { id: 'g', name: 'Harbor Lights' } } }),
  ]), { title: 'Deleted group “Harbor Lights”', detail: '1 show removed from the group', kind: 'deleted' })
  assert.equal(headline([change('artist', { is_active: { from: false, to: true } }, { entity_label: 'Glass Harbor' })]).title,
    'Started release tracking for “Glass Harbor”')
  assert.deepEqual(headline([], { actor_kind: 'migration', summary: { label: 'V1 data import', counts: { shows: { created: 214 }, show_lineup: { created: 1 } } } }),
    { title: 'V1 data import', detail: '214 shows, 1 lineup entry', kind: 'import' })
  // MAINT-17B: a mixed import names what it created and what it updated; a create-only event reads as before.
  const bulk = (counts) => headline([change('show_import', Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, { to: v }])), { entity_label: 'Bulk import' })])
  assert.equal(bulk({ shows: 4, venues: 0, artists: 1, groups: 0, posters: 2 }).title, 'Bulk imported 4 shows')
  assert.equal(bulk({ shows: 0, updated: 3, venues: 0, artists: 0, groups: 0, posters: 2 }).title, 'Bulk updated 3 shows')
  assert.equal(bulk({ shows: 2, updated: 1, venues: 0, artists: 0, groups: 0, posters: 0 }).title, 'Bulk imported 2 shows and updated 1 show')
  assert.equal(audit.auditActorName(event([], { actor_kind: 'system', actor_name: null })), 'System')
  assert.equal(audit.auditActorName(event([], { actor_kind: 'operator', actor_name: null })), 'Database operator')
})

test('audit wording: associating and releasing historical records reads plainly and never names the account', () => {
  const history = (association, id = '1', label = 'Old Name') => change('member_history', { association, account: { to: 'f'.repeat(64) } }, { entity_id: id, entity_label: label })
  const headline = (changes) => audit.auditHeadline(event(changes))
  assert.deepEqual(headline([history({ to: 'administrator' })]),
    { title: 'Associated the historical records of “Old Name” with a member', detail: '', kind: 'updated' })
  assert.deepEqual(headline([history({ to: 'invitation' }), history({ to: 'invitation' }, '2', 'Other Name')]),
    { title: 'Associated the historical records of “Old Name” and 1 more with a member', detail: 'Through an approved invitation', kind: 'updated' })
  assert.equal(headline([history({ from: 'administrator' })]).title, 'Released the historical records of “Old Name” from a member')
  assert.deepEqual(audit.auditFieldRows(history({ from: 'invitation' })).map(({ label, before, after }) => ({ label, before, after })),
    [{ label: 'Historical records', before: { text: 'Associated through an invitation' }, after: null }])
})

test('audit wording: an account consolidation says what happened and how ownership was checked, naming neither account', () => {
  const record = change('account_consolidation', { basis: { to: 'signed_in_to_both' }, accounts: { from: 'a'.repeat(64), to: 'b'.repeat(64) } }, { entity_label: 'Duplicate account' })
  assert.deepEqual(audit.auditHeadline(event([record])), { title: 'Consolidated two accounts belonging to one member', detail: '', kind: 'updated' })
  assert.deepEqual(audit.auditFieldRows(record).map(({ label, after }) => [label, after]), [['Common ownership verified by', { text: 'Signing in to both accounts' }]])
})

test('audit wording: days follow Eastern time', () => {
  const days = audit.auditDays([
    event([], { id: 3, occurred_at: '2027-03-07T02:00:00Z' }),
    event([], { id: 2, occurred_at: '2027-03-06T02:00:00Z' }),
    event([], { id: 1, occurred_at: '2027-01-05T15:00:00Z' }),
  ], new Date('2027-03-07T03:00:00Z'))
  assert.deepEqual(days.map((day) => [day.label, day.events.map((e) => e.id)]), [['Today', [3]], ['Yesterday', [2]], ['Jan 5, 2027', [1]]])
})

test('V2.3.6: who has a feature, a required check, one member, permissions and administrators each read as a sentence', () => {
  const event = (entity_type, operation, changes, label, detail = null, extra = {}) => ({ id: 1, occurred_at: '2027-01-12T12:00:00Z', actor_kind: 'member', actor_id: null, actor_name: 'Ava', actor_username: 'ava', actor_is_admin: true, summary: null,
    changes: [{ entity_type, entity_id: '30000000-0000-4000-8000-000000000001', entity_label: label, entity_detail: detail, operation, changes, replaced: null }], ...extra })
  const title = (...args) => audit.auditHeadline(event(...args)).title
  const audience = (from, to) => ['feature_setting', 'updated', { audience: { from, to } }, 'Journal']
  assert.deepEqual([title(...audience('nobody', 'everyone')), title(...audience('everyone', 'selected')), title(...audience('selected', 'nobody'))],
    ['Turned on Journal for everyone', 'Turned on Journal for selected members', 'Turned off Journal'])
  // What 2.3.5 and before recorded reads as it did.
  assert.equal(title('feature_setting', 'updated', { enabled: { from: false, to: true } }, 'Studio'), 'Turned on Studio')
  const passed = ['feature_setting', 'updated', { check: { to: 'S1' }, passed: { from: false, to: true }, note: { to: 'Compared the copy' } }, 'Journal']
  assert.equal(title(...passed), 'Recorded check S1 of Journal as passed')
  assert.deepEqual(audit.auditFieldRows(event(...passed).changes[0]).map(({ label, after }) => [label, after.text]), [['Check', 'S1'], ['Passed', 'Yes'], ['Note', 'Compared the copy']])
  assert.equal(title('feature_access', 'created', { feature: { to: 'Studio' } }, 'Mara', 'Studio'), 'Added “Mara” to Studio')
  assert.equal(title('feature_access', 'deleted', { feature: { from: 'Studio' } }, 'Mara', 'Studio'), 'Removed “Mara” from Studio')
  assert.equal(title('feature_access', 'updated', { feature: { from: 'Recap', to: 'Goals, Studio' } }, 'Mara', 'Recap, Goals, Studio'), 'Moved “Mara” from Recap to Goals, Studio')
  assert.deepEqual([true, false].map((to) => title('feature_setting', 'updated', { preview: { from: !to, to } }, 'Studio')), ['Started previewing Studio', 'Stopped previewing Studio'])
  assert.equal(title('feature_setting', 'updated', { audience: { from: 'nobody', to: 'everyone' }, preview: { from: true, to: false } }, 'Studio'), 'Turned on Studio for everyone')
  const given = event('member_permissions', 'updated', { permissions: { from: ['badges.manage'], to: ['badges.manage', 'badges.revoke'] } }, 'Mara')
  assert.deepEqual([audit.auditHeadline(given).title, audit.auditHeadline(given).detail], ['Changed administrative access for “Mara”', 'Manage secret badges, Revoke secret badges'])
  assert.equal(title('member_permissions', 'created', { permissions: { from: [], to: ['badges.manage'] } }, 'Mara'), 'Gave administrative access to “Mara”')
  assert.equal(title('member_permissions', 'deleted', { permissions: { from: ['badges.manage'], to: [] } }, 'Mara'), 'Removed administrative access from “Mara”')
  assert.equal(title('administrator', 'created', {}, 'Mara'), '“Mara” became a full administrator')
  const answered = event('correction', 'updated', { correction_about: { to: 'venue.region' }, state: { from: 'open', to: 'done' }, requests: { to: 2 } }, 'Aurora Hall')
  assert.deepEqual(audit.auditHeadline(answered), { title: 'Resolved a correction for “Aurora Hall”', detail: 'Region or country', kind: 'updated' })
  assert.deepEqual(audit.auditFieldRows(answered.changes[0]).map(({ label, before, after }) => [label, before?.text, after?.text]), [['Status', 'Pending', 'Resolved'], ['Members who suggested it', undefined, '2']])
  assert.equal(title('correction', 'updated', { correction_about: { to: 'show.delete' }, state: { from: 'open', to: 'declined' } }, 'Aurora'), 'Declined a correction for “Aurora”')
  for (const type of ['feature_access', 'member_permissions', 'administrator', 'correction']) {
    assert.equal(audit.auditQuerySchema.safeParse({ record: type }).success, true, type)
    assert.ok(audit.AUDIT_RECORDS.some(([value]) => value === type), type)
  }
})
