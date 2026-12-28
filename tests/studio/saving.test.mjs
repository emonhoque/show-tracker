// Studio: a change is sent by itself, survives a lost connection and a lost answer, and never writes over another window's version unasked.
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { StudioError } = await import('../../lib/studio/client.ts')
const { StudioStore } = await import('../../lib/studio/store.ts')
const { newFestival } = await import('../../lib/studio/festival.ts')

const festival = (id, name, revision = 0) => ({ id, kind: 'festival', revision, createdAt: '2026-01-01T00:00:00Z', document: { ...newFestival(), name } })
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }

/** A server that keeps what it is told and can be made to fail. */
function server(first = []) {
  const kept = new Map(first.map((one) => [one.id, { ...one, lastSave: 'before' }])), log = [], fail = []
  return {
    kept, log, fail,
    api: {
      studio: async () => ({ shows: [], stubs: [], wanted: [], festivals: [...kept.values()].map((one) => { const copy = structuredClone(one); delete copy.lastSave; return copy }) }),
      async keep({ saveId, id, baseRevision, document }) {
        log.push(document.name)
        const next = fail.shift(), here = kept.get(id)
        if (next && !next.after) throw new StudioError(next.code)
        if (here?.lastSave !== saveId) {
          if ((here?.revision ?? 0) !== baseRevision) throw new StudioError('revision', { revision: here?.revision, lastSave: here?.lastSave })
          kept.set(id, { ...festival(id, document.name, baseRevision + 1), lastSave: saveId })
        }
        if (next) throw new StudioError(next.code)
        return { revision: kept.get(id).revision }
      },
      async remove(id) { log.push(`remove ${id}`); if (!kept.delete(id)) throw new StudioError('not_found') },
      artists: async () => [],
    },
  }
}
async function open(first) {
  const back = server(first), store = new StudioStore(back.api, (() => { let n = 0; return () => `save-${++n}` })())
  await store.load()
  return { ...back, store, wait: async (ms) => { mock.timers.tick(ms); await settle() } }
}
test.beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
test.afterEach(() => mock.timers.reset())

test('several quick changes are one save, and the state says when it is done', async () => {
  const { store, log, wait } = await open()
  for (const name of ['S', 'Sm', 'Small']) { store.put(festival('f', name)); await wait(200) }
  assert.deepEqual([log, store.savingOf('f').state, store.unsaved()], [[], 'waiting', true])
  await wait(900)
  assert.deepEqual([log, store.savingOf('f').state, store.unsaved(), store.find('f').revision], [['Small'], 'saved', false, 1])
})

test('without a connection the change waits here and is sent again by itself', async () => {
  const { store, fail, log, kept, wait } = await open()
  fail.push({ code: 'offline' })
  store.put(festival('f', 'Small'))
  await wait(900)
  assert.deepEqual([store.savingOf('f').state, kept.size, store.find('f').document.name], ['waiting', 0, 'Small'])
  await wait(15_000)
  assert.deepEqual([store.savingOf('f').state, log.length, kept.get('f').revision], ['saved', 2, 1])
})

test('a save whose answer got lost is neither carried out twice nor taken for somebody else’s, also after another change', async () => {
  const { store, fail, kept, wait } = await open()
  fail.push({ code: 'offline', after: true })
  store.put(festival('f', 'Small'))
  await wait(900)
  await wait(15_000)
  assert.deepEqual([store.savingOf('f').state, kept.get('f').revision], ['saved', 1])
  fail.push({ code: 'offline', after: true })
  store.put({ ...store.find('f'), document: { ...newFestival(), name: 'Smaller' } })
  await wait(900)
  store.put({ ...store.find('f'), document: { ...newFestival(), name: 'Smallest' } })
  await wait(900)
  assert.deepEqual([store.savingOf('f').state, kept.get('f').document.name, kept.get('f').revision], ['saved', 'Smallest', 3])
})

test('another window’s version is not written over until the member says so', async () => {
  for (const mine of [true, false]) {
    const { store, kept, wait } = await open([festival('f', 'First', 1)])
    kept.set('f', { ...festival('f', 'From the phone', 2), lastSave: 'phone' })
    store.put({ ...store.find('f'), document: { ...newFestival(), name: 'From the desk' } })
    await wait(900)
    assert.deepEqual([store.savingOf('f').state, kept.get('f').document.name], ['changed', 'From the phone'])
    await store.decide('f', mine)
    await wait(900)
    assert.deepEqual([store.savingOf('f').state, kept.get('f').document.name, store.find('f').document.name], ['saved', ...(mine ? ['From the desk', 'From the desk'] : ['From the phone', 'From the phone'])])
  }
})

test('a refusal that would come again is said once and not repeated', async () => {
  const { store, fail, log, wait } = await open()
  fail.push({ code: 'full' })
  store.put(festival('f', 'Small'))
  await wait(900)
  await wait(60_000)
  assert.deepEqual([store.savingOf('f'), log.length], [{ state: 'refused', why: 'full' }, 1])
})

test('Undo brings a deleted creation back without the server; otherwise it goes after a moment, or when the page closes', async () => {
  const { store, log, kept, wait } = await open([festival('f', 'First', 1), festival('g', 'Second', 1), festival('h', 'Third', 1)])
  const undo = store.remove('f', 5000, assert.fail)
  assert.equal(store.find('f'), undefined)
  undo()
  await wait(6000)
  assert.deepEqual([store.find('f').document.name, log], ['First', []])
  store.remove('g', 5000, assert.fail)
  await wait(5000)
  store.remove('h', 5000, assert.fail)
  store.end()
  await settle()
  assert.deepEqual([[...kept.keys()], log], [['f'], ['remove g', 'remove h']])
})

test('a creation that could not be deleted is there again', async () => {
  const { store, api, wait } = await open([festival('f', 'First', 1)])
  api.remove = async () => { throw new StudioError('offline') }
  const said = []
  store.remove('f', 5000, (why) => said.push(why))
  await wait(5000)
  assert.deepEqual([said, store.find('f').document.name], [['offline'], 'First'])
})
