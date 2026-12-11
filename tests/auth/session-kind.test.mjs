// The one rule for what an ordinary member session is (AUTH-D02, Phase 9 parallel A): a primary credential in amr.
// The TypeScript rule (proxy, server code) and the SQL rule (MIG-056) must stay identical.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { chainFile } from '../helpers/database/migration-source.mjs'

const { PRIMARY_AUTH_METHODS, authMethods, hasPrimaryCredential, isLinkOnlySession } = await import('../../lib/auth/session-kind.ts')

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
