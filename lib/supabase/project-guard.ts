// Server-side guard that refuses to run against the V1 production Supabase
// project, against any project other than the one this deployment kind may use,
// or with missing, legacy, or malformed credentials.
//
// Used by next.config.ts (build/dev start), the proxy (every request), and
// every server-side Supabase client. Node.js only (uses node:crypto); never
// import it from client components. It must not import 'server-only' because
// next.config.ts loads it outside the React server environment.
//
// Projects are identified by one-way SHA-256 hashes of their project
// references so the references themselves are not published here.
//
// Which project a deployment may use depends on the deployment kind, read from
// VERCEL_ENV (set by Vercel at build time and at run time, so the build and
// every request reach the same decision):
//
//   production                 Only the project whose hash equals
//                              SUPABASE_PRODUCTION_PROJECT_REF_SHA256, which is required
//                              there. The built-in development hash is not accepted.
//   preview, development,      Only the built-in development project (and a local stack
//   or no VERCEL_ENV outside   outside Vercel). SUPABASE_PRODUCTION_PROJECT_REF_SHA256 is
//   Vercel (local, CI, tests)  ignored, so a Preview can never be pointed at production
//                              through it.
//
// On Vercel a missing or unrecognised VERCEL_ENV is refused, never treated as non-production.
//
// The V1 blocklist is checked first, in every deployment kind. The pinned hash is a
// targeting safeguard that keeps a deployment kind and a project paired. It is not
// authentication or authorization: the keys and the database's own rules still decide
// who may read or write. It is not a secret (the development hash is in this file).
//
// Modern API keys (sb_publishable_…, sb_secret_…) are opaque: their format is
// checked here, but a valid prefix does NOT prove which project a key belongs
// to. Key-to-project compatibility is verified against the live V2 project by
// `npm run verify:supabase-env` (scripts/verify-supabase-env.mjs).
//
// Error messages name variables and rules only. They never contain a project
// reference, a hash, a URL or a key.

import { createHash } from 'node:crypto'

// Kept identical to lib/supabase/env.ts (asserted by tests/infrastructure/supabase-guard.test.mjs).
// This module has no local imports so Node can load it directly in tests.
const PUBLISHABLE_KEY_PATTERN = /^sb_publishable_[A-Za-z0-9_-]{16,}$/
const SECRET_KEY_PATTERN = /^sb_secret_[A-Za-z0-9_-]{16,}$/
export const KEY_PATTERNS = { publishable: PUBLISHABLE_KEY_PATTERN, secret: SECRET_KEY_PATTERN }

/** Production-scope variable: the SHA-256 (64 hex characters) of the production project's reference. */
export const PRODUCTION_PIN_VARIABLE = 'SUPABASE_PRODUCTION_PROJECT_REF_SHA256'
const PROJECT_HASH_PATTERN = /^[0-9a-f]{64}$/

/** V1 production project: must never be used by V2 code. */
const BLOCKED_PROJECT_REF_SHA256 = new Set<string>([
  'b0e110efb6cf94f150c234f443b6803402e0b4aed4a3149c58432803ba937b5f',
])

/**
 * The V2 development project: the only project a Preview, a development
 * deployment or a local or CI run may use. The production project is never
 * listed here; a production deployment names it through PRODUCTION_PIN_VARIABLE.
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

type TargetingPolicy = { kind: 'production'; pinnedHash: string } | { kind: 'non-production' }

const validated = new Map<GuardScope, string>()

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * Decides which projects this deployment kind may use. Throws, without echoing any
 * value, when a production deployment has no valid pin or when the deployment kind
 * cannot be recognised on Vercel (a missing kind is never treated as non-production there).
 */
