// The Merch page works on the whole collection, not only the newest page of it (DR-503).
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { wholeMerchCollection } = await import('../../lib/merch-collection.ts')
const items = Array.from({ length: 230 }, (_, i) => ({ id: `item-${i}` }))
const answer = (page, limit) => ({ items: items.slice((page - 1) * limit, page * limit), pagination: { hasNext: page * limit < items.length } })

test('every page is read when the first answer is not the whole collection', async () => {
  const asked = []
  const request = async (url) => { asked.push(url); const query = new URL(url, 'http://x').searchParams; return Response.json(answer(Number(query.get('page')), Number(query.get('limit')))) }
  assert.deepEqual(await wholeMerchCollection(answer(1, 50), request), items)
  assert.deepEqual(asked, ['/api/merch?limit=100&page=1', '/api/merch?limit=100&page=2', '/api/merch?limit=100&page=3'])
})

test('a collection that fits one answer costs no further request, and a failed page is an error, not a shorter list', async () => {
  const none = async () => { throw new Error('asked') }
  assert.deepEqual(await wholeMerchCollection({ items: items.slice(0, 3), pagination: { hasNext: false } }, none), items.slice(0, 3))
  await assert.rejects(wholeMerchCollection(answer(1, 50), async () => new Response('', { status: 500 })), /could not be loaded/)
})
