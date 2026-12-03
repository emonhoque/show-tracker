// Server-side guard that refuses to run against the V1 production Supabase
// project, or against a mix of projects.
//
// Used by next.config.ts (build/dev start), the proxy (every request), and
// every server-side Supabase client. Node.js only (uses node:crypto); never
// import it from client components.
//
// The V1 project is identified by a one-way SHA-256 hash of its project
// reference so the reference itself is not published in this repository.

import { createHash } from 'node:crypto'

const BLOCKED_PROJECT_REF_SHA256 = new Set<string>([
  // V1 production project (must never be used by V2 code)
  'b0e110efb6cf94f150c234f443b6803402e0b4aed4a3149c58432803ba937b5f',
])

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

let validatedFingerprint: string | null = null

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** Project reference from `https://<ref>.supabase.co`; null for a local Supabase stack. */
export function projectRefFromUrl(name: string, url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${name} is not a valid URL`)
  }
  if (LOCAL_HOSTS.has(parsed.hostname)) return null
  const match = /^([a-z0-9]{20})\.supabase\.co$/.exec(parsed.hostname)
  if (parsed.protocol !== 'https:' || !match) {
    throw new Error(`${name} must be https://<project-ref>.supabase.co`)
  }
  return match[1]
}

/** `ref` claim of a legacy JWT API key; undefined for non-JWT keys (sb_publishable_/sb_secret_). */
function jwtProjectRef(key: string): string | undefined {
  const parts = key.split('.')
  if (parts.length !== 3) return undefined
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { ref?: unknown }
    return typeof payload.ref === 'string' ? payload.ref : undefined
  } catch {
    return undefined
  }
}

/**
 * Throws unless every configured Supabase variable targets one project that
 * is not V1. Missing variables are ignored here; the client factories
 * report them.
 */
export function assertV2SupabaseEnv(): void {
  const urls: Array<[string, string | undefined]> = [
    ['NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL],
    ['SUPABASE_URL', process.env.SUPABASE_URL],
  ]
  const keys: Array<[string, string | undefined]> = [
    ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY],
    ['NEXT_PUBLIC_SUPABASE_ANON_KEY', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY],
    ['SUPABASE_SERVICE_ROLE_KEY', process.env.SUPABASE_SERVICE_ROLE_KEY],
  ]

  const fingerprint = sha256(JSON.stringify([urls, keys]))
  if (fingerprint === validatedFingerprint) return

  const refs = new Set<string | null>()
  for (const [name, value] of urls) {
    if (!value) continue
    refs.add(projectRefFromUrl(name, value))
  }
  if (refs.size > 1) {
    throw new Error('SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL point to different projects')
  }
  const ref = refs.size === 1 ? [...refs][0] : undefined

  for (const [name, value] of keys) {
    if (!value) continue
    const keyRef = jwtProjectRef(value)
    if (keyRef === undefined) continue
    if (BLOCKED_PROJECT_REF_SHA256.has(sha256(keyRef))) {
      throw new Error(`${name} belongs to the V1 production Supabase project. V2 must use its own project.`)
    }
    if (ref && keyRef !== ref) {
      throw new Error(`${name} belongs to a different Supabase project than the configured URL`)
    }
  }

  if (ref && BLOCKED_PROJECT_REF_SHA256.has(sha256(ref))) {
    throw new Error('Supabase URL points to the V1 production project. V2 must use its own project.')
  }

  validatedFingerprint = fingerprint
}
