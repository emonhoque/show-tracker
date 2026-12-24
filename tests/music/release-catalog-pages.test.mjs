// FT-0298: the Music page reads the catalogue page by page; after the first, the pages are fetched together. Pages are 500 releases (perf pass 2026-12-19).
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
registerHooks({
  resolve(specifier, context, nextResolve) {
    const base = specifier.startsWith('@/') ? new URL(specifier.slice(2), root) : specifier.startsWith('.') && context.parentURL ? new URL(specifier, context.parentURL) : null
    if (base) {
      const url = new URL(`${base.href}.ts`)
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})
const { readReleaseCatalog } = await import('../../lib/release-catalog.ts')

/** A catalogue of `total` releases served `limit` at a time; records the pages asked for and how many were open at once. */
function serve(t, total, { status = {}, grow = 0 } = {}) {
  const seen = { pages: [], open: 0, most: 0 }
  let releases = Array.from({ length: total }, (_, index) => ({ id: `r${index}` }))
  t.mock.method(globalThis, 'fetch', async (input) => {
    const params = new URL(input, 'http://localhost').searchParams
    const page = Number(params.get('page')), limit = Number(params.get('limit'))
    seen.pages.push(page)
    seen.most = Math.max(seen.most, ++seen.open)
    await new Promise((resolve) => setTimeout(resolve, 5))
    seen.open--
    if (status[page]) return new Response('', { status: status[page] })
    const totalPages = Math.ceil(releases.length / limit)
    const body = { releases: releases.slice((page - 1) * limit, page * limit), pagination: { totalPages, hasNext: page < totalPages } }
    if (page === 1 && grow) releases = [...releases, ...Array.from({ length: grow }, (_, index) => ({ id: `new${index}` }))]
    return Response.json(body)
  })
  return seen
}
const read = () => readReleaseCatalog({ days: 30, weeks: 0 }, new AbortController().signal)

test('every page is read once, several at a time, and the releases keep the server order', async (t) => {
  const seen = serve(t, 3250)
  const result = await read()
  assert.deepEqual(result.releases.map((release) => release.id), Array.from({ length: 3250 }, (_, index) => `r${index}`))
  assert.deepEqual([...seen.pages].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(seen.most, 4)
})

test('one page, or none, is a single request', async (t) => {
  const seen = serve(t, 0)
  assert.deepEqual(await read(), { releases: [], unavailable: false, changed: true })
  assert.deepEqual(seen.pages, [1])
})

test('a page added while reading is still read', async (t) => {
  serve(t, 1000, { grow: 5 })
  assert.equal((await read()).releases.length, 1005)
})

test('a later page that is unavailable or fails is reported like the first', async (t) => {
  serve(t, 1250, { status: { 3: 503 } })
  assert.deepEqual(await read(), { releases: [], unavailable: true, changed: true })
  t.mock.restoreAll()
  serve(t, 1250, { status: { 2: 500 } })
  await assert.rejects(read(), /Could not load releases/)
})
