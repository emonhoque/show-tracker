// MAINT-19: expense management, administration UI consistency and secret badge revocation. Component by component:
// 19A the expense editing session (model and PUT /api/shows/[id]/costs), 19F revocation (route, counts, audit wording),
// and source contracts for 19B to 19E, plus the acceptance correction (MIG-049): reactivation of a revoked badge. Nothing
// here reaches Supabase: the clients are stubbed. The database rules of MIG-047 to MIG-049 (atomicity, stale sessions,
// ownership, revocation guards, reactivation) are in the canonical database suite.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const ADMIN = '0c000000-0000-4000-8000-000000000001'
const SHOW = '0c000000-0000-4000-8000-0000000000a1'
const BADGE = '0c000000-0000-4000-8000-0000000000b1'
const COST_1 = '0c000000-0000-4000-8000-0000000000c1'
const COST_2 = '0c000000-0000-4000-8000-0000000000c2'
const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m19 = { who: 'admin', rpc: null, rpcCalls: [], definition: null, awardRows: [], readError: null, auditActors: [], insertError: null }
const stubs = {
  'server-only': '',
  '@/lib/admin': `export async function requireAdmin() {
    const t = globalThis.m19
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}' }
  }`,
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m19
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m19Client() }
  }`,
  '@/lib/supabase/admin': `export function createSupabaseAdminClient(options) {
    globalThis.m19.auditActors.push(options?.auditActorId ?? null)
    return globalThis.m19Client()
  }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

