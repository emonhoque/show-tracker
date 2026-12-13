// Demo Mode only (TD-01b). The `fetch` given to every Supabase client in Demo Mode. It answers the Supabase Auth (GoTrue)
// and REST (PostgREST) requests supabase-js makes, in-process, for the current visitor only. Any other destination is
// refused: Demo Mode has no network path to Supabase or anywhere else.
//
// Auth: the demo accounts sign in only through the role selector (app/auth/demo); password, email link, OAuth, sign-up and
// recovery requests are refused. Sessions are HS256 tokens bound to the visitor's workspace (lib/demo/session.ts).
// REST: requests run as `anon`, `authenticated` (verified token) or `service_role` (the server's admin client), exactly the
// roles PostgREST would use, so RLS and grants decide as they do in production (lib/demo/engine.ts).
import { DEMO_PUBLISHABLE_KEY, DEMO_SECRET_KEY, DEMO_SUPABASE_URL } from '@/lib/supabase/project-guard'
import type { Journal } from './journal'
import { issueSession, userObject, verifyAccessToken, verifyRefreshToken, type UserRecord, type Workspace } from './session'
import type { DemoRestRequest, DemoRestResult } from './engine'

export interface DemoDatabase {
  executeRest(request: DemoRestRequest): Promise<DemoRestResult>
  readAuthUser(journal: Journal, userId: string): Promise<Record<string, unknown> | null>
  updateAuthUserMetadata(journal: Journal, userId: string, data: Record<string, unknown>): Promise<{ journal: Journal; user: Record<string, unknown> | null }>
}

