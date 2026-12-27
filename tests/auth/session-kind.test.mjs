// The one rule for what an ordinary member session is (AUTH-D02, Phase 9 parallel A): a primary credential in amr.
// The TypeScript rule (proxy, server code) and the SQL rule (MIG-056) must stay identical.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { chainFile } from '../helpers/database/migration-source.mjs'

const { PRIMARY_AUTH_METHODS, authMethods, hasPrimaryCredential, isLinkOnlySession, lastPrimarySignIn, RECENT_SIGN_IN_MS, signedInWithin } = await import('../../lib/auth/session-kind.ts')

// The claims a real local Auth server issued for each session kind (recorded by the real-Auth suite, LR-90 to LR-95).
const real = {
  password: { amr: [{ method: 'password', timestamp: 1796900908 }], aal: 'aal1' },
  passwordRefreshed: { amr: [{ method: 'password', timestamp: 1796900908 }], aal: 'aal1' },
  recovery: { amr: [{ method: 'otp', timestamp: 1796900908 }], aal: 'aal1' },
  signupConfirmation: { amr: [{ method: 'otp', timestamp: 1796900908 }], aal: 'aal1' },
  oauth: { amr: [{ method: 'oauth', timestamp: 1796900908 }], aal: 'aal1' },
}

test('a password or OAuth sign-in is an ordinary session; recovery, confirmation and magic link are not', () => {
  assert.equal(hasPrimaryCredential(real.password), true)
  assert.equal(hasPrimaryCredential(real.passwordRefreshed), true)
  assert.equal(hasPrimaryCredential(real.oauth), true)
  assert.equal(hasPrimaryCredential(real.recovery), false)
  assert.equal(hasPrimaryCredential(real.signupConfirmation), false)
  assert.equal(hasPrimaryCredential({ amr: [{ method: 'magiclink' }] }), false)
})

test('a session with both an email-link method and a primary one counts as a sign-in', () => {
  assert.equal(hasPrimaryCredential({ amr: [{ method: 'otp' }, { method: 'password' }] }), true)
  assert.equal(isLinkOnlySession({ amr: [{ method: 'otp' }, { method: 'password' }] }), false)
})

test('RFC 8176 string entries are read as well as GoTrue object entries', () => {
  assert.deepEqual(authMethods({ amr: ['password', { method: 'otp' }] }), ['password', 'otp'])
  assert.equal(hasPrimaryCredential({ amr: ['oauth'] }), true)
  assert.equal(hasPrimaryCredential({ amr: ['otp'] }), false)
})

test('fail closed: missing, empty, malformed and non-primary amr is not an ordinary session', () => {
  for (const claims of [null, undefined, {}, { amr: null }, { amr: [] }, { amr: 'password' }, { amr: { method: 'password' } }, { amr: [{}] },
    { amr: [{ method: 7 }] }, { amr: [null] }, { amr: [[{ method: 'password' }]] }, { amr: [{ method: 'anonymous' }] },
    { amr: [{ method: 'totp' }] }, { amr: [{ method: 'Password' }] }, { amr: [{ method: 'password ' }] }]) {
    assert.equal(hasPrimaryCredential(claims), false, JSON.stringify(claims))
  }
})

test('only a session with methods, none primary, is a link session (the one the reset form accepts)', () => {
  assert.equal(isLinkOnlySession(real.recovery), true)
  assert.equal(isLinkOnlySession(real.password), false)
  assert.equal(isLinkOnlySession(real.oauth), false)
  for (const claims of [null, {}, { amr: [] }, { amr: null }, { amr: 'otp' }, { amr: [{ method: 'otp' }], is_anonymous: true },
    // Not a primary credential, and not an email link either: never accepted by the reset form.
    { amr: [{ method: 'totp' }] }, { amr: [{ method: 'anonymous' }] }, { amr: [{ method: 'sso/saml' }] }, { amr: [{ method: 'mfa/totp' }] },
    { amr: [{ method: 'magiclink' }] }, { amr: [{ method: 'Otp' }] }, { amr: [{ method: 'otp' }, { method: 'totp' }] }, { amr: [{ method: 'otp' }, { method: 'password' }] },
    { amr: [{}] }, { amr: [{ method: 7 }] }, { amr: [null] }]) {
    assert.equal(isLinkOnlySession(claims), false, JSON.stringify(claims))
  }
})

