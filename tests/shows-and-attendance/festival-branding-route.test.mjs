// Removing a festival's colour (app/api/series/[id]/festival/branding): row-level security removes nothing for a member who is not an
// administrator and reports no error, so the route says so instead of answering 200 (DR-485 S3). Stubbed client; synthetic data.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ supabase: globalThis.client, user: { id: "me" } })',
}
registerHooks({ resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context) })
const { NextRequest } = await import('next/server.js')
const { PUT } = await import(new URL('app/api/series/[id]/festival/branding/route.ts', root).href)

const SERIES = '10000000-0000-4000-8000-000000000001'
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
