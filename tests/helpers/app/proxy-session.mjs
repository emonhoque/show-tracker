// Runs the application proxy against a stubbed Supabase session: who is signed in, what their profile holds, and which cookies
// the request carries. Importing this file registers the module hooks, so import it before the application modules under test.
import { registerHooks } from 'node:module'
import './load-app-typescript.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixturefixturefixture'
process.env.SUPABASE_URL = 'http://localhost:54321'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_fixturefixturefixturefixture'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@supabase/ssr') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const createServerClient = (...args) => globalThis.proxyTest.createClient(...args)') }
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const registry = await import('../../../lib/theme-registry.ts')
const { updateSession } = await import('../../../lib/supabase/proxy.ts')
const { NextRequest } = await import('next/server')

export const alice = '30000000-0000-4000-8000-0000000000a1'
export const bob = '30000000-0000-4000-8000-0000000000b2'
export const cookieName = registry.appearanceCookieName

// --- The proxy keeps the cookie consistent with the session -----------------------------

/** Runs the real `updateSession` with a fake Supabase client. */
// `username`: 'cookie' sends the onboarding marker for the session member (the gate is then skipped, as for
// any member who already chose a username); a string or null is what profiles.username holds when the gate reads it.
// `tokenSetup`: the token's profile_setup_complete flag; `setup`: the current user record's (B-63); `userError` fails
// that read. `getUserCalls` counts the user-record reads.
export async function proxy({ path = '/shows', method = 'GET', userId = null, cookie = null, profile = { theme_id: 'crimson', appearance_mode: 'dark' }, profileError = null, refresh = false, sessionCookie = false, username = 'cookie', usernameError = null, tokenSetup = true, setup = true, userError = null }) {
  const queries = []
  let getUserCalls = 0
  globalThis.proxyTest = {
    createClient: (_url, _key, options) => ({
      auth: {
        getClaims: async () => {
          if (refresh) options.cookies.setAll([{ name: 'sb-refreshed', value: 'token', options: { path: '/' } }], { 'Cache-Control': 'private, no-store' })
          return { data: userId ? { claims: { sub: userId, amr: [{ method: 'password', timestamp: 1 }], user_metadata: tokenSetup ? { profile_setup_complete: true } : {} } } : null }
        },
        getUser: async () => {
          getUserCalls += 1
          if (userError) return { data: { user: null }, error: userError }
          return { data: { user: { id: userId, user_metadata: setup ? { profile_setup_complete: true } : {} } }, error: null }
        },
      },
      from: (table) => ({ select: (columns) => ({ eq: (column, value) => {
        queries.push([table, columns, column, value])
        if (columns === 'username') return { maybeSingle: async () => ({ data: usernameError ? null : { username }, error: usernameError }) }
        return { maybeSingle: async () => ({ data: profileError ? null : profile, error: profileError }) }
      } }) }),
    }),
  }
  const headers = new Headers()
  if (cookie) headers.set('cookie', `${cookieName}=${encodeURIComponent(cookie)}`)
  if (sessionCookie) headers.append('cookie', 'sb-session=abc')
  if (userId && username === 'cookie') headers.append('cookie', `st-username=v2:${userId}`)
  const response = await updateSession(new NextRequest('http://localhost' + path, { headers, method }))
  const set = response.headers.getSetCookie().map((c) => decodeURIComponent(c))
  return {
    response, queries, getUserCalls,
    appearanceSet: set.find((c) => c.startsWith(cookieName + '=')),
    forwarded: decodeURIComponent(response.headers.get('x-middleware-request-cookie') ?? ''),
    set,
  }
}
export const aliceCrimson = `v1:${alice}:crimson:dark`
