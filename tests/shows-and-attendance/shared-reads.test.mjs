// WS-P: the lineup and artist-selection reads Home needs twice (its totals and its goals) run once per request. The memo is keyed
// on the request's own client, so a second client (another request) reads again. All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve(specifier, context, next) { const stubbed = stubResolution({ 'server-only': '' }, specifier); return stubbed ?? next(specifier, context) } })
const { sharedLineups, sharedOverrides } = await import(new URL('../../lib/statistics-read.ts', import.meta.url).href)

function client(calls) {
  const page = (rows) => ({ order() { return this }, range() { return Promise.resolve({ data: rows, count: rows.length, error: null }) } })
  return {
    from(table) { return { select() { return { in() { calls.push(table); return page([{ id: 'l1', show_id: 's1', slot: 1 }]) } } } } },
    rpc(name) { calls.push(name); return page([{ show_id: 's1', user_id: 'u1', entry_ids: ['e1'] }]) },
  }
}

test('the same shows are read once per request, whatever their order', async () => {
  const calls = []
  const db = client(calls)
  const [a, b] = await Promise.all([sharedLineups(db, ['s2', 's1']), sharedLineups(db, ['s1', 's2', 's1'])])
  assert.equal(a, b)
  await sharedOverrides(db, ['s1', 's2'])
  await sharedOverrides(db, ['s2', 's1'])
  assert.deepEqual(calls, ['show_lineup', 'attendance_overrides'])
})

test('other shows, and another request, read again', async () => {
  const calls = []
  const db = client(calls)
  await sharedLineups(db, ['s1'])
  await sharedLineups(db, ['s1', 's3'])
  await sharedLineups(client(calls), ['s1'])
  assert.equal(calls.length, 3)
})

test('a failed read is not kept', async () => {
  let fail = true
  const calls = []
  const db = { from() { return { select() { return { in() { calls.push(1); return { order() { return this }, range() { return Promise.resolve(fail ? { data: null, count: null, error: new Error('x') } : { data: [], count: 0, error: null }) } } } } } } } }
  await assert.rejects(sharedLineups(db, ['s1']))
  fail = false
  assert.deepEqual(await sharedLineups(db, ['s1']), [])
  assert.equal(calls.length, 2)
})