/** Only the builder calls the routes under test make. */
globalThis.m19Client = () => ({
  rpc(name, args) {
    const t = globalThis.m19
    t.rpcCalls.push([name, args])
    return Promise.resolve(t.rpc ? t.rpc(name, args) : { data: null, error: null })
  },
  from(table) {
    const t = globalThis.m19
    const state = { range: null, filters: [] }
    const builder = {
      select() { return builder },
      insert() { state.insert = true; return builder },
      single() { return builder },
      or() { return builder },
      limit() { return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      order() { return builder },
      range(from, to) { state.range = [from, to]; return builder },
      maybeSingle() { return builder },
      overrideTypes() { return builder },
      then(resolve, reject) {
        if (t.readError) return Promise.resolve({ data: null, error: t.readError }).then(resolve, reject)
        if (state.insert) return Promise.resolve({ data: null, error: t.insertError }).then(resolve, reject)
        if (table === 'secret_badge_definitions') {
          const row = t.definition && state.filters.every((f) => f(t.definition)) ? t.definition : null
          return Promise.resolve({ data: row, error: null }).then(resolve, reject)
        }
        const rows = t.awardRows.filter((row) => state.filters.every((f) => f(row)))
        const page = state.range ? rows.slice(state.range[0], state.range[1] + 1) : rows
        return Promise.resolve({ data: page, error: null }).then(resolve, reject)
      },
    }
    return builder
  },
})

function reset(overrides = {}) {
  Object.assign(globalThis.m19, { who: 'admin', rpc: null, rpcCalls: [], definition: null, awardRows: [], readError: null, auditActors: [], insertError: null }, overrides)
}

const editor = await import('../../lib/expense-editor.ts')
const awards = await import('../../lib/secret-badge-awards.ts')
const audit = await import('../../lib/audit.ts')
const costsRoute = await import('../../app/api/shows/[id]/costs/route.ts')
const revocation = await import('../../app/api/badges/admin/revocation/route.ts')
const reactivation = await import('../../app/api/badges/admin/reactivation/route.ts')
const catalog = await import('../../app/api/badges/admin/route.ts')

// ---- 19A: the editing session --------------------------------------------------------------------------------------------
const cost = (id, category, amount_minor, note = null, updated_at = '2026-12-09T10:00:00.000001Z') =>
  ({ id, show_id: SHOW, user_id: ADMIN, category, amount_minor, currency: 'USD', note, created_at: '2026-12-09T09:00:00Z', updated_at })

test('19A: an untouched session has no changes, and a blank new row is not a change', () => {
  const loaded = [cost(COST_1, 'ticket', 8550, 'GA'), cost(COST_2, 'parking', 2000)]
  const drafts = editor.draftsFrom(loaded)
  assert.deepEqual(drafts.map(editor.draftState), ['unchanged', 'unchanged'])
  assert.equal(drafts[0].amount, '85.50', 'amounts are edited in dollars')
  assert.equal(editor.hasChanges(drafts), false)
  assert.equal(editor.changeSummary(drafts), 'No changes yet')
  const withBlank = [...drafts, editor.newDraft()]
  assert.equal(editor.isBlank(withBlank[2]), true)
  assert.equal(editor.hasChanges(withBlank), false)
  assert.equal(editor.draftError(withBlank[2]), null, 'a blank row is never in error')
  const built = editor.buildChanges(loaded, withBlank)
  assert.equal(built.ok, true)
  assert.deepEqual(built.changes.inserts, [], 'blank rows are skipped')
})

test('19A: additions, edits and removals become one request that names the session it started from', () => {
  const loaded = [cost(COST_1, 'ticket', 8550, 'GA'), cost(COST_2, 'parking', 2000)]
  const drafts = editor.draftsFrom(loaded)
  drafts[0] = { ...drafts[0], amount: '90', note: '  GA plus fees  ' }
  drafts[1] = { ...drafts[1], removed: true }
  drafts.push({ ...editor.newDraft('merch'), amount: '35.00', note: 'Tour shirt' }, { ...editor.newDraft('food'), amount: '12.5' })
  assert.deepEqual(drafts.map(editor.draftState), ['edited', 'removed', 'new', 'new'])
  assert.deepEqual(editor.changeCounts(drafts), { added: 2, edited: 1, removed: 1 })
  assert.equal(editor.changeSummary(drafts), '2 new, 1 edited, 1 to remove')
  assert.equal(editor.draftTotal(drafts), 9000 + 3500 + 1250, 'the total excludes removed items and includes new ones')
  const built = editor.buildChanges(loaded, drafts)
  assert.equal(built.ok, true)
  assert.deepEqual(built.changes, {
    expected: loaded.map(({ id, updated_at }) => ({ id, updated_at })),
    inserts: [{ category: 'merch', amount_minor: 3500, note: 'Tour shirt' }, { category: 'food', amount_minor: 1250, note: null }],
    updates: [{ id: COST_1, category: 'ticket', amount_minor: 9000, note: 'GA plus fees' }],
    deletes: [COST_2],
  })
})

test('19A: a session with an invalid amount is not sent, and each row says why', () => {
  const loaded = [cost(COST_1, 'ticket', 8550)]
  const drafts = [...editor.draftsFrom(loaded), { ...editor.newDraft(), note: 'no amount yet' }, { ...editor.newDraft(), amount: '-4' }]
  drafts[0] = { ...drafts[0], amount: 'abc' }
  assert.deepEqual(drafts.map(editor.draftError), ['Enter a valid amount greater than zero', 'Enter an amount', 'Enter a valid amount greater than zero'])
  assert.deepEqual(editor.buildChanges(loaded, drafts), { ok: false, invalid: drafts.map((d) => d.key) })
  // A removed row is never in error, whatever it holds.
  assert.equal(editor.draftError({ ...drafts[0], removed: true }), null)
  // Restoring a value exactly makes the row unchanged again.
  assert.equal(editor.draftState({ ...drafts[0], amount: '85.5' }), 'unchanged')
})

const put = (body, id = SHOW) => costsRoute.PUT(
  new NextRequest(`http://localhost/api/shows/${id}/costs`, { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) }),
  { params: Promise.resolve({ id }) })
const validBatch = {
  expected: [{ id: COST_1, updated_at: '2026-12-09T10:00:00.000001Z' }],
  inserts: [{ category: 'merch', amount_minor: 3500, note: '  Tour shirt  ' }],
  updates: [{ id: COST_1, category: 'ticket', amount_minor: 9000, note: null }],
  deletes: [],
}