export interface VisitorContext {
  workspace: Workspace | null
  journal: Journal
  /** Persists a new journal for the rest of this request and the visitor's browser. False when demo storage is full. */
  saveJournal(journal: Journal): boolean
  /** Persists a changed workspace (sign-out advances its generation). */
  saveWorkspace(workspace: Workspace): void
  /** The database, or null where none is available (the proxy). */
  database: DemoDatabase | null
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
const authError = (status: number, code: string, message: string) => json(status, { code, error_code: code, msg: message, message })
export const DEMO_UNAVAILABLE = 'This is not available in the Show Tracker demo.'

function bearer(headers: Headers): string | null {
  const value = headers.get('authorization')
  return value?.startsWith('Bearer ') ? value.slice(7) : null
}

async function readBody(init: RequestInit | undefined, request: Request | null): Promise<unknown> {
  const raw = request ? await request.text() : typeof init?.body === 'string' ? init.body : init?.body ? await new Response(init.body as BodyInit).text() : ''
  if (!raw) return undefined
  try { return JSON.parse(raw) } catch { return Symbol.for('invalid-json') }
}

/** A user object from verified claims alone (the proxy has no database). */
function userFromClaims(claims: Record<string, unknown>) {
  return userObject({
    id: String(claims.sub), email: (claims.email as string) ?? null, email_confirmed_at: null, last_sign_in_at: null, created_at: null, updated_at: null,
    raw_app_meta_data: (claims.app_metadata as Record<string, unknown>) ?? null, raw_user_meta_data: (claims.user_metadata as Record<string, unknown>) ?? null,
  })
}

export function createDemoFetch(context: () => Promise<VisitorContext>): typeof fetch {
  return async function demoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : null
    const url = new URL(request ? request.url : input.toString())
    if (url.origin !== DEMO_SUPABASE_URL) throw new Error('Network access is disabled in Demo Mode')
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const headers = new Headers(request ? request.headers : init?.headers)
    const ctx = await context()

    // ----- Auth -----
    if (url.pathname.startsWith('/auth/v1/')) {
      const path = url.pathname.slice('/auth/v1'.length)
      const token = bearer(headers)
      if (path === '/.well-known/jwks.json') return json(200, { keys: [] })
      if (path === '/user' && (method === 'GET' || method === 'PUT')) {
        const claims = verifyAccessToken(token, ctx.workspace)
        if (!claims) return authError(403, 'bad_jwt', 'invalid JWT: unable to verify the demo session')
        if (method === 'GET') {
          if (!ctx.database) return json(200, userFromClaims(claims))
          const record = await ctx.database.readAuthUser(ctx.journal, claims.sub)
          return record ? json(200, userObject(record as unknown as UserRecord)) : authError(403, 'user_not_found', 'User from sub claim in JWT does not exist')
        }
        const body = await readBody(init, request) as { data?: Record<string, unknown>; email?: unknown; password?: unknown; phone?: unknown } | undefined
        if (!body || typeof body !== 'object') return authError(400, 'validation_failed', 'Invalid request')
        if (body.email !== undefined || body.password !== undefined || body.phone !== undefined) {
          return authError(422, 'feature_disabled', `${DEMO_UNAVAILABLE} Email and password changes are disabled.`)
        }
        if (!ctx.database) return authError(503, 'unexpected_failure', 'Unavailable')
        const result = await ctx.database.updateAuthUserMetadata(ctx.journal, claims.sub, body.data && typeof body.data === 'object' ? body.data : {})
        if (!ctx.saveJournal(result.journal)) return authError(507, 'over_request_rate_limit', 'Demo storage is full. Reset the demo in Settings to continue.')
        return json(200, result.user ? userObject(result.user as unknown as UserRecord) : null)
      }
      if (path === '/token' && method === 'POST') {
        const grant = url.searchParams.get('grant_type')
        if (grant === 'refresh_token') {
          const body = await readBody(init, request) as { refresh_token?: string } | undefined
          const grantFor = verifyRefreshToken(body?.refresh_token, ctx.workspace)
          if (!grantFor || !ctx.workspace) return authError(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
          let user
          if (ctx.database) {
            const record = await ctx.database.readAuthUser(ctx.journal, grantFor.userId)
            if (!record) return authError(400, 'user_not_found', 'User not found')
            user = userObject(record as unknown as UserRecord)
          } else {
            // The proxy cannot read the database: carry the previous token's profile forward.
            const claims = verifyAccessToken(token, ctx.workspace) ?? { sub: grantFor.userId }
            user = userFromClaims(claims)
          }
          return json(200, issueSession(ctx.workspace, user, DEMO_SUPABASE_URL, Date.now(), grantFor.sessionId))
        }
        return authError(400, 'invalid_credentials', 'The demo has no password sign-in. Choose a role on the sign-in page.')
      }
      if (path === '/logout' && method === 'POST') {
        // Advance the generation: every token and refresh token issued before stops working.
        if (ctx.workspace && verifyAccessToken(token, ctx.workspace)) ctx.saveWorkspace({ ...ctx.workspace, gen: ctx.workspace.gen + 1 })
        return new Response(null, { status: 204 })
      }
      if (path === '/settings') return json(200, { external: {}, disable_signup: true, mailer_autoconfirm: false, phone_autoconfirm: false, sms_provider: '' })
      return authError(422, 'feature_disabled', DEMO_UNAVAILABLE)
    }

    // ----- REST -----
    if (url.pathname.startsWith('/rest/v1/')) {
      if (!ctx.database) return json(503, { code: 'PGRST000', message: 'The demo database is not available here', details: null, hint: null })
      const token = bearer(headers)
      let role: DemoRestRequest['role']
      let claims: Record<string, unknown> | null = null
      if (token === DEMO_SECRET_KEY) role = 'service_role'
      else if (token === DEMO_PUBLISHABLE_KEY || token === null) role = 'anon'
      else {
        const verified = verifyAccessToken(token, ctx.workspace)
        if (!verified) return json(401, { code: 'PGRST301', message: 'JWT could not be verified', details: null, hint: null })
        role = 'authenticated'
        claims = verified
      }
      // An anonymous request has no visitor state at all: it sees the baseline only.
      const journal = role === 'anon' && !ctx.workspace ? { v: 1 as const, n: 0, e: [] } : ctx.journal
      const body = ['POST', 'PATCH', 'PUT'].includes(method) ? await readBody(init, request) : undefined
      if (body === Symbol.for('invalid-json')) return json(400, { code: 'PGRST102', message: 'Empty or invalid json', details: null, hint: null })
      const result = await ctx.database.executeRest({ method, url, headers, body, role, claims, journal })
      if (result.changed) {
        if (!ctx.workspace) return json(403, { code: '42501', message: 'Demo changes need a demo session', details: null, hint: null })
        if (!ctx.saveJournal(result.journal)) {
          return json(507, { code: 'DEMO_FULL', message: 'Demo storage is full. Reset the demo in Settings to keep making changes.', details: null, hint: null })
        }
      }
      return result.response
    }

    return json(404, { code: 'PGRST000', message: DEMO_UNAVAILABLE, details: null, hint: null })
  }
}