test('the TypeScript rule and the SQL rule list the same primary methods', () => {
  const sql = readFileSync(chainFile('20261210160000_primary_session_gate.sql'), 'utf8')
  const listed = sql.match(/in \(([^)]*)\)\s*\n?\s*\);/)?.[1]
  assert.ok(listed, 'the helper lists its methods in one `in (...)`')
  const methods = [...listed.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()
  assert.deepEqual(methods, [...PRIMARY_AUTH_METHODS].sort())
})

// ---- WS-Q, Q-01: a sign-in within the last 30 minutes before an email change -------------------------------------------------------

const WINDOW = 30 * 60 * 1000
const signedInAt = 1796900908 * 1000

test('Q-01: the time of the sign-in is read from its own amr entry, so a token refresh does not make a session recent', () => {
  assert.equal(lastPrimarySignIn(real.password), signedInAt)
  assert.equal(lastPrimarySignIn(real.passwordRefreshed), signedInAt, 'the recorded refreshed claims carry the original sign-in time')
  assert.equal(lastPrimarySignIn(real.oauth), signedInAt)
  assert.equal(signedInWithin({ ...real.passwordRefreshed, iat: Math.floor((signedInAt + 3 * 3600_000) / 1000) }, WINDOW, signedInAt + 3 * 3600_000), false, 'a fresh token issued hours after the sign-in is not a sign-in')
})

test('Q-01: the window is 30 minutes, an email link or a missing time is never recent, and the future is not recent', () => {
  assert.equal(signedInWithin(real.password, WINDOW, signedInAt + 29 * 60_000), true)
  assert.equal(signedInWithin(real.password, WINDOW, signedInAt + WINDOW), true)
  assert.equal(signedInWithin(real.password, WINDOW, signedInAt + WINDOW + 1000), false)
  assert.equal(signedInWithin(real.recovery, WINDOW, signedInAt + 1000), false, 'a session made by opening an email link proves nothing here')
  assert.equal(signedInWithin({ amr: [{ method: 'password' }] }, WINDOW, signedInAt), false, 'no recorded time fails closed')
  assert.equal(signedInWithin({ amr: [{ method: 'password', timestamp: 'x' }] }, WINDOW, signedInAt), false)
  assert.equal(signedInWithin({ amr: 'password' }, WINDOW, signedInAt), false)
  assert.equal(signedInWithin(null, WINDOW, signedInAt), false)
  assert.equal(signedInWithin(real.password, WINDOW, signedInAt - 10 * 60_000), false, 'a sign-in claimed to be from the future')
  assert.equal(lastPrimarySignIn({ amr: [{ method: 'otp', timestamp: 5 }, { method: 'password', timestamp: 100 }, { method: 'oauth', timestamp: 200 }] }), 200_000, 'the latest primary sign-in counts')
})

test('Q-01: the email change checks it on the server before reading the address, keeps the dual confirmation, and the dialog offers the ordinary sign-out', () => {
  const action = readFileSync(new URL('../../app/auth/email-change.ts', import.meta.url), 'utf8')
  const from = action.indexOf('export async function requestEmailChange')
  const at = (needle) => action.indexOf(needle, from)
  assert.ok(at('signedInWithin(') > 0 && at('signedInWithin(') < at('emailField.safeParse'), 'the check comes before the address is read')
  assert.ok(at('emailField.safeParse') < at('supabase.auth.updateUser({ email'), 'and before the change is requested')
  assert.match(action, /signInAgain: true/)
  assert.match(action, /import \{ RECENT_SIGN_IN_MS, signedInWithin \} from '@\/lib\/auth\/session-kind'/)
  assert.equal(RECENT_SIGN_IN_MS, 30 * 60 * 1000)
  const dialog = readFileSync(new URL('../../components/settings/EmailSettings.tsx', import.meta.url), 'utf8')
  assert.match(dialog, /signOutThisDevice/, 'signing out and in again uses the one existing way, and no new mechanism')
  assert.match(dialog, /We send a link to your current address and one to the new address/, 'the dual confirmation is unchanged')
})
