// Stubs shared by the Show, Venue and Release Management and integrations tests: administrator access, the Supabase clients and
// configuration values. Tests set the fixture through globalThis.m22. Importing this file registers the module hooks, so
// import it before the application modules under test.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { stubResolution } from './tsx-loader.mjs'
import './load-app-typescript.mjs'

export const root = new URL('../../../', import.meta.url)
export const ADMIN = '0d220000-0000-4000-8000-000000000001'
export const V1 = '0d220000-0000-4000-8000-0000000000a1'
export const V2 = '0d220000-0000-4000-8000-0000000000a2'
process.env.CRON_SECRET = 'maint22-test-cron-value'
process.env.DISCORD_BOT_API_URL = 'https://maint22-discord.invalid/hook-value'
delete process.env.VERCEL_ENV

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m22 = { who: 'admin', rpcCalls: [], tables: {}, rpc: null }
export const t = () => globalThis.m22
const stubs = {
  'server-only': '',
  '@/lib/admin': `import { getAuthenticatedUser } from '@/lib/supabase/server'
  // requireAdmin hands back the session it checked (adminSession reuses it); here, the fixture session.
  export async function requireAdmin() {
    const t = globalThis.m22
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}', supabase: (await getAuthenticatedUser()).supabase }
  }
  // Whoever holds the permission in the fixture passes too (V2.3.6), on the same fixture session.
  export async function requirePermission(permission) {
    const t = globalThis.m22, held = t.permissions ?? [], who = t.who
    if ([permission].flat().some((one) => held.includes(one))) t.who = 'admin'
    const gate = await requireAdmin()
    t.who = who
    return gate.ok ? { ...gate, access: { administrator: !held.length, permissions: held } } : gate
  }`,
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m22
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m22Client() }
  }`,
  '@/lib/supabase/admin': `export function createSupabaseAdminClient() { throw new Error('no service role in these routes') }`,
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

/** A PostgREST builder over t().tables[table] (rows), and rpc through t().rpc. Records every call. */
globalThis.m22Client = () => ({
  from(table) {
    const rows = t().tables[table] ?? assert.fail(`unexpected table ${table}`)
    // 'missing' answers as PostgREST does for a table that does not exist yet (a migration not applied);
    // 'denied' answers as an authorization failure (which must never be swallowed by the missing-table fallback).
    const missing = rows === 'missing'
      ? { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }
      : rows === 'denied'
        ? { code: '42501', message: `permission denied for table ${table}` }
        : null
    const state = { filters: [], head: false, order: null, limit: Infinity, range: null }
    const matches = () => {
      let list = rows.filter((row) => state.filters.every((f) => f(row)))
      if (state.order) list = [...list].sort((a, b) => (String(a[state.order.column]) < String(b[state.order.column]) ? -1 : 1) * (state.order.ascending ? 1 : -1))
      if (state.range) return list.slice(state.range[0], state.range[1] + 1)
      return list.slice(0, state.limit)
    }
    const builder = {
      select(_columns, options) { state.head = Boolean(options?.head); state.counted = options?.count === 'exact'; return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      ilike(column, pattern) {
        const needle = pattern.replace(/^%|%$/g, '').replace(/\\(.)/g, '$1').toLowerCase()
        state.filters.push((row) => String(row[column] ?? '').toLowerCase().includes(needle)); return builder
      },
      not(column, op, value) { assert.equal(op, 'is'); assert.equal(value, null); state.filters.push((row) => row[column] !== null && row[column] !== undefined); return builder },
      is(column, value) { state.filters.push((row) => (row[column] ?? null) === value); return builder },
      overrideTypes() { return builder },
      gte(column, value) { state.filters.push((row) => String(row[column] ?? '') >= value); return builder },
      order(column, options) { state.order ??= { column, ascending: options?.ascending !== false }; return builder },
      range(from, to) { state.range = [from, to]; return builder },
      limit(n) { state.limit = n; return builder },
      async maybeSingle() { return { data: matches()[0] ?? null, error: null } },
      then(resolve, reject) {
        if (missing) return Promise.resolve({ data: null, error: missing }).then(resolve, reject)
        const list = matches()
        // An exact count covers every matching row, not only the page asked for.
        const count = state.counted ? rows.filter((row) => state.filters.every((f) => f(row))).length : null
        return Promise.resolve(state.head ? { data: null, count: list.length, error: null } : { data: list, count, error: null }).then(resolve, reject)
      },
    }
    return builder
  },
  async rpc(name, args) {
    t().rpcCalls.push([name, args])
    if (!t().rpc) throw new Error(`unexpected rpc ${name}`)
    return t().rpc(name, args)
  },
})
export const reset = (who = 'admin') => Object.assign(t(), { who, rpcCalls: [], tables: {}, rpc: null })
