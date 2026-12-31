// Structural guards for the password recovery design (AUTH-D01 to AUTH-D05, Phase 9 parallel A). The behaviour is proved against
// the real Auth server by tests/local-auth/recovery-lifecycle.mjs; these keep the design from drifting in ways only a reader
// would notice: where sessions are created, which cookie a link session may use, and what the reset form offers.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')
const walk = (dir) => readdirSync(new URL(dir, root)).flatMap((name) => {
  const rel = join(dir, name).replaceAll('\\', '/')
  return statSync(new URL(rel, root)).isDirectory() ? walk(rel) : [rel]
}).filter((path) => /\.(ts|tsx)$/.test(path))
const sources = [...walk('app'), ...walk('lib'), ...walk('components'), 'proxy.ts']

test('only the email-link action, the two code actions and the OAuth callback turn a link or code into a session', () => {
  const minting = /\.(verifyOtp|exchangeCodeForSession|setSession|signInWithOtp|signInWithIdToken|signInAnonymously)\(/
  const hits = sources.filter((path) => minting.test(read(path)))
  // lib/demo/routes.server.ts is the public demo's account chooser (TD-01b). It is reachable only in Demo Mode, below.
  assert.deepEqual(hits.sort(), ['app/auth/actions.ts', 'app/auth/callback/route.ts', 'app/auth/confirm/actions.ts', 'lib/accounts/connecting.server.ts', 'lib/demo/routes.server.ts'])
  // The way back from Google or Discord with an account to connect (V2.3.7): the exchange proves which browser it is, and its session ends at once, unkept.
  const connecting = read('lib/accounts/connecting.server.ts')
  assert.match(connecting, /setAll: \(\) => \{\} \}/, 'no session reaches the browser')
  assert.match(connecting, /exchangeCodeForSession\(code\)\n[^\n]*return 'failed'\n\s*await aside\.auth\.signOut\(\{ scope: 'local' \}\)/)
})

