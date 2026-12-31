// The records of accounts in their two stores (MIG-178): the real library against a stand-in of the private store, with a made-up database.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { startRecordStore } from '../helpers/storage/private-record-store.mjs'

registerHooks({ resolve: (specifier, context, next) => stubResolution({ 'server-only': '', 'next/server': 'export const after = (work) => work()' }, specifier) ?? next(specifier, context) })
const { compareAccountRecords, copyAccountRecords, lookAfterRecords, secondRecordStore } = await import('../../lib/accounts/records.server.ts')

const NAME = `suspension-${'a'.repeat(64)}-20270101T000000000001.json`, OLD = NAME.replace('000001.json', '000000.json')
let vercel, first, database, calls
before(async () => { vercel = await startRecordStore(); Object.assign(process.env, vercel.env) })
after(async () => { for (const name of Object.keys(vercel.env)) delete process.env[name]; await vercel.close() })
beforeEach(() => {
  vercel.files.clear(); vercel.down = false; process.env.ACCOUNT_RECORDS_BLOB_TOKEN = vercel.env.ACCOUNT_RECORDS_BLOB_TOKEN
  first = { files: new Map(), down: false }; calls = []
  database = { waiting: [{ name: NAME, record: { kind: 'suspension', state: 'suspended' } }], next: { due: false, compare: false }, ahead: 0 }
})
const no = { data: null, error: { message: 'no' } }, yes = (data = null) => ({ data, error: null })
const service = {
  storage: { from: () => ({
    upload: async (name, body) => (first.down ? no : (first.files.set(name, String(body)), yes())),
    list: async (_, { offset }) => (first.down ? no : yes([...first.files.keys()].slice(offset).map((name) => ({ name })))),
    remove: async (names) => { for (const name of names) first.files.delete(name); return yes() },
  }) },
  rpc: async (name, args) => {
    calls.push(name === 'account_records_failed' ? `${name} ${args.p_problem}` : name)
    if (name === 'account_records_to_write') return yes(database.waiting)
    if (name === 'account_record_written') { database.waiting = database.waiting.filter((one) => one.name !== args.p_name); return yes() }
    if (name === 'account_records_next') return yes(database.next)
    if (name !== 'compare_account_records') return yes()
    const has = (files) => files.includes(NAME), missing = has(args.p_supabase) && has(args.p_second) ? 0 : 1
    if (missing) database.waiting = [{ name: NAME, record: { kind: 'suspension', state: 'suspended' } }]
    const old = (files) => files.filter((file) => file === OLD)
    return yes({ ahead: database.ahead, missing, strange: 0, remove: { supabase: old(args.p_supabase), second: old(args.p_second) } })
  },
}

test('a record goes to both stores, private at the second, and only then counts as copied', async () => {
  assert.equal(await copyAccountRecords(service), 1)
  assert.deepEqual([[...first.files.keys()], [...vercel.files.keys()]], [[NAME], [NAME]])
  assert.equal(first.files.get(NAME), vercel.files.get(NAME))
  assert.equal(await copyAccountRecords(service), 0)
})

test('when one store does not answer the other still gets the record, nothing is noted as copied, and the next run finishes it', async () => {
  vercel.down = true
  await assert.rejects(copyAccountRecords(service), { problem: 'copying' })
  assert.deepEqual([first.files.size, vercel.files.size, calls.includes('account_record_written')], [1, 0, false])
  vercel.down = false; first.down = true
  await assert.rejects(copyAccountRecords(service), { problem: 'copying' })
  assert.equal(calls.includes('account_record_written'), false)
  first.down = false
  assert.equal(await copyAccountRecords(service), 1)
})

test('without a second store the first one is still filled, the database is told, and nobody is deleted', async () => {
  delete process.env.ACCOUNT_RECORDS_BLOB_TOKEN
  database.next = { due: true, compare: true }
  assert.equal(await lookAfterRecords(service, {}), false)
  assert.deepEqual([first.files.size, calls], [1, ['account_records_to_write', 'account_records_failed not_set_up']])
})

test('the store of the pictures, which is public, is never taken for the second store, nor is anything that is no token', () => {
  for (const token of [['vercel', 'blob', 'rw', 'dorosdstv5ifoevu', 'x1'].join('_'), 'something', '']) assert.equal(secondRecordStore(token), null)
})

test('a deletion may go on only when one is due and both stores agree', async () => {
  assert.equal(await lookAfterRecords(service, {}), false, 'nothing due')
  database.next = { due: false, compare: true }
  assert.equal(await lookAfterRecords(service, {}), false, 'the daily comparison')
  database.next = { due: true, compare: true }
  assert.equal(await lookAfterRecords(service, {}), true)
  database.ahead = 1
  const counts = {}
  assert.equal(await lookAfterRecords(service, counts), false, 'a store knows more than the database')
  assert.equal(counts.records_ahead, 1)
  database.ahead = 0; vercel.down = true
  await assert.rejects(lookAfterRecords(service, {}), { problem: 'comparing' })
  assert.equal(calls.at(-1), 'account_records_failed comparing')
})

test('a record that is missing in a store is written again, and an older version is taken away in both', async () => {
  await copyAccountRecords(service)
  vercel.files.clear(); vercel.files.set(OLD, '{}'); first.files.set(OLD, '{}')
  assert.deepEqual(await compareAccountRecords(service), { ahead: 0, rewritten: 1, strange: 0 })
  assert.deepEqual([[...first.files.keys()], [...vercel.files.keys()]], [[NAME], [NAME]])
})

test('a long list is read to its end', async () => {
  for (let i = 0; i < 2300; i++) vercel.files.set(`x${i}`, '{}')
  assert.equal((await secondRecordStore().names()).length, 2300)
})
