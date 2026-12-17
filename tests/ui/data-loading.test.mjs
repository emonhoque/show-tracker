// The shared loading hook (useLoad) and response reader (readResponse), exercised through a small probe component in jsdom.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement, useCallback, useState } from 'react'
import { json, mount, root } from '../helpers/ui/route-harness.mjs'

const { readResponse } = await import(new URL('lib/read-response.ts', root).href)

/** A probe screen: `globalThis.probeRead(key, signal)` is its reader; the buttons drive `reload`, `setData` and a changed filter. */
const probe = async () => {
  const { useLoad } = await import(new URL('lib/hooks/use-load.ts', root).href)
  return {
    default: function Probe() {
      const [filter, setFilter] = useState('a')
      const read = useCallback((signal) => globalThis.probeRead(filter, signal), [filter])
      const { load, reload, setData } = useLoad(read)
      return createElement('div', null,
        createElement('p', { id: 'state' }, load.phase === 'ready' ? `ready:${load.data.join(',')}` : load.phase),
        createElement('button', { onClick: reload }, 'Reload'),
        createElement('button', { onClick: () => setData((current) => [...current, 'patched']) }, 'Patch'),
        createElement('button', { onClick: () => setFilter('b') }, 'Filter b'))
    },
  }
}
const state = (view) => view.container.querySelector('#state').textContent

/** A reader whose answers the test settles by hand, newest request last. */
function controlledReader() {
  const requests = []
  globalThis.probeRead = (filter, signal) => new Promise((resolve, reject) => {
    requests.push({ filter, signal, resolve, reject })
  })
  return requests
}
const answer = async (view, request, data) => { await act(async () => { request.resolve(data) }); await view.settle() }
const fail = async (view, request) => { await act(async () => { request.reject(new Error('down')) }); await view.settle() }

test('useLoad: loading, then the data; a failure is an error, and reload recovers from it', async (t) => {
  const requests = controlledReader()
  await mount(t, probe, {}, async (view) => {
    assert.equal(state(view), 'loading')
    assert.equal(requests.length, 1)
    assert.equal(requests[0].signal.aborted, false)
    await fail(view, requests[0])
    assert.equal(state(view), 'error')
    await view.click('Reload')
    assert.equal(state(view), 'loading', 'a retry after a failure shows loading again')
    assert.equal(requests.length, 2)
    await answer(view, requests[1], ['one'])
    assert.equal(state(view), 'ready:one')
  })
})

test('useLoad: reload keeps what is showing until the new answer; a failed refresh is an error; setData patches in place', async (t) => {
  const requests = controlledReader()
  await mount(t, probe, {}, async (view) => {
    await answer(view, requests[0], ['one'])
    await view.click('Patch')
    assert.equal(state(view), 'ready:one,patched')
    await view.click('Reload')
    assert.equal(state(view), 'ready:one,patched', 'the list stays while it is read again')
    await answer(view, requests[1], ['two'])
    assert.equal(state(view), 'ready:two')
    await view.click('Reload')
    await fail(view, requests[2])
    assert.equal(state(view), 'error')
    await view.click('Patch')
    assert.equal(state(view), 'error', 'there is nothing to patch after a failure')
  })
})

test('useLoad: a changed reader returns to loading, abandons the request in flight and ignores its late answer', async (t) => {
  const requests = controlledReader()
  await mount(t, probe, {}, async (view) => {
    await answer(view, requests[0], ['a-list'])
    await view.click('Reload')
    await view.click('Filter b')
    assert.equal(state(view), 'loading', 'the list for the old filter is not shown under the new one')
    assert.equal(requests[1].signal.aborted, true, 'the reload that was still in flight is abandoned')
    const filtered = requests.at(-1)
    assert.equal(filtered.filter, 'b')
    await answer(view, requests[1], ['late'])
    assert.equal(state(view), 'loading', 'a late answer for the old filter is dropped')
    await answer(view, filtered, ['b-list'])
    assert.equal(state(view), 'ready:b-list')
    await view.click('Patch')
    assert.equal(state(view), 'ready:b-list,patched')
  })
})

test('useLoad: an error that arrives after a newer request began is ignored, and unmounting aborts the request', async (t) => {
  const requests = controlledReader()
  await mount(t, probe, {}, async (view) => {
    await view.click('Filter b')
    await fail(view, requests[0])
    assert.equal(state(view), 'loading', 'the abandoned request cannot turn the screen into an error')
  })
  assert.equal(requests.at(-1).signal.aborted, true, 'leaving the screen aborts what is still being read')
})

test('readResponse: the body of a success, the route’s own message for a failure, else the fallback', async () => {
  assert.deepEqual(await readResponse(json({ items: [1] }), 'nope'), { items: [1] })
  assert.equal(await readResponse(new Response('', { status: 200 }), 'nope'), null, 'an empty success body is null, not an exception')
  await assert.rejects(readResponse(json({ error: 'Not allowed' }, 403), 'nope'), { message: 'Not allowed' })
  await assert.rejects(readResponse(json({}, 500), 'nope'), { message: 'nope' })
  await assert.rejects(readResponse(new Response('<html>', { status: 502 }), 'nope'), { message: 'nope' })
  await assert.rejects(readResponse(json({ error: { code: 1 } }, 400), 'nope'), { message: 'nope' }, 'only text becomes the message')
})