test('an email code opens no ordinary session: it proves the address, and a password signs in (FT-0380)', () => {
  const actions = read('app/auth/actions.ts')
  const body = (name) => { const from = actions.indexOf(`export async function ${name}`); return actions.slice(from, actions.indexOf('\n}\n', from)) }
  assert.equal(actions.match(/\.verifyOtp\(/g).length, 2)
  const confirm = body('confirmSignupCode')
  assert.match(confirm, /const link = createLinkOnlyClient\(\)\n[^\n]*await link\.auth\.verifyOtp\(\{ type: 'signup'/, 'verified by the client that keeps nothing')
  assert.ok(confirm.indexOf('link.auth.signOut(') > 0 && confirm.indexOf('link.auth.signOut(') < confirm.indexOf('createSupabaseServerClient()'), 'its session ends before the ordinary client exists')
  assert.match(confirm, /signInWithPassword\(\{ email: email\.data, password: password\.data \}\)/)
  const reset = body('resetWithCode')
  assert.match(reset, /const supabase = await createRecoveryClient\(\)\n[^\n]*await supabase\.auth\.verifyOtp\(\{ type: 'recovery'/, 'kept only in the isolated recovery cookie')
  assert.ok(reset.indexOf('chosenPassword(form)') < reset.indexOf('verifyOtp('), 'the passwords are checked before the code is spent')
  assert.ok(reset.indexOf('isLinkOnlySession(') < reset.indexOf('updateUser('))
  assert.doesNotMatch(reset, /createSupabaseServerClient|signInWithPassword|claimLegacyIdentities/)
})

test('the demo sign-in that mints sessions is reachable only through the two Demo Mode routes, each gated first', () => {
  const importers = sources.filter((path) => path !== 'lib/demo/routes.server.ts' && /lib\/demo\/routes\.server/.test(read(path)))
  assert.deepEqual(importers.sort(), ['app/auth/demo/reset/route.ts', 'app/auth/demo/route.ts'])
  for (const path of importers) {
    const route = read(path)
    assert.doesNotMatch(route, /^import[^\n]*routes\.server/m, `${path} must not import the demo sign-in statically`)
    const handlers = route.split(/export async function /).slice(1)
    assert.ok(handlers.length > 0)
    for (const handler of handlers) {
      if (!/routes\.server/.test(handler)) continue
      assert.ok(handler.indexOf('if (!isDemoMode())') !== -1 && handler.indexOf('if (!isDemoMode())') < handler.indexOf('routes.server'),
        `${path}: Demo Mode is checked before the demo sign-in is loaded`)
    }
  }
})

test('a password is changed only by the reset action, from a recovery session', () => {
  const hits = sources.filter((path) => /updateUser\(\s*\{\s*password/.test(read(path)))
  assert.deepEqual(hits, ['app/auth/actions.ts'])
  const actions = read('app/auth/actions.ts')
  const reset = actions.slice(actions.indexOf('export async function resetPassword'), actions.indexOf('export async function cancelRecovery'))
  assert.match(reset, /getRecoverySession\(\)/)
  assert.doesNotMatch(reset, /getAuthenticatedUser|createSupabaseServerClient/)
  assert.match(reset, /endRecoverySession\(/, 'the recovery session is ended when the reset completes')
  const end = read('lib/supabase/link-session.ts')
  const endBody = end.slice(end.indexOf('export async function endRecoverySession'), end.indexOf('export async function getRecoverySession'))
  assert.match(endBody, /signOut\(\{ scope: 'local' \}\)/, 'revokes this session only, never the account\'s other sessions')
  assert.doesNotMatch(endBody, /scope: 'global'|scope: 'others'/)
  assert.match(endBody, /startsWith\(`\$\{RECOVERY_COOKIE\}\.`\)/, 'every chunk of the recovery cookie is removed, whatever Auth answered')
  assert.match(endBody, /revoked = !error/, 'a revocation error is reported, never reported as success')
  assert.match(reset, /redirect\('\/auth\/login\?notice=password_updated'\)/, 'a completed reset returns to sign-in, never to the application')
  assert.doesNotMatch(reset, /profileSetupDestination|withUsernameStep|claimLegacyIdentities/, 'a reset claims and onboards nothing')
})

test('opening an email link changes nothing: the page only shows a button', () => {
  const page = read('app/auth/confirm/page.tsx')
  assert.doesNotMatch(page, /supabase\.auth|createRecoveryClient|createLinkOnlyClient|createSupabaseServerClient|verifyOtp/,
    'a mail scanner that opens the link reaches no Auth call')
  assert.ok(!sources.includes('app/auth/confirm/route.ts'), 'no GET handler may return to consume the token')
  const form = read('app/auth/confirm/ConfirmLinkForm.tsx')
  assert.doesNotMatch(form, /useEffect|requestSubmit|\.submit\(|autoFocus/, 'nothing presses the button for the member')
})

test('the email-link action keeps link sessions out of the ordinary cookie and never claims or onboards', () => {
  const route = read('app/auth/confirm/actions.ts')
  assert.doesNotMatch(route, /createSupabaseServerClient|getAuthenticatedUser/, 'it does not use the ordinary session client')
  assert.doesNotMatch(route, /claimLegacyIdentities|profileSetupDestination/, 'a link is not a sign-in: no claims, no onboarding')
  assert.match(route, /createRecoveryClient\(\)/)
  assert.match(route, /createLinkOnlyClient\(\)/)
  assert.match(route, /isLinkOnlySession/)
  assert.match(route, /parseEmailLink\(/)
  assert.match(read('lib/auth/email-link.ts'), /EMAIL_LINK_TYPES = \['signup', 'email', 'recovery', 'email_change'\]/)
})

test('the OAuth callback refuses a session without a primary credential before it claims anything', () => {
  const route = read('app/auth/callback/route.ts')
  assert.ok(route.indexOf('hasPrimaryCredential') > 0 && route.indexOf('hasPrimaryCredential(') < route.indexOf('claimLegacyIdentities(supabase)'))
})

test('the recovery cookie is its own name, httpOnly, short lived and scoped to the reset page', () => {
  const linkModule = read('lib/supabase/link-session.ts')
  assert.match(linkModule, /RECOVERY_COOKIE = 'st-recovery'/)
  assert.match(linkModule, /RECOVERY_PATH = '\/auth\/reset-password'/)
  assert.match(linkModule, /RECOVERY_MAX_AGE_SECONDS = 30 \* 60/)
  assert.match(linkModule, /httpOnly: true/)
  assert.match(linkModule, /sameSite: 'lax'/)
  assert.doesNotMatch(linkModule, /createSupabaseServerClient/)
  // The ssr library forces its own 400-day maxAge, so the module must set the lifetime itself (found by the real-Auth suite, LR-90b).
  assert.match(linkModule, /maxAge: RECOVERY_MAX_AGE_SECONDS/)
})

test('the session check trusts only an ordinary sign-in in the proxy, server code and the account shell', () => {
  assert.match(read('lib/supabase/proxy.ts'), /isAuthenticated = [^\n]*hasPrimaryCredential\(claims\)/)
  const server = read('lib/supabase/server.ts')
  assert.match(server, /hasPrimaryCredential\(claims\.claims\)/)
  // The account shell and the unread count share one check, and neither opens a session or reads its claims beside it.
  assert.match(read('lib/supabase/server.ts'), /claims\.is_anonymous !== true && hasPrimaryCredential\(claims\)\) return \{ supabase, userId: claims\.sub \}\n/)
  assert.match(read('lib/auth/signed-in-member.ts'), /=> claimedMember\(\)\)/)
  for (const file of ['lib/auth/account.ts', 'lib/notifications/unread.server.ts']) {
    assert.match(read(file), /await signedInMember\(\)/)
    assert.doesNotMatch(read(file), /getClaims|createSupabaseServerClient|auth\.get(?:User|Session)/)
  }
})

test('the reset page shows the form only for a recovery session and the form offers no way Home', () => {
  const page = read('app/auth/reset-password/page.tsx')
  assert.match(page, /getRecoverySession\(\)/)
  assert.doesNotMatch(page, /getAuthenticatedUser/)
  const form = read('app/auth/AuthForm.tsx')
  assert.match(form, /mode === 'reset' && \(\s*\/\/[^\n]*\n\s*<form action=\{cancelRecovery\}>/, 'Back on the reset form ends the recovery session')
  assert.match(form, /mode !== 'login' && mode !== 'reset' && \(/, 'the plain Back link is not offered on the reset form')
  assert.doesNotMatch(page, /signedIn/)
})

test('the login page names the completed step and every notice it can be sent', () => {
  const login = read('app/auth/login/page.tsx')
  for (const key of ['password_updated', 'email_confirmed', 'email_changed']) assert.match(login, new RegExp(key))
  const confirm = read('app/auth/confirm/actions.ts')
  for (const key of ['email_confirmed', 'email_changed']) assert.match(confirm, new RegExp(key))
  assert.match(read('app/auth/actions.ts'), /notice=password_updated/)
})

test('a reset form failure says what to change, not what the server said', () => {
  const actions = read('app/auth/actions.ts')
  assert.match(actions, /same_password/)
  assert.match(actions, /weak_password/)
  assert.doesNotMatch(actions, /error\.message/, 'no Auth error text reaches the page')
})
