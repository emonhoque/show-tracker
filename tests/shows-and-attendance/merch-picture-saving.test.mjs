// DR-520: editing a merch item never loses its pictures and never saves half of a refused change. The real routes over an in-memory
// store that can refuse a chosen operation. No network, no database.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    const source = {
      'server-only': '',
      '@/lib/feature-gate.server': 'export const whileOn = (_feature, handler) => handler',
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.merchTest; export const createSupabaseServerClient = async () => globalThis.merchTest.supabase; export const readAsMember = async (read) => read(globalThis.merchTest)',
      '@/lib/supabase/member-get': 'export const memberGet = (read) => (...args) => read(globalThis.merchTest, ...args)',
    }[specifier]
    if (source !== undefined) return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` }
    if (specifier.startsWith('@/')) return next(new URL(specifier.slice(2) + '.ts', root).href, context)
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const item = await import('../../app/api/merch/[id]/route.ts')
const list = await import('../../app/api/merch/route.ts')

const ITEM = '10000000-0000-4000-8000-000000000001', MEMBER = '10000000-0000-4000-8000-000000000002'
const A = 'https://store.example/a.jpg', B = 'https://store.example/b.jpg', C = 'https://store.example/c.jpg'

/** The two tables. `refuse` names the operations that fail, as "table operation". */
function store({ pictures = [A, B], refuse = [], items = [{ id: ITEM, user_id: MEMBER, name: 'Old name', show_id: null, artist_id: null }] } = {}) {
  let next = 100
  const tables = { merch_items: items, merch_item_images: pictures.map((image_url, at) => ({ id: `p${at}`, merch_item_id: ITEM, image_url, display_order: at })) }
  const writes = []
  const from = (table) => {
    const filters = []; let operation = 'select', values, order, single = false
    const run = () => {
      if (operation !== 'select') writes.push(`${table} ${operation}`)
      if (refuse.includes(`${table} ${operation}`)) return { data: null, error: { message: 'refused' }, count: null }
      const hit = (row) => filters.every((matches) => matches(row))
      if (operation === 'insert') tables[table].push(...values.map((row) => ({ id: `p${next++}`, ...row })))
      if (operation === 'update') tables[table].filter(hit).forEach((row) => Object.assign(row, values))
      if (operation === 'delete') tables[table] = tables[table].filter((row) => !hit(row))
      const rows = tables[table].filter(hit).map((row) => ({ ...row })).sort((a, b) => order ? a[order] - b[order] : 0)
      return { data: single ? rows[0] ?? null : rows, error: null, count: rows.length }
    }
    const chain = {
      select: () => chain, range: () => chain,
      order: (column) => { if (column === 'display_order') order = column; return chain },
      eq: (column, value) => { filters.push((row) => row[column] === value); return chain },
      in: (column, wanted) => { filters.push((row) => wanted.includes(row[column])); return chain },
      insert: (rows) => { operation = 'insert'; values = rows; return chain },
      update: (row) => { operation = 'update'; values = row; return chain },
      delete: () => { operation = 'delete'; return chain },
      single: () => { single = true; return chain }, maybeSingle: () => { single = true; return chain },
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    }
    return chain
  }
  globalThis.merchTest = { supabase: { from }, user: { id: MEMBER } }
  return { writes, name: () => tables.merch_items[0]?.name, pictures: () => tables.merch_item_images.map((row) => row.image_url) }
}
const params = { params: Promise.resolve({ id: ITEM }) }
const save = async (image_urls) => {
  const response = await item.PUT(new Request(`http://localhost/api/merch/${ITEM}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ artist_name: 'Sample Act', name: 'New name', category: 'shirt', quantity: 1, image_urls }),
  }), params)
  return { status: response.status, error: (await response.json()).error }
}
const quiet = (t) => t.mock.method(console, 'error', () => {})

test('a refused picture address changes nothing', async () => {
  for (const pictures of [[A, 'javascript:alert(1)'], [A, '/not/yours.png'], [A, ''], [A, 7], [A, null], [A, A, A, B, B, B]]) {
    const db = store()
    assert.equal((await save(pictures)).status, 400, JSON.stringify(pictures))
    assert.deepEqual([db.writes, db.name(), db.pictures()], [[], 'Old name', [A, B]], JSON.stringify(pictures))
  }
})

test('pictures the item already has stay accepted, and are not written again when nothing about them changed', async () => {
  const db = store({ pictures: ['/demo-art/shirt.webp', A] })
  assert.equal((await save(['/demo-art/shirt.webp', A])).status, 200)
  assert.deepEqual([db.writes, db.name(), db.pictures()], [['merch_items update'], 'New name', ['/demo-art/shirt.webp', A]])
  assert.equal((await save(undefined)).status, 200)
  assert.deepEqual(db.pictures(), ['/demo-art/shirt.webp', A], 'without a list the pictures are left alone')
})

test('adding, removing, changing the order and removing all', async () => {
  for (const wanted of [[A, B, C], [B], [B, A], []]) {
    const db = store()
    assert.equal((await save(wanted)).status, 200)
    assert.deepEqual(db.pictures(), wanted)
  }
})

test('a failed write keeps the old pictures and says so; saving again puts it right', async (t) => {
  quiet(t)
  const refuse = ['merch_item_images insert'], db = store({ refuse })
  const failed = await save([C])
  assert.equal(failed.status, 500); assert.match(failed.error, /details were saved, but not the change to your pictures/)
  assert.deepEqual(db.pictures(), [A, B])
  refuse.pop()
  assert.equal((await save([C])).status, 200); assert.deepEqual(db.pictures(), [C])
})

test('old pictures that could not be removed are said, and saving again removes them', async (t) => {
  quiet(t)
  const refuse = ['merch_item_images delete'], db = store({ refuse })
  const failed = await save([C])
  assert.equal(failed.status, 500); assert.match(failed.error, /old pictures could not be removed/)
  assert.deepEqual(db.pictures(), [A, B, C])
  refuse.pop()
  assert.equal((await save([C])).status, 200); assert.deepEqual(db.pictures(), [C])
})

test('pictures that cannot be read are an error everywhere, never an item without pictures', async (t) => {
  quiet(t)
  const db = store({ refuse: ['merch_item_images select'] })
  assert.equal((await save([])).status, 500)
  assert.deepEqual([db.writes, db.pictures()], [[], [A, B]], 'the edit stops before the first write')
  assert.equal((await item.GET(new Request('http://localhost/api/merch/x'), params)).status, 500)
  const { NextRequest } = await import('next/server.js')
  assert.equal((await list.GET(new NextRequest('http://localhost/api/merch'))).status, 500)
})

test("somebody else's item, or one that is gone, is a 404 and gets no pictures", async () => {
  const db = store({ items: [], pictures: [] })
  assert.equal((await save([C])).status, 404)
  assert.deepEqual(db.pictures(), [])
})
