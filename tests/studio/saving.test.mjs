// Studio: a change is sent by itself, survives a lost connection and a lost answer, and never writes over another window's version unasked.
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { StudioError } = await import('../../lib/studio/client.ts')
const { StudioStore } = await import('../../lib/studio/store.ts')
const { newFestival } = await import('../../lib/studio/festival.ts')

const festival = (id, name, revision = 0) => ({ id, kind: 'festival', revision, createdAt: '2026-01-01T00:00:00Z', document: { ...newFestival(), name } })
const stub = (id, showId, note = '', revision = 0) => ({ id, kind: 'stub', showId, revision, createdAt: '2026-01-01T00:00:00Z', facts: { showName: 'As this page knew it', day: '2026-01-01', no: 1 }, posterUrl: null,
  document: { format: 1, design: 'club', color: 0, note, printed: ['#111111', '#eeeeee', '#ff0000', '#222222'] } })
/** What the server prints on a stub, which is not always what an open page knew. */
const printed = { facts: { showName: 'As the server knows it', day: '2026-01-01', no: 2 }, posterUrl: '/p.webp' }
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }

/** A server that keeps what it is told and can be made to fail. */
function server(first = []) {
  const kept = new Map(first.map((one) => [one.id, { ...one, lastSave: 'before' }])), log = [], fail = [], asked = { times: 0 }
  return {
    kept, log, fail, asked,
    api: {
      studio: async () => {
        asked.times += 1
        const all = [...kept.values()].map((one) => { const copy = structuredClone(one); delete copy.lastSave; return copy })
        return { shows: [], stubs: all.filter(({ kind }) => kind === 'stub'), wanted: [], festivals: all.filter(({ kind }) => kind === 'festival') }
      },
      async keep({ saveId, id, baseRevision, document, kind, showId }) {
        log.push(document.name ?? `${id} ${document.note}`)
        const next = fail.shift(), here = kept.get(id)
        if (next && !next.after) throw new StudioError(next.code)
        if (here?.lastSave !== saveId) {
          if ((here?.revision ?? 0) !== baseRevision) throw new StudioError('revision', { revision: here?.revision, lastSave: here?.lastSave })
          if (kind === 'stub' && !here && [...kept.values()].some((one) => one.showId === showId)) throw new StudioError('exists')
          kept.set(id, { ...(kind === 'stub' ? { ...stub(id, showId, document.note, baseRevision + 1), ...printed } : festival(id, document.name, baseRevision + 1)), lastSave: saveId })
        }
        if (next) throw new StudioError(next.code)
        return { revision: kept.get(id).revision, ...(kind === 'stub' && !baseRevision && { stub: printed }) }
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

test('a torn stub has what the server printed on it, and a note on it later changes nothing else', async () => {
  const { store, wait } = await open()
  store.put(stub('t', 's1'), true)
  await wait(0)
  assert.deepEqual([store.find('t').facts, store.find('t').posterUrl, store.find('t').revision], [printed.facts, printed.posterUrl, 1])
  store.put({ ...store.find('t'), document: { ...store.find('t').document, note: 'Row C' } })
  await wait(900)
  assert.deepEqual([store.find('t').facts, store.find('t').document.note, store.find('t').revision], [printed.facts, 'Row C', 2])
})

test('a ticket torn again right after its stub was deleted waits until the old stub is gone', async () => {
  const { store, log, kept, wait } = await open([stub('old', 's1', '', 1)])
  store.remove('old', 5000, assert.fail)
  store.put(stub('new', 's1', 'again'), true)
  await wait(0)
  assert.deepEqual([log, [...kept.keys()], store.savingOf('new').state], [['remove old', 'new again'], ['new'], 'saved'])
})

test('what is here is asked for again after a while, after something elsewhere changed, and not on every page', async () => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 })
  const { store, asked, kept } = await open([festival('f', 'First', 1)])
  await store.load()
  assert.equal(asked.times, 1)
  kept.set('g', { ...festival('g', 'From the phone', 1), lastSave: 'phone' })
  mock.timers.tick(5 * 60_000)
  await store.load()
  assert.deepEqual([asked.times, store.find('g').document.name], [2, 'From the phone'])
  store.outdate()
  await store.load()
  assert.equal(asked.times, 3)
})

test('an answer asked for before a change does not undo the change, nor bring back what was deleted meanwhile', async () => {
  const { store, api, wait } = await open([festival('f', 'First', 1), festival('g', 'Second', 1)])
  const early = await api.studio()
  let answer
  api.studio = () => new Promise((resolve) => { answer = resolve })
  const loading = store.load(true)
  store.put({ ...store.find('f'), document: { ...newFestival(), name: 'Changed' } })
  store.remove('g', 0, assert.fail)
  await wait(0)
  await wait(900)
  answer(early)
  await loading
  assert.deepEqual([store.find('f').document.name, store.find('g'), store.savingOf('f').state], ['Changed', undefined, 'saved'])
})

test('when the member signs out nothing of theirs stays, and nothing more is sent or taken in', async () => {
  const { store, log, wait } = await open([festival('f', 'First', 1)])
  store.put({ ...store.find('f'), document: { ...newFestival(), name: 'Changed' } })
  const loading = store.load(true)
  store.leave()
  await loading
  await wait(60_000)
  assert.deepEqual([store.read(), log.length], [null, 0])
})

test('a tear is undone at once: the ticket is whole with everything it had, and can be torn again', async () => {
  const { store, log, kept, wait } = await open()
  store.put(stub('t', 's1', 'Row C'), true)
  await wait(0)
  store.untear('t', assert.fail)
  assert.deepEqual([store.find('t'), store.untornShow('t'), store.wholeAs('s1')], [undefined, 's1', { format: 1, design: 'club', color: 0, note: 'Row C' }])
  store.put(stub('u', 's1', 'again'), true)
  await wait(0)
  await wait(0)
  assert.deepEqual([log, [...kept.keys()], store.savingOf('u').state], [['t Row C', 'remove t', 'u again'], ['u'], 'saved'])
})

test('a tear undone while its save is on the way, or after its answer got lost, leaves nothing on the server', async () => {
  for (const lost of [false, true]) {
    const { store, api, fail, kept, wait } = await open(), keep = api.keep
    if (lost) fail.push({ code: 'offline', after: true })
    let arrive
    api.keep = async (request) => { await new Promise((resolve) => { arrive = resolve }); return keep(request) }
    store.put(stub('t', 's1'), true)
    await wait(0)
    store.untear('t', assert.fail)
    await wait(0)
    arrive()
    await settle(); await settle()
    assert.deepEqual([[...kept.keys()], store.find('t'), store.untornShow('t')], [[], undefined, 's1'], `answer lost: ${lost}`)
  }
})

test('a tear that could not be undone leaves the stub as it was, saved or still to be saved', async () => {
  for (const saved of [true, false]) {
    const { store, api, fail, kept, wait } = await open(), said = [], { remove } = api
    if (!saved) fail.push({ code: 'offline', after: true })
    store.put(stub('t', 's1', 'Row C'), true)
    await wait(0)
    api.remove = async () => { throw new StudioError('offline') }
    store.untear('t', (why) => said.push(why))
    await wait(0); await settle()
    assert.deepEqual([said, store.find('t').document.note, store.untornShow('t')], [['offline'], 'Row C', undefined])
    api.remove = remove
    await wait(900)
    assert.deepEqual([store.savingOf('t').state, store.find('t').revision, kept.size], ['saved', 1, 1])
  }
})

test('an answer from before the tear was undone does not bring the stub back', async () => {
  const { store, api, wait } = await open()
  store.put(stub('t', 's1'), true)
  await wait(0)
  const early = await api.studio()
  store.untear('t', assert.fail)
  await wait(0); await settle()
  store.stock(early)
  assert.equal(store.find('t'), undefined)
})