test('19A route: one call to save_show_costs with the session, the saved list back, never cached', async () => {
  const saved = [cost(COST_1, 'ticket', 9000), cost(COST_2, 'merch', 3500, 'Tour shirt')]
  reset({ rpc: () => ({ data: saved, error: null }) })
  const response = await put(validBatch)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), saved)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(globalThis.m19.rpcCalls, [['save_show_costs', {
    p_show_id: SHOW,
    p_expected: validBatch.expected,
    p_changes: { inserts: [{ category: 'merch', amount_minor: 3500, note: 'Tour shirt' }], updates: validBatch.updates, deletes: [] },
  }]])
})

test('19A route: signed-out, malformed and oversized sessions never reach the database', async () => {
  reset({ who: 'anonymous' })
  assert.equal((await put(validBatch)).status, 401)
  reset()
  for (const body of ['not json', {}, { ...validBatch, inserts: [{ category: 'ticket', amount_minor: 0, note: null }] },
    { ...validBatch, inserts: [{ category: 'drinks', amount_minor: 100, note: null }] },
    { ...validBatch, updates: [{ id: 'nope', category: 'ticket', amount_minor: 100, note: null }] },
    { ...validBatch, inserts: [{ category: 'ticket', amount_minor: 1_000_000_001, note: null }] },
    { ...validBatch, inserts: Array(201).fill({ category: 'ticket', amount_minor: 100, note: null }) }]) {
    assert.equal((await put(body)).status, 400, JSON.stringify(body).slice(0, 80))
  }
  assert.equal((await put(validBatch, 'not-a-uuid')).status, 400)
  assert.deepEqual(globalThis.m19.rpcCalls, [])
})

test('19A route: a stale session is a 409 that asks for a reload; database refusals keep their meaning', async () => {
  for (const [code, status] of [['PT409', 409], ['P0002', 404], ['42501', 403], ['22023', 400], ['XX000', 500]]) {
    reset({ rpc: () => ({ data: null, error: { code, message: 'refused' } }) })
    const quiet = console.error
    console.error = () => {}
    const response = await put(validBatch).finally(() => { console.error = quiet })
    assert.equal(response.status, status, code)
    const body = await response.json()
    if (code === 'PT409') {
      assert.equal(body.stale, true)
      assert.match(body.error, /changed somewhere else.*Reload/)
    } else assert.equal(body.stale, undefined)
  }
})

// ---- 19F: revocation -----------------------------------------------------------------------------------------------------
test('19F: counts cover the badge, its merchandise twin and every yearly edition; legacy holders are counted apart', () => {
  const key = 'secret_halcyon'
  assert.equal(awards.secretTwinKey(key), 'secret_merch_halcyon')
  const rows = [
    { badge_key: key, user_id: 'u1', legacy_user_name: null },
    { badge_key: key, user_id: 'u1', legacy_user_name: null },
    { badge_key: 'secret_merch_halcyon', user_id: 'u1', legacy_user_name: null },
    { badge_key: key, user_id: 'u2', legacy_user_name: null },
    { badge_key: key, user_id: null, legacy_user_name: 'Lee' },
    { badge_key: 'secret_other', user_id: 'u3', legacy_user_name: null },
  ]
  const counts = awards.countSecretAwards([key, 'secret_quiet'], rows)
  assert.deepEqual(counts.get(key), { awards: 5, members: 3 })
  assert.deepEqual(counts.get('secret_quiet'), { awards: 0, members: 0 })
  assert.equal(counts.has('secret_other'), false, 'keys outside the catalog are ignored')
})

test('19F: award rows are read in full pages until a short page', async () => {
  reset({ awardRows: Array.from({ length: 2300 }, (_, i) => ({ badge_key: 'secret_halcyon', user_id: 'u' + (i % 7), legacy_user_name: null })) })
  const rows = await awards.readSecretAwardRows(globalThis.m19Client(), ['secret_halcyon'])
  assert.equal(rows.length, 2300)
  reset({ readError: { message: 'down' } })
  assert.equal(await awards.readSecretAwardRows(globalThis.m19Client(), ['secret_halcyon']), null, 'a failed read is not zero awards')
})

