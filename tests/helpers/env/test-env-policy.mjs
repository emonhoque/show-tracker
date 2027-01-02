// Fail-closed targeting for the automated suite (WP-01, PF-3). Pure functions, no side effects, so they can be tested.
//
// The suite is synthetic by design: PGlite in memory, fake project references, stubbed fetch. These rules make that
// a guarantee instead of a habit: a shell that happens to hold a hosted credential must stop the run, and no test may
// reach a host that is not this machine.

/** Variables the application reads. Present in the caller's environment, they are removed before any test runs. */
export const APPLICATION_ENV = /^(NEXT_PUBLIC_)?SUPABASE_|^SPOTIFY_|^SONGSTATS_|^DISCORD_|^BLOB_READ_WRITE_TOKEN$|^BLOB_STORE_ID$|^CRON_SECRET$|^NEXT_PUBLIC_BADGE_IMAGE_BASE$|^NEXT_PUBLIC_BASE_URL$|^VERCEL_|^PUSHOVER_|^HEALTHCHECKS_|^HEALTH_CHECKS_|^DATABASE_URL$|^POSTGRES_/i

// A value that identifies a hosted project or carries a live credential. These stop the run; they are never printed.
const HOSTED_VALUE = [
  /(^|[/@.])[a-z0-9-]+\.supabase\.(co|com|in)\b/i, // a hosted Supabase project URL or pooler host
  /\bsb_secret_[A-Za-z0-9_-]{16,}/, // a modern secret key
  /\bsb_publishable_[A-Za-z0-9_-]{16,}/, // a modern publishable key
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/, // a JWT (legacy Supabase keys are JWTs)
  /\bvercel_blob_rw_[A-Za-z0-9_]{12,}/, // a Blob read-write token
  /\bpostgres(ql)?:\/\/[^\s]+@[^\s/]*(supabase|pooler)/i, // a hosted connection string
]

/** Names (never values) of variables that point at a hosted project or hold a live credential. */
export function hostedCredentialNames(env) {
  return Object.entries(env)
    .filter(([name, value]) => APPLICATION_ENV.test(name) && typeof value === 'string' && HOSTED_VALUE.some((rx) => rx.test(value)))
    .map(([name]) => name)
    .sort()
}

/** Throws, naming the variables only, when the environment could aim a test at a hosted system. */
export function assertTestEnvironment(env) {
  const names = hostedCredentialNames(env)
  if (names.length) {
    throw new Error(`Refusing to run the test suite: ${names.join(', ')} hold hosted credentials or project addresses. `
      + 'The suite is synthetic. Unset them in this shell (they are never needed for tests) and run again.')
  }
}

/** Removes every application variable from the environment object, so a test cannot pick up a real value by accident. */
export function scrubApplicationEnvironment(env) {
  const removed = []
  for (const name of Object.keys(env)) {
    if (APPLICATION_ENV.test(name)) { delete env[name]; removed.push(name) }
  }
  return removed.sort()
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const RESERVED_SUFFIXES = ['.test', '.invalid', '.example', '.localhost']

/** True when a request URL may be attempted from a test: this machine or a reserved, never-resolving name. */
export function isLocalOrReservedHost(input) {
  let url
  try { url = new URL(typeof input === 'string' || input instanceof URL ? input : input?.url) } catch { return false }
  const host = url.hostname.toLowerCase()
  return LOOPBACK.has(host) || RESERVED_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

/** A fetch that refuses any host that is not local or reserved. Tests that stub fetch replace it as before. */
export function guardedFetch(realFetch) {
  const guarded = (input, init) => {
    if (!isLocalOrReservedHost(input)) {
      const host = (() => { try { return new URL(typeof input === 'string' || input instanceof URL ? input : input.url).hostname } catch { return 'an invalid address' } })()
      return Promise.reject(new Error(`Test network guard: refused a request to ${host}. The automated suite never reaches a hosted or third-party system.`))
    }
    return realFetch(input, init)
  }
  guarded.guarded = true
  return guarded
}
