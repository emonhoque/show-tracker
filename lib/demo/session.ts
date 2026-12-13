// Demo Mode only (TD-01b). Visitor identity and state, all carried by the visitor's own browser:
//
// - workspace cookie: a random visitor id, its creation time and a sign-in generation, HMAC-signed. It scopes the
//   visitor's journal and session tokens. Absolute lifetime WORKSPACE_TTL_MS; Reset Demo replaces it.
// - journal cookies: the visitor's changes (lib/demo/journal.ts), deflated and HMAC-signed together with the visitor id,
//   split over a bounded number of cookies.
// - session tokens: HS256 access tokens (the claims Supabase Auth issues) and signed refresh tokens, valid only with the
//   matching workspace and generation. Signing out advances the generation, so earlier tokens stop working.
//
// Every value is signed with keys derived from DEMO_SESSION_SECRET (server only). A tampered or foreign value verifies
// as absent; nothing here is trusted without its signature.
import { createHmac, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { emptyJournal, type Journal } from './journal'

export const WORKSPACE_COOKIE = 'st-demo-workspace'
export const JOURNAL_COOKIE = 'st-demo-changes'
/** 24 hours (owner decision D-01). A workspace older than this verifies as absent, and with it every token and journal. */
export const WORKSPACE_TTL_MS = 24 * 60 * 60 * 1000
export const ACCESS_TOKEN_TTL_S = 60 * 60
/** Cookie value budget per chunk and chunk count: about 11 KB of compressed changes, inside Vercel's 16 KB/32 KB header limits. */
export const JOURNAL_CHUNK_SIZE = 3600
export const JOURNAL_MAX_CHUNKS = 3

type Purpose = 'workspace' | 'journal' | 'jwt' | 'refresh'
let keyCache: { secret: string; keys: Map<Purpose, Buffer> } | null = null
/** A separate HMAC key per purpose, derived from DEMO_SESSION_SECRET (HKDF-SHA256). */
function key(purpose: Purpose): Buffer {
  const secret = process.env.DEMO_SESSION_SECRET
  if (!secret || secret.length < 32) throw new Error('DEMO_SESSION_SECRET is not configured')
  if (keyCache?.secret !== secret) keyCache = { secret, keys: new Map() }
  let k = keyCache.keys.get(purpose)
  if (!k) {
    k = Buffer.from(hkdfSync('sha256', secret, 'show-tracker-demo', `td01b:${purpose}`, 32))
    keyCache.keys.set(purpose, k)
  }
  return k
}

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url')
const sign = (purpose: Purpose, data: string) => createHmac('sha256', key(purpose)).update(data).digest('base64url')
function verify(purpose: Purpose, data: string, signature: string): boolean {
  const expected = Buffer.from(sign(purpose, data))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

// --- workspace ------------------------------------------------------------------------------------------------------

/** `last`: the demo account this visitor signed in as most recently (carries their appearance to the other account). */
export interface Workspace { v: 1; id: string; created: number; gen: number; last?: string }

export function newWorkspace(now = Date.now()): Workspace {
  return { v: 1, id: randomBytes(16).toString('hex'), created: now, gen: 0 }
}

export function encodeWorkspace(workspace: Workspace): string {
  const data = b64(JSON.stringify(workspace))
  return `${data}.${sign('workspace', data)}`
}

/** The workspace in a cookie value, or null when it is missing, forged, malformed or expired. */
export function decodeWorkspace(value: string | undefined, now = Date.now()): Workspace | null {
  if (!value) return null
  const [data, signature, extra] = value.split('.')
  if (!data || !signature || extra !== undefined || !verify('workspace', data, signature)) return null
  try {
    const w = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Workspace
    if (w.v !== 1 || !/^[a-f0-9]{32}$/.test(w.id) || !Number.isInteger(w.created) || !Number.isInteger(w.gen)) return null
    if (w.last !== undefined && (typeof w.last !== 'string' || !/^[0-9a-f-]{36}$/.test(w.last))) return null
    if (now - w.created > WORKSPACE_TTL_MS || w.created > now + 60_000) return null
    return w
  } catch { return null }
}

export function workspaceExpiry(workspace: Workspace): Date { return new Date(workspace.created + WORKSPACE_TTL_MS) }

// --- journal --------------------------------------------------------------------------------------------------------

/** Encodes a journal as cookie chunk values, or null when it exceeds the budget. */
export function encodeJournal(workspace: Workspace, journal: Journal): string[] | null {
  if (!journal.e.length) return []
  const data = deflateRawSync(Buffer.from(JSON.stringify(journal)), { level: 9 }).toString('base64url')
  const value = `${sign('journal', `${workspace.id}.${data}`)}.${data}`
  const chunks: string[] = []
  for (let i = 0; i < value.length; i += JOURNAL_CHUNK_SIZE) chunks.push(value.slice(i, i + JOURNAL_CHUNK_SIZE))
  return chunks.length <= JOURNAL_MAX_CHUNKS ? chunks : null
}

export const journalFits = (workspace: Workspace, journal: Journal) => encodeJournal(workspace, journal) !== null

/** The journal in the cookie chunks, or an empty journal when absent, forged, foreign or malformed. */
export function decodeJournal(workspace: Workspace, chunks: Array<string | undefined>): Journal {
  const parts: string[] = []
  for (const chunk of chunks) { if (!chunk) break; parts.push(chunk) }
  if (!parts.length) return emptyJournal()
  const value = parts.join('')
  const dot = value.indexOf('.')
  if (dot === -1) return emptyJournal()
  const signature = value.slice(0, dot)
  const data = value.slice(dot + 1)
  if (!verify('journal', `${workspace.id}.${data}`, signature)) return emptyJournal()
  try {
    const journal = JSON.parse(inflateRawSync(Buffer.from(data, 'base64url'), { maxOutputLength: 512 * 1024 }).toString('utf8')) as Journal
    if (journal.v !== 1 || !Array.isArray(journal.e)) return emptyJournal()
    return journal
  } catch { return emptyJournal() }
}

export const journalCookieName = (i: number) => `${JOURNAL_COOKIE}.${i}`

// --- tokens ---------------------------------------------------------------------------------------------------------

export interface DemoAccount { id: string; email: string; role: 'member' | 'admin' }

export interface SessionClaims extends Record<string, unknown> {
  sub: string
  exp: number
  iat: number
  demo_workspace: string
  demo_gen: number
  session_id: string
}

function signJwt(payload: Record<string, unknown>): string {
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64(JSON.stringify(payload))
  return `${header}.${body}.${createHmac('sha256', key('jwt')).update(`${header}.${body}`).digest('base64url')}`
}

/** The verified claims of a demo access token for this workspace and generation, or null. */
export function verifyAccessToken(token: string | null | undefined, workspace: Workspace | null, now = Date.now()): SessionClaims | null {
  if (!token || !workspace) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, body, signature] = parts
  const expected = Buffer.from(createHmac('sha256', key('jwt')).update(`${header}.${body}`).digest('base64url'))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    if (JSON.parse(Buffer.from(header, 'base64url').toString('utf8')).alg !== 'HS256') return null
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionClaims
    if (typeof claims.sub !== 'string' || typeof claims.exp !== 'number') return null
    if (claims.exp * 1000 <= now) return null
    if (claims.demo_workspace !== workspace.id || claims.demo_gen !== workspace.gen) return null
    return claims
  } catch { return null }
}