const definition = { id: BADGE, key: 'secret_halcyon', name: 'Halcyon Nights', revoked_at: null }
const heldBy = (n) => Array.from({ length: n }, (_, i) => ({ badge_key: 'secret_halcyon', user_id: 'u' + i, legacy_user_name: null }))
const revoke = (body) => revocation.POST(new NextRequest('http://localhost/api/badges/admin/revocation',
  { method: 'POST', body: JSON.stringify(body) }))
const confirmBody = { id: BADGE, reason: 'Awarded by mistake', confirmation: '  halcyon nights ', expected_awards: 2, expected_members: 2 }

test('19F route: only administrators read counts or revoke', async () => {
  for (const who of ['anonymous', 'member']) {
    reset({ who, definition, awardRows: heldBy(2) })
    const get = await revocation.GET(new NextRequest(`http://localhost/api/badges/admin/revocation?id=${BADGE}`))
    assert.equal(get.status, who === 'anonymous' ? 401 : 403)
    assert.equal((await revoke(confirmBody)).status, who === 'anonymous' ? 401 : 403)
    assert.deepEqual(globalThis.m19.rpcCalls, [])
  }
})

test('19F route: the confirmation reads current counts', async () => {
  reset({ definition, awardRows: heldBy(2) })
  const response = await revocation.GET(new NextRequest(`http://localhost/api/badges/admin/revocation?id=${BADGE}`))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { id: BADGE, name: 'Halcyon Nights', revoked: false, awards: 2, members: 2 })
  assert.equal((await revocation.GET(new NextRequest('http://localhost/api/badges/admin/revocation?id=x'))).status, 400)
  reset()
  assert.equal((await revocation.GET(new NextRequest(`http://localhost/api/badges/admin/revocation?id=${BADGE}`))).status, 404)
})

test('19F route: a missing reason or a name that does not match revokes nothing', async () => {
  reset({ definition, awardRows: heldBy(2) })
  for (const body of [{ ...confirmBody, reason: ' x ' }, { ...confirmBody, confirmation: '' }, { ...confirmBody, expected_awards: -1 }]) {
    assert.equal((await revoke(body)).status, 400)
  }
  const mismatch = await revoke({ ...confirmBody, confirmation: 'Halcyon' })
  assert.equal(mismatch.status, 400)
  assert.match((await mismatch.json()).error, /does not match/)
  assert.deepEqual(globalThis.m19.rpcCalls, [])
})

test('19F route: the database function receives the counts the administrator saw, as that administrator', async () => {
  reset({ definition, awardRows: heldBy(2), rpc: () => ({ data: { already_revoked: false, awards: 2, members: 2, revoked_at: '2026-12-09T12:00:00Z' }, error: null }) })
  const response = await revoke(confirmBody)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { already_revoked: false, awards: 2, members: 2, revoked_at: '2026-12-09T12:00:00Z' })
  assert.deepEqual(globalThis.m19.rpcCalls, [['revoke_secret_badge', { p_id: BADGE, p_reason: 'Awarded by mistake', p_expected_awards: 2, p_expected_members: 2 }]])
  assert.deepEqual(globalThis.m19.auditActors, [ADMIN], 'the audited actor is the signed-in administrator')
})

test('19F route: changed counts return a 409 with the current figures so the confirmation can be shown again', async () => {
  reset({ definition, awardRows: heldBy(3), rpc: () => ({ data: null, error: { code: 'PT409', message: 'revocation_changed' } }) })
  const response = await revoke(confirmBody)
  assert.equal(response.status, 409)
  const body = await response.json()
  assert.equal(body.stale, true)
  assert.equal(body.awards, 3)
  assert.equal(body.members, 3)
  for (const [code, status] of [['42501', 403], ['P0002', 404], ['22023', 400]]) {
    reset({ definition, rpc: () => ({ data: null, error: { code, message: 'refused' } }) })
    assert.equal((await revoke(confirmBody)).status, status, code)
  }
})

