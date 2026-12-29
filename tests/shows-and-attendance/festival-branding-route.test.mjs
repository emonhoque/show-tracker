// A festival's look (app/api/series/[id]/festival/branding): removing it when row-level security removes nothing for a member who is not an
// administrator is a refusal (DR-485 S3); a part left out is unchanged (MIG-145). Stubbed client; synthetic data.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ supabase: globalThis.client, user: { id: "me" } })',
  '@/lib/admin-session.server': `export const permissionSession = async (permission) => globalThis.may === permission ? { ok: true, supabase: globalThis.client } : { ok: false, response: new Response(null, { status: 403 }) }`,
}
registerHooks({ resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context) })
const { NextRequest } = await import('next/server.js')
const { PUT } = await import(new URL('app/api/series/[id]/festival/branding/route.ts', root).href)

const SERIES = '10000000-0000-4000-8000-000000000001'
globalThis.may = 'groups.manage'
/** A client whose delete removes `removed`, and after which `left` is still there. */
const client = (removed, left) => ({ from: () => ({
  delete: () => ({ eq: () => ({ select: async () => ({ data: removed, error: null }) }) }),
  select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: left, error: null }) }) }),
}) })
const clear = async (removed, left) => {
  globalThis.client = client(removed, left)
  const response = await PUT(new NextRequest(`http://localhost/api/series/${SERIES}/festival/branding`, { method: 'PUT', body: JSON.stringify({ accent: null }) }), { params: Promise.resolve({ id: SERIES }) })
  return response.status
}

test('a colour that stays is a refusal; one that goes, or was never set, is not', async () => {
  assert.equal(await clear([], { series_id: SERIES }), 403)
  assert.equal(await clear([{ series_id: SERIES }], null), 200)
  assert.equal(await clear([], null), 200)
})

/** A client that records writes; `row` is what the festival has now, `readError` a failure of that read. */
const recording = (row, { readError = null, updateError = null } = {}) => {
  const calls = []
  return { calls, from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: readError ? null : row, error: readError }) }) }),
    delete: () => { calls.push(['delete']); return { eq: () => ({ select: async () => ({ data: [{ series_id: SERIES }], error: null }) }) } },
    update: (values) => { calls.push(['update', values]); return { match: () => ({ select: async () => ({ data: updateError ? null : [{ series_id: SERIES }], error: updateError }) }) } },
    insert: async (values) => { calls.push(['insert', values]); return { error: null } },
  }) }
}
const put = async (client, body) => {
  globalThis.client = client
  const response = await PUT(new NextRequest(`http://localhost/api/series/${SERIES}/festival/branding`, { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ id: SERIES }) })
  return { status: response.status, body: await response.json() }
}
const TRUSTED = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/logo.png'

test('a part left out is unchanged: clearing the colour of a festival that has a logo keeps the row and the logo', async () => {
  const client = recording({ accent: '#2f9e6f', logo_url: TRUSTED, banner_url: null, stage_colors: {} })
  const { status, body } = await put(client, { accent: null })
  assert.equal(status, 200)
  assert.deepEqual(client.calls, [['update', { accent: null }]])
  assert.deepEqual(body, { accent: null, logo_url: TRUSTED, banner_url: null, stage_colors: {} })
})

test('stage colours and pictures are saved alone, normalised; removing the last part removes the row', async () => {
  const client = recording({ accent: null, logo_url: null, banner_url: null, stage_colors: {} })
  const saved = await put(client, { logo_url: TRUSTED, stage_colors: { ' Main ': '#E03E52' } })
  assert.equal(saved.status, 200)
  assert.deepEqual(client.calls, [['update', { logo_url: TRUSTED, stage_colors: { Main: '#e03e52' } }]])
  const last = recording({ accent: null, logo_url: TRUSTED, banner_url: null, stage_colors: { Main: '#e03e52' } })
  assert.equal((await put(last, { logo_url: null, stage_colors: {} })).status, 200)
  assert.deepEqual(last.calls, [['delete']])
})

test('an untrusted picture is refused before anything is read or written', async () => {
  const client = recording(null)
  assert.equal((await put(client, { banner_url: 'https://example.com/b.png' })).status, 400)
  assert.deepEqual(client.calls, [])
})

test('a database without MIG-145 still saves the accent, and says logos and stage colours are not there yet', async () => {
  const unknownColumn = { code: '42703', message: 'column festival_branding.logo_url does not exist' }
  const accent = recording(null, { readError: unknownColumn })
  const saved = await put(accent, { accent: '#2F9E6F' })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body, { accent: '#2f9e6f' })
  assert.deepEqual(accent.calls, [['update', { accent: '#2f9e6f' }]])
  const later = recording(null, { readError: unknownColumn })
  assert.equal((await put(later, { stage_colors: { Main: '#123456' } })).status, 503)
  assert.deepEqual(later.calls, [])
})
