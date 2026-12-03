// Server-side guard that refuses to run against the V1 production Supabase
// project, against any project other than a known V2 project, or with
// missing, legacy, or malformed credentials.
//
// Used by next.config.ts (build/dev start), the proxy (every request), and
// every server-side Supabase client. Node.js only (uses node:crypto); never
// import it from client components. It must not import 'server-only' because
// next.config.ts loads it outside the React server environment.
//
// Projects are identified by one-way SHA-256 hashes of their project
// references so the references themselves are not published here.
//
// Modern API keys (sb_publishable_…, sb_secret_…) are opaque: their format is
// checked here, but a valid prefix does NOT prove which project a key belongs
// to. Key-to-project compatibility is verified against the live V2 project by
// `npm run verify:supabase-env` (scripts/verify-supabase-env.mjs).

import { createHash } from 'node:crypto'

// Kept identical to lib/supabase/env.ts (asserted by tests/supabase-guard.test.mjs).
// This module has no local imports so Node can load it directly in tests.
const PUBLISHABLE_KEY_PATTERN = /^sb_publishable_[A-Za-z0-9_-]{16,}$/
const SECRET_KEY_PATTERN = /^sb_secret_[A-Za-z0-9_-]{16,}$/
export const KEY_PATTERNS = { publishable: PUBLISHABLE_KEY_PATTERN, secret: SECRET_KEY_PATTERN }

/** V1 production project: must never be used by V2 code. */
const BLOCKED_PROJECT_REF_SHA256 = new Set<string>([
  'b0e110efb6cf94f150c234f443b6803402e0b4aed4a3149c58432803ba937b5f',
])

/**
 * Known V2 projects. A hosted Supabase URL must match one of these.
 * Add the production V2 project's hash at cutover if it is a different
 * project (see docs/v2/DATABASE-MIGRATION.md).
 */
const ALLOWED_PROJECT_REF_SHA256 = new Set<string>([
  // V2 development project (verified Session 3/4)
  'ab165e18b35082278bf1497ac73bbd898eedccaf92042992c9cc7169bce24dd1',
])

/** Exposed for tests only (tests register fake project refs; never mutate in app code). */
export const __guardProjectSets = { blocked: BLOCKED_PROJECT_REF_SHA256, allowed: ALLOWED_PROJECT_REF_SHA256 }

/** Legacy variables that V2 must not use. Their presence is a misconfiguration. */
const LEGACY_VARIABLES = ['NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

export type GuardScope = 'public' | 'server' | 'all'

const validated = new Map<GuardScope, string>()

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * Project reference from `https://<ref>.supabase.co`; null for a local
 * Supabase stack (http://localhost or http://127.0.0.1, non-production only).
 */
export function projectRefFromUrl(name: string, url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${name} is not a valid URL`)
  }
  if (LOCAL_HOSTS.has(parsed.hostname)) {
    if (process.env.NODE_ENV === 'production' && process.env.VERCEL) {
      throw new Error(`${name} must not point to a local Supabase stack in a Vercel deployment`)
    }
    return null
  }
  const match = /^([a-z0-9]{20})\.supabase\.co$/.exec(parsed.hostname)
  if (parsed.protocol !== 'https:' || !match) {
    throw new Error(`${name} must be https://<project-ref>.supabase.co`)
  }
  const ref = match[1]
  const hash = sha256(ref)
  if (BLOCKED_PROJECT_REF_SHA256.has(hash)) {
    throw new Error(`${name} points to the V1 production Supabase project. V2 must use its own project.`)
  }
  if (!ALLOWED_PROJECT_REF_SHA256.has(hash)) {
    throw new Error(`${name} points to a Supabase project that is not a known V2 project`)
  }
  return ref
}

function requireVar(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

/**
 * Throws unless the Supabase configuration for the given scope is complete,
 * uses modern keys, and targets one known V2 project.
 *
 * - 'public': NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
 * - 'server': SUPABASE_URL + SUPABASE_SECRET_KEY (+ public URL must match if set)
 * - 'all'   : both
 */
export function assertV2SupabaseEnv(scope: GuardScope = 'public'): void {
  const env = {
    publicUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    serverUrl: process.env.SUPABASE_URL,
    secretKey: process.env.SUPABASE_SECRET_KEY,
    legacy: LEGACY_VARIABLES.map((name) => Boolean(process.env[name])),
  }
  const fingerprint = sha256(JSON.stringify(env))
  if (validated.get(scope) === fingerprint) return

  LEGACY_VARIABLES.forEach((name, i) => {
    if (env.legacy[i]) {
      throw new Error(`${name} is set. V2 uses only modern Supabase API keys; remove this legacy variable.`)
    }
  })

  const refs = new Set<string | null>()

  if (scope === 'public' || scope === 'all') {
    refs.add(projectRefFromUrl('NEXT_PUBLIC_SUPABASE_URL', requireVar('NEXT_PUBLIC_SUPABASE_URL', env.publicUrl)))
    const key = requireVar('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', env.publishableKey)
    if (!PUBLISHABLE_KEY_PATTERN.test(key)) {
      throw new Error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a modern publishable key (sb_publishable_…)')
    }
  }

  if (scope === 'server' || scope === 'all') {
    refs.add(projectRefFromUrl('SUPABASE_URL', requireVar('SUPABASE_URL', env.serverUrl)))
    const key = requireVar('SUPABASE_SECRET_KEY', env.secretKey)
    if (!SECRET_KEY_PATTERN.test(key)) {
      throw new Error('SUPABASE_SECRET_KEY must be a modern secret key (sb_secret_…)')
    }
    if (env.publicUrl) refs.add(projectRefFromUrl('NEXT_PUBLIC_SUPABASE_URL', env.publicUrl))
  }

  if (scope === 'public' && env.serverUrl) {
    refs.add(projectRefFromUrl('SUPABASE_URL', env.serverUrl))
  }

  if (refs.size > 1) {
    throw new Error('SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL point to different projects')
  }

  validated.set(scope, fingerprint)
}

/** Server-only credentials for the secret-key (admin) client. */
export function getSupabaseServerEnv(): { url: string; secretKey: string } {
  assertV2SupabaseEnv('server')
  return {
    url: process.env.SUPABASE_URL as string,
    secretKey: process.env.SUPABASE_SECRET_KEY as string,
  }
}