test('19F audit: a revocation reads as one sentence with its counts, and its fields have labels', () => {
  const change = {
    entity_type: 'secret_badge', entity_id: BADGE, entity_label: 'Halcyon Nights', entity_detail: null, operation: 'updated', replaced: null,
    changes: { archived_at: { to: '2026-12-09T12:00:00Z' }, revoked_at: { to: '2026-12-09T12:00:00Z' }, revoked_reason: { to: 'Awarded by mistake' },
      revoked_awards: { to: 5 }, revoked_members: { to: 1 } },
  }
  const event = { id: 1, occurred_at: '2026-12-09T12:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes: [change] }
  assert.deepEqual(audit.auditHeadline(event), { title: 'Revoked secret badge “Halcyon Nights”', detail: '5 awards removed from 1 member', kind: 'deleted' })
  const labels = audit.auditFieldRows(change).map((row) => row.label)
  for (const label of ['Revoked', 'Reason', 'Awards removed', 'Members affected']) assert.ok(labels.includes(label), label)
})

test('19F: a revoked badge cannot be restored through the catalog route, and the catalog reports revocation', () => {
  const route = read('app/api/badges/admin/route.ts')
  assert.match(route, /revoked_at, revoked_reason|revoked_at',? ?'revoked_reason/)
  assert.match(route, /secret_badge_revoked/)
  assert.match(route, /cannot be restored/)
  const ui = read('app/my-profile/badges/admin/BadgesAdmin.tsx')
  assert.match(ui, /Revoke from all members…/)
  assert.match(ui, /Reactivate badge…/, 'a revoked badge offers Reactivate, not Restore')
  assert.match(ui, /\/api\/badges\/admin\/revocation/)
})

// ---- MIG-049: reactivation of a revoked badge (acceptance correction) -----------------------------------------------------
const reactivate = (body) => reactivation.POST(new NextRequest('http://localhost/api/badges/admin/reactivation',
  { method: 'POST', body: JSON.stringify(body) }))
const reactivateBody = { id: BADGE, reason: ' Revoked by mistake ' }

test('reactivation route: only administrators can reactivate, and nothing reaches the database for anyone else', async () => {
  for (const who of ['anonymous', 'member']) {
    reset({ who })
    assert.equal((await reactivate(reactivateBody)).status, who === 'anonymous' ? 401 : 403)
    assert.deepEqual(globalThis.m19.rpcCalls, [])
  }
})

test('reactivation route: a missing reason or an invalid id reactivates nothing', async () => {
  reset()
  for (const body of [{ id: BADGE, reason: ' x ' }, { id: BADGE }, { id: 'not-a-uuid', reason: 'Revoked by mistake' }, { id: BADGE, reason: 'x'.repeat(301) }]) {
    assert.equal((await reactivate(body)).status, 400, JSON.stringify(body).slice(0, 40))
  }
  assert.equal((await reactivation.POST(new NextRequest('http://localhost/api/badges/admin/reactivation', { method: 'POST', body: 'nope' }))).status, 400)
  assert.deepEqual(globalThis.m19.rpcCalls, [])
})

test('reactivation route: the database function receives the trimmed reason, as the signed-in administrator, and a repeat is harmless', async () => {
  reset({ rpc: () => ({ data: { reactivated: true, revoked_at: '2026-12-09T12:00:00Z' }, error: null }) })
  const response = await reactivate(reactivateBody)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { reactivated: true }, 'the revoked timestamp and reason are not echoed')
  assert.deepEqual(globalThis.m19.rpcCalls, [['reactivate_secret_badge', { p_id: BADGE, p_reason: 'Revoked by mistake' }]])
  assert.deepEqual(globalThis.m19.auditActors, [ADMIN])
  reset({ rpc: () => ({ data: { reactivated: false }, error: null }) })
  const repeat = await reactivate(reactivateBody)
  assert.equal(repeat.status, 200)
  assert.deepEqual(await repeat.json(), { reactivated: false })
})

