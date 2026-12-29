// The expense editing session: the model, PUT /api/shows/[id]/costs, the list and the privacy setting. Nothing here reaches
// Supabase: the clients are stubbed. The rules of MIG-047 (atomicity, stale sessions, ownership) are in the canonical
// database suite (tests/db/features/expense-batch-save-database.mjs).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const ADMIN = '0c000000-0000-4000-8000-000000000001'
const SHOW = '0c000000-0000-4000-8000-0000000000a1'
const COST_1 = '0c000000-0000-4000-8000-0000000000c1'
const COST_2 = '0c000000-0000-4000-8000-0000000000c2'
const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m19 = { who: 'admin', rpc: null, rpcCalls: [], definition: null, awardRows: [], readError: null, auditActors: [], insertError: null }
const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.m19
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.m19, held = t.permissions ?? [], who = t.who
    if (held.includes(permission)) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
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
const costsRoute = await import('../../app/api/shows/[id]/costs/route.ts')

// ---- The editing session --------------------------------------------------------------------------------------------
const cost = (id, category, amount_minor, note = null, updated_at = '2026-12-09T10:00:00.000001Z') =>
  ({ id, show_id: SHOW, user_id: ADMIN, category, amount_minor, currency: 'USD', note, created_at: '2026-12-09T09:00:00Z', updated_at })

test('an untouched session has no changes, and a blank new row is not a change', () => {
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

test('additions, edits and removals become one request that names the session it started from', () => {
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

test('a session with an invalid amount is not sent, and each row says why', () => {
  const loaded = [cost(COST_1, 'ticket', 8550)]
  const drafts = [...editor.draftsFrom(loaded), { ...editor.newDraft(), note: 'no amount yet' }, { ...editor.newDraft(), amount: '-4' }]
  drafts[0] = { ...drafts[0], amount: 'abc' }
  assert.deepEqual(drafts.map(editor.draftError), ['Enter a valid amount, or 0 for a free ticket', 'Enter an amount', 'Enter a valid amount, or 0 for a free ticket'])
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

test('route: one call to save_show_costs with the session, the saved list back, never cached', async () => {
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

test('a ticket may be free and nothing else may; a fraction of a cent is not zero', async () => {
  const free = { ...editor.newDraft('ticket'), amount: '0' }
  assert.equal(editor.draftError(free), null)
  assert.deepEqual(editor.buildChanges([], [free]).changes.inserts, [{ category: 'ticket', amount_minor: 0, note: null }])
  assert.equal(editor.draftError({ ...free, category: 'merch' }), 'Enter a valid amount greater than zero')
  assert.equal(editor.draftError({ ...free, amount: '0.001' }), 'Enter a valid amount, or 0 for a free ticket')
  reset({ rpc: () => ({ data: [], error: null }) })
  assert.equal((await put({ ...validBatch, inserts: [{ category: 'ticket', amount_minor: 0, note: null }] })).status, 200)
})

test('route: signed-out, malformed and oversized sessions never reach the database', async () => {
  reset({ who: 'anonymous' })
  assert.equal((await put(validBatch)).status, 401)
  reset()
  for (const body of ['not json', {}, { ...validBatch, inserts: [{ category: 'merch', amount_minor: 0, note: null }] },
    { ...validBatch, updates: [{ id: COST_1, category: 'travel', amount_minor: 0, note: null }] }, { ...validBatch, inserts: [{ category: 'ticket', amount_minor: -1, note: null }] },
    { ...validBatch, inserts: [{ category: 'drinks', amount_minor: 100, note: null }] },
    { ...validBatch, updates: [{ id: 'nope', category: 'ticket', amount_minor: 100, note: null }] },
    { ...validBatch, inserts: [{ category: 'ticket', amount_minor: 1_000_000_001, note: null }] },
    { ...validBatch, inserts: Array(201).fill({ category: 'ticket', amount_minor: 100, note: null }) }]) {
    assert.equal((await put(body)).status, 400, JSON.stringify(body).slice(0, 80))
  }
  assert.equal((await put(validBatch, 'not-a-uuid')).status, 400)
  assert.deepEqual(globalThis.m19.rpcCalls, [])
})

test('route: a stale session is a 409 that asks for a reload; database refusals keep their meaning', async () => {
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

test('the privacy panel uses the agreed copy and keeps saving the same preference', () => {
  const ui = read('components/ExpenseVisibilitySettings.tsx')
  for (const text of ['Expense visibility', 'Your amounts stay hidden until you choose Reveal on a page.', 'Other members never see your expenses.']) {
    assert.ok(ui.includes(text), text)
  }
  assert.match(ui, /saved === 'shown' \? 'Your amounts are always shown to you, on every page that has them\.'/, 'the line adapts when Always shown is selected (FC-048, QA-017)')
  assert.match(ui, /\/api\/profile\/expense-visibility/)
  assert.match(read('components/settings/settings.css'), /\.settings-form-wide \{ max-width: 44rem; \}/)
})

test('UI: the expense list edits in one session with Save changes and Cancel, and leaving with changes is guarded', () => {
  const ui = read('components/ExpenseEditor.tsx')
  for (const text of ['Add expense', 'Edit expenses', 'Add another expense', 'Save changes', 'Cancel', 'Discard changes?', 'Reload expenses', 'Will be removed']) {
    assert.ok(ui.includes(text), text)
  }
  assert.match(ui, /useUnsavedGuard\(dirty\)/, 'links, signing out and closing the page ask first')
  assert.match(readFileSync(new URL('../../lib/hooks/use-unsaved-guard.ts', import.meta.url), 'utf8'), /beforeunload/)
  assert.match(ui, /method: 'PUT'/)
  assert.match(ui, /PrivateValue/, 'amounts stay behind the privacy preference')
  for (const file of ['components/spending/SpendingShowRow.tsx', 'components/ShowExpenses.tsx']) {
    assert.match(read(file), /<ExpenseList /, file)
    assert.doesNotMatch(read(file), /method: '(POST|PATCH|DELETE)'/, `${file} no longer saves expenses one at a time`)
  }
})