export interface UserRecord {
  id: string
  email: string | null
  email_confirmed_at: string | null
  last_sign_in_at: string | null
  created_at: string | null
  updated_at: string | null
  raw_app_meta_data: Record<string, unknown> | null
  raw_user_meta_data: Record<string, unknown> | null
}

/** The GoTrue user object for an auth.users row. */
export function userObject(record: UserRecord) {
  return {
    id: record.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: record.email,
    email_confirmed_at: record.email_confirmed_at,
    phone: '',
    confirmed_at: record.email_confirmed_at,
    last_sign_in_at: record.last_sign_in_at,
    app_metadata: record.raw_app_meta_data ?? { provider: 'email', providers: ['email'] },
    user_metadata: record.raw_user_meta_data ?? {},
    identities: [],
    created_at: record.created_at,
    updated_at: record.updated_at,
    is_anonymous: false,
  }
}

/** A complete Supabase session (what auth-js stores in the session cookie) for a demo account in this workspace. */
export function issueSession(workspace: Workspace, user: ReturnType<typeof userObject>, issuer: string, now = Date.now(), sessionId: string = randomUUID()) {
  const iat = Math.floor(now / 1000)
  const workspaceEnd = Math.floor((workspace.created + WORKSPACE_TTL_MS) / 1000)
  const exp = Math.min(iat + ACCESS_TOKEN_TTL_S, workspaceEnd)
  const claims = {
    iss: `${issuer}/auth/v1`, sub: user.id, aud: 'authenticated', exp, iat, email: user.email, phone: '',
    app_metadata: user.app_metadata, user_metadata: user.user_metadata, role: 'authenticated', aal: 'aal1',
    amr: [{ method: 'password', timestamp: iat }], session_id: sessionId, is_anonymous: false,
    demo_workspace: workspace.id, demo_gen: workspace.gen,
  }
  const refreshData = b64(JSON.stringify({ w: workspace.id, g: workspace.gen, u: user.id, s: sessionId, e: workspaceEnd }))
  return {
    access_token: signJwt(claims),
    token_type: 'bearer',
    expires_in: exp - iat,
    expires_at: exp,
    refresh_token: `${refreshData}.${sign('refresh', refreshData)}`,
    user,
  }
}

/** The user id and session id a refresh token grants for this workspace, or null. */
export function verifyRefreshToken(token: string | null | undefined, workspace: Workspace | null, now = Date.now()): { userId: string; sessionId: string } | null {
  if (!token || !workspace) return null
  const [data, signature, extra] = token.split('.')
  if (!data || !signature || extra !== undefined || !verify('refresh', data, signature)) return null
  try {
    const r = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as { w: string; g: number; u: string; s: string; e: number }
    if (r.w !== workspace.id || r.g !== workspace.gen || r.e * 1000 <= now) return null
    return { userId: r.u, sessionId: r.s }
  } catch { return null }
}

/** Cookie attributes for the demo's own cookies: HttpOnly, SameSite=Lax, Secure in production builds. */
export function demoCookieOptions(maxAgeSeconds?: number) {
  return {
    path: '/',
    sameSite: 'lax' as const,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    ...(maxAgeSeconds !== undefined ? { maxAge: maxAgeSeconds } : {}),
  }
}