test('reactivation route: database refusals keep their meaning and details stay out of the response', async () => {
  for (const [code, status] of [['42501', 403], ['P0002', 404], ['22023', 400], ['XX000', 500]]) {
    reset({ rpc: () => ({ data: null, error: { code, message: 'internal detail Halcyon' } }) })
    const response = await reactivate(reactivateBody)
    assert.equal(response.status, status, code)
    assert.doesNotMatch(JSON.stringify(await response.json()), /internal detail|Halcyon/)
  }
})

test('reactivation audit: it reads as its own event, apart from the revocation, with a labelled reason', () => {
  const change = {
    entity_type: 'secret_badge', entity_id: BADGE, entity_label: 'Halcyon Nights', entity_detail: null, operation: 'updated', replaced: null,
    changes: { archived_at: { from: '2026-12-09T12:00:00Z' }, revoked_at: { from: '2026-12-09T12:00:00Z' }, revoked_reason: { from: 'Awarded by mistake' },
      reactivation_reason: { to: 'Revoked in error' } },
  }
  const event = { id: 2, occurred_at: '2026-12-09T13:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes: [change] }
  const headline = audit.auditHeadline(event)
  assert.equal(headline.title, 'Reactivated secret badge “Halcyon Nights”')
  assert.equal(headline.kind, 'updated')
  assert.ok(audit.auditFieldRows(change).map((row) => row.label).includes('Reactivation reason'))
})

test('catalog route: creating a badge for an artist whose badge was revoked names that badge so it is reactivated, not duplicated', async () => {
  const create = () => catalog.POST(new NextRequest('http://localhost/api/badges/admin', { method: 'POST',
    body: JSON.stringify({ spotify_id: '4Z8W4fKeB5YxbusRsdQVPb', name: 'Halcyon Nights', description: 'Saw them live' }) }))
  reset({ insertError: { code: '23505', message: 'duplicate key value violates unique constraint "secret_badge_definitions_spotify_id_key"' },
    definition: { id: BADGE, name: 'Halcyon Nights', archived_at: '2026-12-09T12:00:00Z', revoked_at: '2026-12-09T12:00:00Z' } })
  const revoked = await create()
  assert.equal(revoked.status, 409)
  const body = await revoked.json()
  assert.deepEqual(body.existing, { id: BADGE, name: 'Halcyon Nights', revoked: true })
  assert.match(body.error, /Reactivate it/)
  reset({ insertError: { code: '23505', message: 'duplicate key' }, definition: { id: BADGE, name: 'Halcyon Nights', archived_at: null, revoked_at: null } })
  const active = await (await create()).json()
  assert.equal(active.existing.revoked, false)
  assert.doesNotMatch(active.error, /Reactivate/)
})

test('reactivation UI: a distinct Reactivate badge action with confirmation and reason, offered when creating for a revoked artist', () => {
  const ui = read('app/my-profile/badges/admin/BadgesAdmin.tsx')
  assert.match(ui, /function ReactivateBadgeDialog/)
  assert.match(ui, /\/api\/badges\/admin\/reactivation/)
  assert.match(ui, /This is not Restore/)
  assert.match(ui, /not restored/, 'the dialog says awards are not restored')
  assert.match(ui, /including members whose awards were revoked/)
  assert.match(ui, /Reason \(kept in the audit log\)/)
  assert.match(ui, /Reactivate badge…/, 'a revoked row offers it in the overflow menu')
  assert.match(ui, /was revoked\. Reactivate it/, 'the Create dialog points a revoked artist to Reactivate')
  assert.match(ui, /status === 'revoked' && <DropdownMenuItem onSelect=\{onReactivate\}/)
  assert.doesNotMatch(ui, /cannot be undone here|Restore is not available\.<\/li>/, 'the Revoke dialog no longer claims it is final')
})

// ---- 19B to 19E: presentation contracts ----------------------------------------------------------------------------------
test('19B: Group Management filters sit in the shared admin filter toolbar', () => {
  assert.match(read('components/groups/GroupManagement.tsx'), /className="admin-filter-toolbar"/)
  assert.doesNotMatch(read('components/groups/group-management.css'), /\.group-chips/)
  const css = read('components/settings/admin-directory.css')
  assert.match(css, /\.admin-filter-toolbar \{[^}]*flex-wrap: wrap/)
  assert.match(css, /@container settings-admin \(min-width: 40rem\)[\s\S]*border-inline-start: 1px solid var\(--border\)/)
})

test('19C: the badge catalog is full width with creation in a dialog, filters, counts and a quiet lock', () => {
  const ui = read('app/my-profile/badges/admin/BadgesAdmin.tsx')
  for (const text of ['Create badge', 'Name, description or key', 'Lifetime', 'Yearly', 'Active', 'Archived', 'Revoked', 'Not earned yet']) {
    assert.ok(ui.includes(text), text)
  }
  assert.match(ui, /function CreateBadgeDialog/)
  assert.match(ui, /className="sr-only"/, 'the lock is explained to assistive technology')
  assert.doesNotMatch(ui, /#[0-9a-f]{3,8}\b/i, 'no hard-coded colours')
})

test('19D: invitations are a full-width history with an Invite member dialog; members are a compact read-only directory', () => {
  const invitations = read('app/my-profile/invitations/admin/InvitationsAdmin.tsx')
  assert.match(invitations, /Invite member/)
  assert.match(invitations, /function InviteDialog/)
  assert.match(invitations, /Legacy identities/)
  assert.match(invitations, /formatAdminTimestamp/)
  const members = read('app/my-profile/settings/registration/RegistrationMembers.tsx')
  for (const text of ['Joined', 'Last sign-in', 'Sign-in methods', 'Administrators', 'Avatar']) assert.ok(members.includes(text), text)
  assert.doesNotMatch(members, /method: '(POST|PATCH|PUT|DELETE)'|suspend|is_admin:\s*true|delete member/i, 'no member administration is added')
})

test('19E: the privacy panel uses the agreed copy and keeps saving the same preference', () => {
  const ui = read('components/ExpenseVisibilitySettings.tsx')
  for (const text of ['Expense visibility', 'Your expense amounts are hidden by default.',
    'When amounts are hidden by default, Reveal and Hide on a page are temporary and do not change this setting.',
    'Your preference applies across all your devices.', 'Other members cannot see your expenses.']) {
    assert.ok(ui.includes(text), text)
  }
  assert.match(ui, /saved === 'shown' \? 'Your expense amounts are always shown on My Shows, Recap, Merch and show pages, without a Reveal button\.'/, 'the line adapts when Always shown is selected (FC-048, QA-017)')
  assert.match(ui, /\/api\/profile\/expense-visibility/)
  assert.match(read('components/settings/settings.css'), /\.settings-form-wide \{ max-width: 44rem; \}/)
})

test('19A UI: the expense list edits in one session with Save changes and Cancel, and leaving with changes is guarded', () => {
  const ui = read('components/ExpenseEditor.tsx')
  for (const text of ['Add expense', 'Edit expenses', 'Add another expense', 'Save changes', 'Cancel', 'Discard changes?', 'Reload expenses', 'Will be removed']) {
    assert.ok(ui.includes(text), text)
  }
  assert.match(ui, /beforeunload/)
  assert.match(ui, /method: 'PUT'/)
  assert.match(ui, /PrivateValue/, 'amounts stay behind the privacy preference')
  for (const file of ['components/CostsComponents.tsx', 'components/ShowExpenses.tsx']) {
    assert.match(read(file), /<ExpenseList /, file)
    assert.doesNotMatch(read(file), /method: '(POST|PATCH|DELETE)'/, `${file} no longer saves expenses one at a time`)
  }
})
