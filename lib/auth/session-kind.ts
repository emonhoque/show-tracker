/**
 * What kind of session a verified token is (AUTH-D02, Phase 9).
 *
 * An email link (password recovery, signup confirmation, email change, magic link) proves control of an email address.
 * Supabase Auth gives all of them the same session: `aal1` with `amr: [{ method: 'otp' }]`. There is no recovery-specific
 * claim, and a recovery token also verifies as `type=email` or `type=magiclink`, so a link session cannot be told apart
 * by its purpose. It can be told apart from a sign-in: a member signs in with a password or an OAuth provider, and those
 * sessions carry the `password` or `oauth` method.
 *
 * Rule: an ordinary member session is one whose `amr` contains a primary credential. Anything else (link only, anonymous,
 * missing or malformed `amr`) is not an ordinary session, whatever its other claims say. The database applies the same rule
 * in `private.has_primary_session()` (MIG-056); keep the two lists identical (tests/auth/session-kind.test.mjs).
 *
 * Pure and dependency-free so the proxy, server code and tests can share it.
 */
export const PRIMARY_AUTH_METHODS: readonly string[] = ['password', 'oauth']

/**
 * The only method a session created by opening an email link carries, as verified against a real Auth server for password
 * recovery, signup confirmation, email change and magic link (tests/local-auth/recovery-lifecycle.mjs). Anything else, such as
 * an unknown, MFA, SSO, anonymous or future method, is not accepted as an email-link session: the reset form refuses it. If a
 * hosted Auth version names the method differently, recovery fails closed and the hosted check in HANDOFF.md catches it.
 */
export const EMAIL_LINK_METHODS: readonly string[] = ['otp']

/** The `amr` entries of verified claims as method names. Entries are `{ method }` objects (GoTrue) or plain strings (RFC 8176). */
export function authMethods(claims: { amr?: unknown } | null | undefined): string[] {
  const amr = claims?.amr
  if (!Array.isArray(amr)) return []
  const methods: string[] = []
  for (const entry of amr) {
    if (typeof entry === 'string') methods.push(entry)
    else if (entry && typeof entry === 'object' && typeof (entry as { method?: unknown }).method === 'string') {
      methods.push((entry as { method: string }).method)
    }
  }
  return methods
}

/** True when the session was established by a password or OAuth sign-in, so it may act as an ordinary member session. */
export function hasPrimaryCredential(claims: { amr?: unknown } | null | undefined): boolean {
  return authMethods(claims).some((method) => PRIMARY_AUTH_METHODS.includes(method))
}

/**
 * True when the verified claims describe a session that exists only because an email link was opened: it has at least one
 * method and every method is an email-link method (EMAIL_LINK_METHODS), so a primary credential, an unknown method or a mix
 * is not one. This is the only kind of session the password reset form accepts. It cannot say the link was a recovery link:
 * Supabase issues the same session for every email link (documented limitation, AUTH-D01).
 */
export function isLinkOnlySession(claims: { amr?: unknown; is_anonymous?: unknown } | null | undefined): boolean {
  if (!claims || claims.is_anonymous === true) return false
  const methods = authMethods(claims)
  return methods.length > 0 && methods.every((method) => EMAIL_LINK_METHODS.includes(method))
}

/**
 * When the member last signed in with a primary credential (password or OAuth), in milliseconds, or null when the verified claims
 * do not say (WS-Q, Q-01). It reads the `timestamp` Auth records on the `amr` entry of that sign-in, which a token refresh keeps
 * unchanged, so a long-lived session that only refreshes never looks recent. An email link (`otp`) is not a primary credential, so a
 * link session is never recent. An entry without a numeric timestamp counts for nothing: the answer fails closed.
 */
export function lastPrimarySignIn(claims: { amr?: unknown } | null | undefined): number | null {
  const amr = claims?.amr
  if (!Array.isArray(amr)) return null
  let latest: number | null = null
  for (const entry of amr) {
    if (!entry || typeof entry !== 'object') continue
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown }
    if (typeof method !== 'string' || !PRIMARY_AUTH_METHODS.includes(method)) continue
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) continue
    const at = timestamp * 1000
    if (latest === null || at > latest) latest = at
  }
  return latest
}

/** How recently a member must have signed in to change their email address (DEC-755) or to download their data (FT-0250). */
export const RECENT_SIGN_IN_MS = 30 * 60 * 1000

/** True when the member signed in with a primary credential within `windowMs` before `now` (not in the future beyond a minute of clock skew). */
export function signedInWithin(claims: { amr?: unknown } | null | undefined, windowMs: number, now: number = Date.now()): boolean {
  const at = lastPrimarySignIn(claims)
  return at !== null && at <= now + 60_000 && now - at <= windowMs
}