function resolveTargetingPolicy(): TargetingPolicy {
  const kind = process.env.VERCEL_ENV?.trim()

  if (kind === 'production') {
    const raw = process.env[PRODUCTION_PIN_VARIABLE]?.trim()
    if (!raw) {
      throw new Error(`Missing ${PRODUCTION_PIN_VARIABLE}: a production deployment accepts only the project this variable names`)
    }
    const pinnedHash = raw.toLowerCase()
    if (!PROJECT_HASH_PATTERN.test(pinnedHash)) {
      throw new Error(`${PRODUCTION_PIN_VARIABLE} must be the 64-character hexadecimal SHA-256 of the production project reference`)
    }
    if (BLOCKED_PROJECT_REF_SHA256.has(pinnedHash)) {
      throw new Error(`${PRODUCTION_PIN_VARIABLE} names the V1 production Supabase project. V2 must use its own project.`)
    }
    return { kind: 'production', pinnedHash }
  }

  if (kind === 'preview' || kind === 'development') return { kind: 'non-production' }

  if (!kind) {
    if (process.env.VERCEL) {
      throw new Error('VERCEL_ENV is not set in a Vercel environment, so the deployment kind is unknown. Enable "Automatically expose System Environment Variables" for the project.')
    }
    return { kind: 'non-production' } // local development, CI and the automated tests
  }

  throw new Error('VERCEL_ENV is not production, preview or development, so the deployment kind is unknown')
}

type ParsedSupabaseUrl = { local: true } | { local: false; ref: string }

function parseSupabaseUrl(name: string, url: string): ParsedSupabaseUrl {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${name} is not a valid URL`)
  }
  if (LOCAL_HOSTS.has(parsed.hostname)) return { local: true }
  const match = /^([a-z0-9]{20})\.supabase\.co$/.exec(parsed.hostname)
  if (parsed.protocol !== 'https:' || !match) {
    throw new Error(`${name} must be https://<project-ref>.supabase.co`)
  }
  return { local: false, ref: match[1] }
}

/**
 * Project reference from `https://<ref>.supabase.co`; null for a local
 * Supabase stack (http://localhost or http://127.0.0.1, never in a production
 * deployment).
 */
export function projectRefFromUrl(name: string, url: string): string | null {
  const policy = resolveTargetingPolicy()
  const target = parseSupabaseUrl(name, url)
  if (target.local) {
    if (policy.kind === 'production' || (process.env.NODE_ENV === 'production' && process.env.VERCEL)) {
      throw new Error(`${name} must not point to a local Supabase stack in a production or Vercel deployment`)
    }
    return null
  }
  const hash = sha256(target.ref)
  if (BLOCKED_PROJECT_REF_SHA256.has(hash)) {
    throw new Error(`${name} points to the V1 production Supabase project. V2 must use its own project.`)
  }
  if (policy.kind === 'production') {
    if (hash !== policy.pinnedHash) {
      throw new Error(`${name} does not point to the project named by ${PRODUCTION_PIN_VARIABLE}`)
    }
  } else if (!ALLOWED_PROJECT_REF_SHA256.has(hash)) {
    throw new Error(`${name} points to a Supabase project that is not a known V2 project`)
  }
  return target.ref
}

/**
 * One-way SHA-256 of the project reference in a hosted Supabase URL; null for a local stack.
 * The value an owner sets as PRODUCTION_PIN_VARIABLE (npm run verify:supabase-env prints it on request).
 * Applies the address rules only: it does not judge whether the project is allowed.
 */
export function projectRefHashFromUrl(url: string): string | null {
  const target = parseSupabaseUrl('Supabase URL', url)
  return target.local ? null : sha256(target.ref)
}

/** True when this process is a Vercel production deployment (the pinned-project rules apply). */
export function isProductionDeployment(): boolean {
  return process.env.VERCEL_ENV?.trim() === 'production'
}

function requireVar(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

/**
 * Throws unless the Supabase configuration for the given scope is complete,
 * uses modern keys, and targets the one project this deployment kind may use.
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
    // Everything that decides the targeting policy is part of the cache key, so a changed
    // deployment kind or pin is never answered from an earlier result.
    deploymentKind: process.env.VERCEL_ENV,
    onVercel: Boolean(process.env.VERCEL),
    nodeEnv: process.env.NODE_ENV,
    pin: process.env[PRODUCTION_PIN_VARIABLE],
  }
  const fingerprint = sha256(JSON.stringify(env))
  if (validated.get(scope) === fingerprint) return

  LEGACY_VARIABLES.forEach((name, i) => {
    if (env.legacy[i]) {
      throw new Error(`${name} is set. V2 uses only modern Supabase API keys; remove this legacy variable.`)
    }
  })

  resolveTargetingPolicy() // fails first, and without echoing a value, on a missing or invalid pin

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
