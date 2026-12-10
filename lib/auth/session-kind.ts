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
 * method and none of them is a primary credential. This is the only kind of session the password reset form accepts.
 */
export function isLinkOnlySession(claims: { amr?: unknown; is_anonymous?: unknown } | null | undefined): boolean {
  if (!claims || claims.is_anonymous === true) return false
  const methods = authMethods(claims)
  return methods.length > 0 && !methods.some((method) => PRIMARY_AUTH_METHODS.includes(method))
}
