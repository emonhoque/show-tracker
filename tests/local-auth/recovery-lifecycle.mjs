// Password recovery and email-link sessions, through the application's real code and the real local Auth server
// (Phase 9 parallel assignment A, AUTH-D01 to AUTH-D05). Called by localreg.mjs with its helpers; not run on its own.
//
// What is real: GoTrue, PostgREST and Postgres (the throwaway stack), the root proxy (lib/supabase/proxy.ts), the email-link
// action (app/auth/confirm), the server actions (app/auth/actions.ts), getAuthenticatedUser and the API route handlers.
// What is stubbed: only the framework edges a Node process does not have: next/headers (a cookie jar that honours path, expiry
// and deletion like a browser) and redirect() (throws, as Next does). Synthetic accounts only (example.test).
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'


/** A browser: a cookie jar that sends cookies by path and drops expired or emptied ones. */
export class Browser {
  jar = new Map()
  path = '/'
  store(name, value, options = {}) {
    const path = options.path ?? '/'
    if (value === '' || (typeof options.maxAge === 'number' && options.maxAge <= 0) || (options.expires && new Date(options.expires) < new Date())) {
      this.jar.delete(`${name}|${path}`)
    } else this.jar.set(`${name}|${path}`, { name, value, path, maxAge: options.maxAge, httpOnly: options.httpOnly })
  }
  sent(pathname) {
    return [...this.jar.values()].filter((c) => (c.path === '/' ? true : pathname === c.path || pathname.startsWith(c.path + '/')))
  }
  header(pathname) { return this.sent(pathname).map((c) => `${c.name}=${c.value}`).join('; ') }
  names() { return [...this.jar.values()].map((c) => `${c.name}@${c.path}`).sort() }
  /** No session of any kind: at most the address just confirmed, for the sign-in page alone (lib/auth/known-address.ts). */
  onlyRemembers(email) {
    const kept = [...this.jar.values()]
    return kept.length === 1 && kept[0].name === 'st-known-address' && kept[0].path === '/auth/login' && kept[0].httpOnly === true && kept[0].maxAge === 600 && kept[0].value === email.toLowerCase()
  }
  has(prefix) { return [...this.jar.values()].some((c) => c.name.startsWith(prefix)) }
  /** Session tokens held under a cookie name (chunk-aware), as @supabase/ssr stores them. */
  session(name) {
    const parts = [...this.jar.values()].filter((c) => c.name === name || c.name.startsWith(name + '.')).sort((a, b) => a.name.localeCompare(b.name))
    if (!parts.length) return null
    const raw = parts.map((c) => c.value).join('')
    const body = raw.startsWith('base64-') ? Buffer.from(raw.slice(7), 'base64url').toString() : decodeURIComponent(raw)
    return JSON.parse(body)
  }
  applyResponse(res) {
    for (const c of res.cookies?.getAll?.() ?? []) this.store(c.name, c.value, c)
  }
}

let installed = false
export async function install(ctx) {
  if (installed) return
  installed = true
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: ctx.API, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ctx.PUB, SUPABASE_URL: ctx.API, SUPABASE_SECRET_KEY: ctx.SEC,
  })
  delete process.env.VERCEL; delete process.env.VERCEL_ENV
  // An earlier section (LR-79) imported lib/supabase/admin.ts under a project-guard stub that reads this global; the module stays cached, so the
  // application's real secret-key client now reads the key from here as well.
  globalThis.localAuditKey = ctx.SEC
  const stubs = {
    'server-only': '',
    'next/headers': `
      export const cookies = async () => {
        const w = globalThis.__lifecycleBrowser
        return {
          getAll: () => w.sent(w.path).map((c) => ({ name: c.name, value: c.value })),
          get: (name) => { const c = w.sent(w.path).find((x) => x.name === name); return c && { name: c.name, value: c.value } },
          set: (a, b, c) => (typeof a === 'string' ? w.store(a, b, c) : w.store(a.name, a.value, a)),
          delete: (name) => w.store(name, '', { path: '/' }),
        }
      }
      export const headers = async () => new Headers({ origin: 'http://127.0.0.1:3000', ...(globalThis.__lifecycleBrowser.page ? { 'x-show-tracker-member': globalThis.__lifecycleBrowser.page } : {}) })`,
    'next/navigation': `export function redirect(path) { const e = new Error('NEXT_REDIRECT'); e.digest = 'NEXT_REDIRECT'; e.location = String(path); throw e }`,
  }
  registerHooks({
    resolve(specifier, context, next) {
      return stubResolution(stubs, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
    },
  })
  await import('../helpers/app/load-app-typescript.mjs')
}

export async function recoveryLifecycle(ctx) {
  const { rec, psql, rows, one, auth, http, API, rand, pause, clearMail, mailLink, addInvitation, provision, password, signIn } = ctx
  await install(ctx)
  const base = new URL('../../', import.meta.url).href
  const load = (path) => import(new URL(path, base).href)
  const { NextRequest } = await import('next/server.js')
  const proxy = await load('lib/supabase/proxy.ts')
  const confirm = await load('app/auth/confirm/actions.ts')
  const actions = await load('app/auth/actions.ts')
  const linkSession = await load('lib/supabase/link-session.ts')
  const serverLib = await load('lib/supabase/server.ts')
  const profileRoute = await load('app/api/profile/route.ts')

  const origin = 'http://127.0.0.1:3000'
  /** Where a redirect goes, as a path: NextRequest normalises the host, which is not what is under test. */
  const where = (location) => { if (!location) return null; const u = new URL(location, origin); return u.pathname + u.search }
  const stand = (world, path = '/') => { globalThis.__lifecycleBrowser = world; world.path = path }
  const redirectOf = async (fn) => { try { const v = await fn(); return { returned: v } } catch (e) { if (e?.digest === 'NEXT_REDIRECT') return { redirect: e.location }; throw e } }
  /** A page or API request the way a deployment serves it: the proxy first, then the handler when the proxy lets it through. `world.page`: the member the page was made for. */
  async function request(world, method, path, handlers, sent) {
    const url = new URL(path, origin)
    stand(world, url.pathname)
    const headers = { ...(world.header(url.pathname) ? { cookie: world.header(url.pathname) } : {}), ...(world.page ? { 'x-show-tracker-member': world.page } : {}) }
    const req = new NextRequest(url, { method, headers, ...(sent ? { body: sent } : {}) })
    const gate = await proxy.updateSession(req)
    world.applyResponse(gate)
    if (gate.headers.get('x-middleware-next') !== '1') return { status: gate.status, location: where(gate.headers.get('location')), gated: true }
    const handler = handlers?.[method]
    if (!handler) return { status: 200, passed: true, gated: false }
    const res = await handler(req)
    world.applyResponse(res)
    return { status: res.status, location: where(res.headers.get('location')), body: await res.clone().text().catch(() => ''), gated: false }
  }
  /** Opens an email link at /auth/confirm and presses the page's button; returns where the browser is sent. */
  async function openLink(world, tokenHash, type, extra = '') {
    const url = new URL(`/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=${type}${extra}`, origin)
    const opened = await request(world, 'GET', url.pathname + url.search)
    if (opened.gated) return `opening was refused: ${opened.status} ${opened.location}`
    return pressLink(world, tokenHash, type, url.searchParams.get('next'))
  }
  /** The button alone. The page itself calls nothing (tests/auth/recovery-boundaries.test.mjs). */
  async function pressLink(world, tokenHash, type, next) {
    stand(world, '/auth/confirm')
    const fields = { token_hash: tokenHash, type, ...(next ? { next } : {}) }
    const result = await redirectOf(() => confirm.confirmEmailLink('', form(fields)))
    return result.redirect ? where(result.redirect) : `stayed: ${result.returned}`
  }
  /** A fresh recovery email for `email`; the throttle on repeated requests for one account is cleared (throwaway database). */
  async function recoveryToken(email, type = 'recovery') {
    psql(`update auth.users set recovery_sent_at = now() - interval '5 minutes' where email = '${email.toLowerCase()}'`)
    await clearMail()
    const r = await auth('/recover', { method: 'POST', body: { email } })
    if (r.status !== 200) throw new Error('recover failed ' + r.status)
    const mail = await mailLink(email)
    const url = new URL(mail.link)
    return { hash: url.searchParams.get('token'), type: url.searchParams.get('type') ?? type }
  }
  const form = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f }
  const refreshWorks = async (refresh) => (await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: refresh } })).status === 200
  const userAs = async (token) => (await http(API, '/auth/v1/user', { token })).status

  // ---- Fixture: a member who has signed in before (so a recovery has an account to act on) ---------------------------------
  const email = `recover-${rand()}@example.test`, token = 'tok-' + rand(12)
  addInvitation(email, token)
  const member = await provision(email, { token })
  const memberId = member.signIn.id
  psql(`insert into public.legacy_identities (legacy_name) values ('Recovery Fixture Legacy') on conflict do nothing`)
  const ordinaryCookie = 'sb-127-auth-token' // @supabase/ssr storage key for http://127.0.0.1

  // ---- LR-90 the owner's scenario: link, form, rejected password, the form's own Back control -----------------------------
  const world = new Browser()
  const t1 = await recoveryToken(email)
  const landed = await openLink(world, t1.hash, 'recovery')
  rec('LR-90a', 'a recovery link lands on the reset form and keeps its session in the isolated recovery cookie only: no ordinary session cookie exists (the reported defect set one)',
    landed === '/auth/reset-password' && world.names().every((n) => n.startsWith('st-recovery') && n.endsWith('@/auth/reset-password')) && !world.has('sb-'), `${landed} ${world.names().join(',')}`)
  const recoveryCookie = [...world.jar.values()].find((c) => c.name.startsWith('st-recovery'))
  rec('LR-90b', 'the recovery cookie is httpOnly, scoped to the reset page, and short lived (30 minutes)',
    recoveryCookie?.httpOnly === true && recoveryCookie?.path === '/auth/reset-password' && recoveryCookie?.maxAge === 1800, JSON.stringify({ ...recoveryCookie, value: undefined }))
  const home = await request(world, 'GET', '/')
  rec('LR-90c', 'Home, a protected page, sends the browser to sign in: the recovery session is not a member session', home.gated && home.status === 307 && /^\/auth\/login/.test(home.location), `${home.status} ${home.location}`)
  const apiProfile = await request(world, 'GET', '/api/profile', profileRoute)
  rec('LR-90d', 'a protected API route answers 401 to the recovery session', apiProfile.status === 401, String(apiProfile.status))
  stand(world, '/')
  const asMember = await serverLib.getAuthenticatedUser()
  stand(world, '/auth/reset-password')
  const asRecovery = await linkSession.getRecoverySession()
  stand(world, '/')
  const recoveryAtHome = await linkSession.getRecoverySession()
  rec('LR-90e', 'server code never sees the recovery session as a member (getAuthenticatedUser is null), the reset page sees it, and the cookie is not even sent to other paths',
    asMember.user === null && asRecovery.user?.id === memberId && recoveryAtHome.user === null && !world.sent('/').some((c) => c.name.startsWith('st-recovery')))
  // The rejected password, then the form's own Back control.
  stand(world, '/auth/reset-password')
  const tooShort = await actions.resetPassword('', form({ password: 'Eleven-Ch1!', confirmation: 'Eleven-Ch1!' }))
  const mismatch = await actions.resetPassword('', form({ password: 'Different-' + rand(6), confirmation: 'Another-' + rand(6) }))
  const sameAsCurrent = await actions.resetPassword('', form({ password: member.pass, confirmation: member.pass }))
  const sessionBefore = world.session('st-recovery')
  rec('LR-90f', 'validation failures keep the member on the form with a specific message, the recovery session intact: too short (11 characters; minimum 12, DEC-390), mismatched, and the same as the current password (what a reused test password produces)',
    /at least 12/.test(tooShort.toString()) && /do not match/.test(mismatch.toString()) && /different from your current/.test(sameAsCurrent.toString()) && Boolean(sessionBefore?.refresh_token),
    JSON.stringify({ tooShort, mismatch, sameAsCurrent }))
  const back = await redirectOf(() => actions.cancelRecovery())
  const afterBack = await request(world, 'GET', '/')
  rec('LR-90g', 'the form\'s Back control returns to the sign-in page, clears the recovery cookie, and the member is still not signed in afterwards',
    back.redirect === '/auth/login' && !world.has('st-recovery') && !world.has('sb-') && afterBack.gated && /^\/auth\/login/.test(afterBack.location), `${back.redirect} ${world.names().join(',') || 'no cookies'}`)
  rec('LR-90h', 'Back also revokes the recovery session on the Auth server: its refresh token and access token no longer work',
    !(await refreshWorks(sessionBefore.refresh_token)) && (await userAs(sessionBefore.access_token)) >= 400, `user ${await userAs(sessionBefore.access_token)}`)

  // ---- LR-91 the Data API and RPC with the recovery session's own tokens -------------------------------------------------
  const world2 = new Browser()
  const t2 = await recoveryToken(email)
  await openLink(world2, t2.hash, 'recovery')
  const rs = world2.session('st-recovery')
  const ownRows = await http(API, `/rest/v1/profiles?select=id&id=eq.${memberId}`, { token: rs.access_token })
  const claimRpc = await http(API, '/rest/v1/rpc/claim_my_legacy_identities', { method: 'POST', body: {}, token: rs.access_token })
  const asPassword = await http(API, `/rest/v1/profiles?select=id&id=eq.${memberId}`, { token: member.signIn.token })
  rec('LR-91a', 'Data API: the recovery session reads none of its own account\'s rows, where the same account signed in with a password reads them',
    Array.isArray(ownRows.json) && ownRows.json.length === 0 && asPassword.json?.length === 1, `${JSON.stringify(ownRows.json)?.slice(0, 60)} vs ${asPassword.json?.length}`)
  rec('LR-91b', 'RPC: claim_my_legacy_identities answers not_authenticated to the recovery session and attaches nothing', claimRpc.json?.status === 'not_authenticated', JSON.stringify(claimRpc.json))
  const writeAttempt = await http(API, `/rest/v1/profiles?id=eq.${memberId}`, { method: 'PATCH', body: { bio: 'changed by a recovery session' }, token: rs.access_token })
  const bioNow = one(`select bio from public.profiles where id = '${memberId}'`).bio
  rec('LR-91c', 'Data API: a recovery session cannot write (the profile is unchanged)', bioNow !== 'changed by a recovery session', `${writeAttempt.status}`)

  // ---- LR-92 completing the reset ---------------------------------------------------------------------------------------------
  stand(world2, '/auth/reset-password')
  // Exactly the minimum length (12, DEC-390): accepted by the application and by the Auth server.
  const newPass = 'R-' + rand(3) + '-a1!'
  const done = await redirectOf(() => actions.resetPassword('', form({ password: newPass, confirmation: newPass })))
  rec('LR-92a', 'a completed reset sends the member to sign in with a confirmation, and creates no ordinary session',
    done.redirect === '/auth/login?notice=password_updated' && !world2.has('sb-') && !world2.has('st-recovery'), `${done.redirect} ${world2.names().join(',') || 'no cookies'}`)
  rec('LR-92b', 'the recovery session is revoked on completion (it would otherwise stay valid after the password change)', !(await refreshWorks(rs.refresh_token)) && (await userAs(rs.access_token)) >= 400)
  const oldFails = await signIn(email, member.pass)
  const newWorks = await signIn(email, newPass)
  rec('LR-92c', 'the new 12-character password signs in as the same account and the old one no longer does', oldFails.status >= 400 && newWorks.status === 200 && newWorks.id === memberId)
  const stillGated = await request(world2, 'GET', '/')
  rec('LR-92d', 'after the reset the browser is still not signed in until it signs in', stillGated.gated && /^\/auth\/login/.test(stillGated.location))
  member.pass = newPass

  // ---- LR-93 sign-in through the real action, then the claim and member access --------------------------------------------------
  const world3 = new Browser()
  stand(world3, '/auth/login')
  const signedIn = await redirectOf(() => actions.login('', form({ email, password: member.pass, next: '/' })))
  stand(world3, '/')
  const nowMember = await serverLib.getAuthenticatedUser()
  const memberHome = await request(world3, 'GET', '/api/profile', profileRoute)
  rec('LR-93a', 'a password sign-in through the real login action sets the ordinary session cookie, and the member reaches a protected API route',
    typeof signedIn.redirect === 'string' && world3.has(ordinaryCookie) && nowMember.user?.id === memberId && memberHome.status === 200, `${signedIn.redirect} ${memberHome.status} ${memberHome.status === 200 ? '' : memberHome.body?.slice(0, 80)}`)

  // ---- LR-94 an existing sign-in is untouched by a recovery link opened on the same browser ----------------------------------
  const ordinaryBefore = world3.session(ordinaryCookie)
  const t3 = await recoveryToken(email)
  const landed3 = await openLink(world3, t3.hash, 'recovery')
  const ordinaryAfter = world3.session(ordinaryCookie)
  stand(world3, '/')
  const stillMember = await serverLib.getAuthenticatedUser()
  stand(world3, '/auth/reset-password')
  const recoveryToo = await linkSession.getRecoverySession()
  rec('LR-94a', 'an already signed-in member who opens a recovery link keeps their ordinary session (same tokens, still a member) and gets a separate recovery session for the form',
    landed3 === '/auth/reset-password' && ordinaryAfter?.refresh_token === ordinaryBefore?.refresh_token && stillMember.user?.id === memberId && recoveryToo.user?.id === memberId)
  const rToken = world3.session('st-recovery')
  rec('LR-94b', 'the two sessions are different sessions of the same account', rToken.access_token !== ordinaryAfter.access_token && rToken.refresh_token !== ordinaryAfter.refresh_token)
  // The ordinary (password) session cannot be used at the reset form: only an email-link session can.
  const world4 = new Browser()
  world4.store('st-recovery', world3.jar.get(`${ordinaryCookie}|/`).value, { path: '/auth/reset-password', httpOnly: true })
  stand(world4, '/auth/reset-password')
  const forged = await linkSession.getRecoverySession()
  const forgedReset = await actions.resetPassword('', form({ password: password(), confirmation: 'x' }))
  const forgedReset2 = await (async () => { const p = password(); return actions.resetPassword('', form({ password: p, confirmation: p })) })()
  rec('LR-94c', 'a password session placed in the recovery cookie is refused: the reset form cannot change a password from an ordinary sign-in',
    forged.user === null && /expired|do not match/.test(String(forgedReset)) && /expired/.test(String(forgedReset2)), `${forged.user?.id ?? 'null'} ${forgedReset2}`)
  // Finish this reset (password change revokes the account's other sessions on this Auth version).
  stand(world3, '/auth/reset-password')
  const p94 = password()
  await redirectOf(() => actions.resetPassword('', form({ password: p94, confirmation: p94 })))
  member.pass = p94
  rec('LR-94d', 'completing a reset ends the account\'s other sessions on this Auth server (platform behaviour: an earlier sign-in must sign in again; hosted to be confirmed)',
    !(await refreshWorks(ordinaryBefore.refresh_token)))

  // ---- LR-95 the link type is not trusted: a recovery token under another type, and the other link types ---------------------------
  {
    const w = new Browser()
    const t = await recoveryToken(email)
    const landed95 = await openLink(w, t.hash, 'email')
    const gated = await request(w, 'GET', '/')
    rec('LR-95-email', 'a recovery token presented as type=email verifies at Auth (the path an edited link would take) but never becomes an ordinary session: nothing is kept but the address for the sign-in page',
      /^\/auth\/login\?notice=email_confirmed/.test(landed95) && w.onlyRemembers(email) && gated.gated, `${landed95} ${w.names().join(',') || 'no cookies'}`)
    const w2 = new Browser()
    const t2m = await recoveryToken(email)
    const landedMagic = await openLink(w2, t2m.hash, 'magiclink')
    rec('LR-95-magiclink', 'type=magiclink is not an accepted link type: refused with the invalid-link notice, no cookie of any kind', landedMagic === '/auth/login?error=link_invalid_or_expired' && w2.names().length === 0, landedMagic)
  }
  // Signup confirmation: confirms the address, signs nobody in, and the account then signs in by password.
  const emailS = `confirm-${rand()}@example.test`, tokS = 'tok-' + rand(12), passS = password()
  addInvitation(emailS, tokS)
  await clearMail()
  await auth('/signup', { method: 'POST', body: { email: emailS, password: passS, data: { invite_token: tokS } } })
  const mailS = await mailLink(emailS)
  const urlS = new URL(mailS.link)
  const wS = new Browser()
  const whereS = await openLink(wS, urlS.searchParams.get('token'), urlS.searchParams.get('type') === 'signup' ? 'signup' : 'email')
  const confirmedAt = one(`select email_confirmed_at from auth.users where email = '${emailS.toLowerCase()}'`).email_confirmed_at
  rec('LR-95-signup', 'a signup confirmation link confirms the address and sends the new member to sign in with a notice, without a session',
    /^\/auth\/login\?notice=email_confirmed/.test(whereS) && Boolean(confirmedAt) && wS.onlyRemembers(emailS), `${whereS}`)
  stand(wS, '/auth/login')
  const firstLogin = await redirectOf(() => actions.login('', form({ email: emailS, password: passS, next: '/' })))
  rec('LR-95-signin', 'the new member then signs in by password and reaches onboarding (profile setup), the ordinary route to a first session',
    /setup-profile/.test(firstLogin.redirect ?? '') && wS.has(ordinaryCookie), String(firstLogin.redirect))

  // ---- LR-96 replay, expiry, garbage -----------------------------------------------------------------------------------------
  const t4 = await recoveryToken(email)
  const wR = new Browser()
  const first = await openLink(wR, t4.hash, 'recovery')
  const replay = await openLink(new Browser(), t4.hash, 'recovery')
  rec('LR-96a', 'a recovery link works once: opening it again is refused with the invalid-or-expired notice', first === '/auth/reset-password' && replay === '/auth/login?error=link_invalid_or_expired', replay)
  const t5 = await recoveryToken(email)
  psql(`update auth.users set recovery_sent_at = now() - interval '3 hours' where email = '${email.toLowerCase()}'`)
  const expired = await openLink(new Browser(), t5.hash, 'recovery')
  rec('LR-96b', 'an expired recovery link is refused and creates no cookie', expired === '/auth/login?error=link_invalid_or_expired', expired)
  const garbage = await openLink(new Browser(), 'a'.repeat(64), 'recovery')
  const badType = await openLink(new Browser(), t4.hash, 'invite')
  rec('LR-96c', 'an unknown token and an unsupported link type are refused', garbage === '/auth/login?error=link_invalid_or_expired' && badType === '/auth/login?error=link_invalid_or_expired')

  // ---- LR-97 abandonment: the session lapses with its cookie, nothing else is granted ---------------------------------------------
  const wA = new Browser()
  const t6 = await recoveryToken(email)
  await openLink(wA, t6.hash, 'recovery')
  for (const [k, c] of [...wA.jar]) if (c.name.startsWith('st-recovery')) wA.jar.delete(k) // the browser drops it after 30 minutes
  stand(wA, '/auth/reset-password')
  const lapsed = await linkSession.getRecoverySession()
  const lapsedReset = await actions.resetPassword('', form({ password: password(), confirmation: 'mismatch-' + rand(4) }))
  const lapsedGate = await request(wA, 'GET', '/')
  rec('LR-97', 'an abandoned recovery (cookie gone) leaves nothing usable: no recovery session, no access to protected pages',
    lapsed.user === null && lapsedGate.gated, String(lapsedReset))

  // ---- LR-98 a second tab: finishing in one tab leaves the other with an expired message -----------------------------------------
  const wT = new Browser()
  const t7 = await recoveryToken(email)
  await openLink(wT, t7.hash, 'recovery')
  const tabA = [...wT.jar.entries()].map(([k, v]) => [k, { ...v }])
  stand(wT, '/auth/reset-password')
  const p98 = password()
  await redirectOf(() => actions.resetPassword('', form({ password: p98, confirmation: p98 })))
  member.pass = p98
  const wTabB = new Browser()
  for (const [k, v] of tabA) wTabB.jar.set(k, v) // the same cookie, still in the other tab's browser state
  stand(wTabB, '/auth/reset-password')
  const late = await actions.resetPassword('', form({ password: password(), confirmation: 'x' }))
  const p98b = password()
  const lateOk = await actions.resetPassword('', form({ password: p98b, confirmation: p98b }))
  rec('LR-98', 'a stale second tab cannot reuse a completed recovery: its cookie no longer works', /expired|do not match/.test(String(late)) && /expired/.test(String(lateOk)), String(lateOk))

  // ---- LR-99 invalid forms of the recovery state fail closed -------------------------------------------------------------------------
  const wF = new Browser()
  wF.store('st-recovery', 'base64-' + Buffer.from('{"not":"a session"}').toString('base64url'), { path: '/auth/reset-password' })
  stand(wF, '/auth/reset-password')
  const junk = await linkSession.getRecoverySession()
  const junkReset = await actions.resetPassword('', form({ password: password(), confirmation: 'x' }))
  const wG = new Browser()
  wG.store('st-recovery', 'garbage', { path: '/auth/reset-password' })
  stand(wG, '/auth/reset-password')
  const junk2 = await linkSession.getRecoverySession().catch(() => ({ user: null }))
  rec('LR-99', 'a malformed or forged recovery cookie fails closed: no user, and the reset action reports an expired link', junk.user === null && junk2.user === null && /expired|do not match/.test(String(junkReset)))

  // ---- LR-100 the ordinary session lifecycle keeps working under the primary-credential rule ----------------------------------------------
  const decode = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())
  const methodsOf = (jwt) => (decode(jwt).amr ?? []).map((a) => a.method ?? a)
  const w4 = new Browser()
  stand(w4, '/auth/login')
  await redirectOf(() => actions.login('', form({ email, password: member.pass, next: '/' })))
  const s0 = w4.session(ordinaryCookie)
  const refreshed = await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s0.refresh_token } })
  rec('LR-100a', 'a refreshed access token still carries the password method (a member is not locked out when the one-hour token is renewed)',
    methodsOf(s0.access_token).includes('password') && refreshed.status === 200 && methodsOf(refreshed.json.access_token).includes('password'), JSON.stringify(methodsOf(refreshed.json?.access_token ?? 'e30.e30.x')))
  // The proxy renews an expired access token itself: rewrite the cookie as an hour-old session and make a request through the real proxy.
  const s1 = w4.session(ordinaryCookie)
  const aged = { ...s1, expires_at: Math.floor(Date.now() / 1000) - 3600 }
  for (const [k, c] of [...w4.jar]) if (c.name === ordinaryCookie || c.name.startsWith(ordinaryCookie + '.')) w4.jar.delete(k)
  w4.store(ordinaryCookie, 'base64-' + Buffer.from(JSON.stringify(aged)).toString('base64url'), { path: '/' })
  const renewed = await request(w4, 'GET', '/api/profile', profileRoute)
  const s2 = w4.session(ordinaryCookie)
  rec('LR-100b', 'an expired access token is renewed by the proxy and the member keeps access (refresh token rotated, password method kept)',
    renewed.status === 200 && s2?.refresh_token && s2.refresh_token !== s1.refresh_token && methodsOf(s2.access_token).includes('password'), `${renewed.status} rotated=${s2?.refresh_token !== s1.refresh_token}`)
  // Logout.
  stand(w4, '/')
  const out = await redirectOf(() => actions.signOut())
  const afterOut = await request(w4, 'GET', '/')
  rec('LR-100c', 'sign out removes the ordinary session cookie, revokes the session on the Auth server, and Home asks for sign in again',
    out.redirect === '/auth/login' && !w4.has('sb-') && afterOut.gated && !(await refreshWorks(s2.refresh_token)), `${out.redirect} ${w4.names().join(',') || 'no cookies'}`)
  // A leftover non-member session (an email-link session in the ordinary cookie, as the old code could create) is shown the door and then removed by sign out.
  const staleSession = await auth('/verify', { method: 'POST', body: { type: 'recovery', token_hash: (await recoveryToken(email)).hash } })
  const w5 = new Browser()
  if (staleSession.json?.access_token) {
    w5.store(ordinaryCookie, 'base64-' + Buffer.from(JSON.stringify(staleSession.json)).toString('base64url'), { path: '/' })
    const gatedStale = await request(w5, 'GET', '/')
    stand(w5, '/')
    await redirectOf(() => actions.signOut())
    rec('LR-100d', 'a leftover email-link session in the ordinary cookie (from before this rule) is refused everywhere and removed by sign out',
      gatedStale.gated && !w5.has('sb-'), `${gatedStale.status} ${w5.names().join(',') || 'no cookies'}`)
  } else rec('LR-100d', 'a leftover email-link session in the ordinary cookie is refused', false, 'verify did not return a session: ' + staleSession.status)
  // Email change: the confirmation link confirms the new address and signs nobody in.
  const signedAgain = await signIn(email, member.pass)
  const newEmail = `moved-${rand()}@example.test`
  await clearMail()
  const changing = await http(API, '/auth/v1/user', { method: 'PUT', token: signedAgain.token, body: { email: newEmail } })
  const wE = new Browser()
  const landings = []
  try {
    // Both addresses get a link (double confirmation): the first confirms half, the second completes the change; neither signs anyone in.
    for (const to of [email, newEmail]) {
      const mail = await mailLink(to)
      const url = new URL(mail.link)
      landings.push(await openLink(wE, url.searchParams.get('token'), url.searchParams.get('type') ?? 'email_change'))
    }
  } catch (e) { landings.push('error ' + e.message) }
  const nowEmail = one(`select email from auth.users where id = '${memberId}'`).email
  rec('LR-100e', 'an email-change takes both confirmation links, each ends at sign in with a notice (pending, then changed), the address changes, and no session of any kind is created',
    changing.status === 200 && /email_change_pending/.test(landings[0]) && /email_changed/.test(landings[1]) && nowEmail === newEmail.toLowerCase() && wE.onlyRemembers(newEmail), `${changing.status} ${landings.join(' , ')} ${nowEmail}`)

  // ---- LR-101 an administrator's recovery session has no administrator, member or ownership rights ---------------------------------------------
  const adminEmail = `recover-admin-${rand()}@example.test`, adminTok = 'tok-' + rand(12)
  addInvitation(adminEmail, adminTok)
  const admin = await provision(adminEmail, { token: adminTok })
  const adminId = admin.signIn.id
  psql(`insert into public.app_admins (user_id) values ('${adminId}')`)
  const wAdmin = new Browser()
  await openLink(wAdmin, (await recoveryToken(adminEmail)).hash, 'recovery')
  const adminRecovery = wAdmin.session('st-recovery')
  const rpcAs = (fn, body, token) => http(API, `/rest/v1/rpc/${fn}`, { method: 'POST', body, token })
  const revisionBefore = one('select revision from private.registration_policy').revision
  const adminRead = { password: await rpcAs('admin_data_overview', {}, admin.signIn.token), recovery: await rpcAs('admin_data_overview', {}, adminRecovery.access_token) }
  const adminWrite = await rpcAs('set_registration_mode', { p_mode: 'closed', p_expected_revision: revisionBefore }, adminRecovery.access_token)
  const adminSeed = await rpcAs('admin_seed_legacy_identities', {}, adminRecovery.access_token)
  const prefsWrite = await http(API, '/rest/v1/member_preferences', { method: 'POST', body: { user_id: adminId }, token: adminRecovery.access_token })
  const adminOwnRows = await http(API, `/rest/v1/profiles?select=id&id=eq.${adminId}`, { token: adminRecovery.access_token })
  rec('LR-101a', 'an administrator\'s recovery session is refused by the administrator RPCs that the same account may call with a password session (read and policy write), the server-only seed function, and ownership-policy tables',
    adminRead.password.status === 200 && adminRead.recovery.status >= 400 && adminWrite.status >= 400 && one('select revision from private.registration_policy').revision === revisionBefore &&
    adminSeed.status >= 400 && prefsWrite.status >= 400 && Array.isArray(adminOwnRows.json) && adminOwnRows.json.length === 0 &&
    Number(one(`select count(*) c from public.member_preferences where user_id = '${adminId}'`).c) === 0,
    `overview pw ${adminRead.password.status} / recovery ${adminRead.recovery.status}; set mode ${adminWrite.status}; seed ${adminSeed.status}; prefs ${prefsWrite.status}; profile rows ${adminOwnRows.json?.length}`)

  // ---- LR-102 a refresh can never turn a link session into a primary one; the method claim is the server's signed claim ------------------------
  const methods = (jwt) => (JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).amr ?? []).map((a) => a.method ?? a)
  const refreshed1 = await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: adminRecovery.refresh_token } })
  const refreshed2 = await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: refreshed1.json?.refresh_token } })
  const afterRefresh = await rpcAs('admin_data_overview', {}, refreshed2.json?.access_token)
  const claimAfterRefresh = await rpcAs('claim_my_legacy_identities', {}, refreshed2.json?.access_token)
  rec('LR-102a', 'refreshing a recovery token (twice) keeps its method as email-link only, and the refreshed token is still refused everywhere',
    refreshed1.status === 200 && refreshed2.status === 200 && ['otp'].every((m) => methods(refreshed2.json.access_token).includes(m)) && !methods(refreshed2.json.access_token).some((m) => m === 'password' || m === 'oauth') &&
    afterRefresh.status >= 400 && claimAfterRefresh.json?.status === 'not_authenticated', JSON.stringify(methods(refreshed2.json?.access_token ?? 'e30.e30.x')))
  // The application boundary, not only the database: the refreshed token, presented as an ordinary session cookie (the strongest
  // thing a holder of the token could try), is no member to the real proxy, to getAuthenticatedUser or to a protected API route.
  const wRefreshed = new Browser()
  wRefreshed.store(ordinaryCookie, 'base64-' + Buffer.from(JSON.stringify(refreshed2.json)).toString('base64url'), { path: '/' })
  const refreshedHome = await request(wRefreshed, 'GET', '/')
  const refreshedApi = await request(wRefreshed, 'GET', '/api/profile', profileRoute)
  stand(wRefreshed, '/')
  const refreshedUser = await serverLib.getAuthenticatedUser()
  rec('LR-102c', 'the refreshed recovery token, presented as an ordinary session cookie, is no member to the application: the proxy sends Home to sign in, a protected API route answers 401, and getAuthenticatedUser is null',
    refreshed2.status === 200 && refreshedHome.gated && refreshedHome.status === 307 && /^\/auth\/login/.test(refreshedHome.location) && refreshedApi.status === 401 && refreshedUser.user === null,
    `home ${refreshedHome.status} ${refreshedHome.location}; api ${refreshedApi.status}; user ${refreshedUser.user?.id ?? null}`)
  const [h, pl, sg] = adminRecovery.access_token.split('.')
  const forgedPayload = JSON.parse(Buffer.from(pl, 'base64url').toString())
  forgedPayload.amr = [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }]
  const forgedToken = [h, Buffer.from(JSON.stringify(forgedPayload)).toString('base64url'), sg].join('.')
  const forgedCall = await rpcAs('admin_data_overview', {}, forgedToken)
  const wForged = new Browser()
  wForged.store(ordinaryCookie, 'base64-' + Buffer.from(JSON.stringify({ ...adminRecovery, access_token: forgedToken })).toString('base64url'), { path: '/' })
  const forgedGate = await request(wForged, 'GET', '/api/profile', profileRoute)
  rec('LR-102b', 'a recovery token with its method claim rewritten to password is rejected by the Data API (signature) and by the application (no member, 401)',
    forgedCall.status === 401 && forgedGate.status !== 200, `data api ${forgedCall.status}, app ${forgedGate.status}`)

  // ---- LR-103 cancelling or completing revokes the recovery session only; the already-issued access token's remaining life is not claimed revoked ----------
  const wCancel = new Browser()
  await openLink(wCancel, (await recoveryToken(adminEmail)).hash, 'recovery')
  const cancelSession = wCancel.session('st-recovery')
  const primaryRefreshBefore = (await auth('/token?grant_type=password', { method: 'POST', body: { email: adminEmail, password: admin.pass } })).json?.refresh_token
  stand(wCancel, '/auth/reset-password')
  await redirectOf(() => actions.cancelRecovery())
  const afterCancelPrimary = await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: primaryRefreshBefore } })
  const issuedAccess = { auth: await userAs(cancelSession.access_token), dataApi: (await rpcAs('admin_data_overview', {}, cancelSession.access_token)).status }
  rec('LR-103a', 'cancelling a recovery revokes the recovery session at Auth and leaves the same account\'s independent password session working; an access token issued earlier stays cryptographically valid until it expires but is refused by the database gate',
    !(await refreshWorks(cancelSession.refresh_token)) && afterCancelPrimary.status === 200 && issuedAccess.dataApi >= 400, `recovery refresh revoked; primary refresh ${afterCancelPrimary.status}; old access token: auth /user ${issuedAccess.auth}, admin rpc ${issuedAccess.dataApi}`)

  // ---- LR-103b revocation can fail: the browser still forgets the session (chunked cookie included), nothing claims it was revoked, the ordinary session is untouched ----
  const realFetch = globalThis.fetch
  const logoutDown = () => { globalThis.fetch = (input, init) => (String(input?.url ?? input).includes('/logout') ? Promise.reject(new TypeError('fetch failed')) : realFetch(input, init)) }
  const logoutUp = () => { globalThis.fetch = realFetch }
  const splitIntoChunks = (world) => {
    const [key, base] = [...world.jar].find(([, c]) => c.name === 'st-recovery')
    world.jar.delete(key)
    const half = Math.ceil(base.value.length / 2)
    world.store('st-recovery.0', base.value.slice(0, half), { path: base.path, httpOnly: true, maxAge: 1800 })
    world.store('st-recovery.1', base.value.slice(half), { path: base.path, httpOnly: true, maxAge: 1800 })
  }
  // A fresh account: the earlier email-change check moved the first fixture's address.
  const downEmail = `recover-down-${rand()}@example.test`, downTok = 'tok-' + rand(12)
  addInvitation(downEmail, downTok)
  const down = await provision(downEmail, { token: downTok })
  const downId = down.signIn.id
  const wDown = new Browser()
  stand(wDown, '/auth/login')
  await redirectOf(() => actions.login('', form({ email: downEmail, password: down.pass, next: '/' })))
  const ordinaryDown = wDown.session(ordinaryCookie)
  await openLink(wDown, (await recoveryToken(downEmail)).hash, 'recovery')
  const recoveryDown = wDown.session('st-recovery')
  splitIntoChunks(wDown)
  stand(wDown, '/auth/reset-password')
  const readsChunks = (await linkSession.getRecoverySession()).user?.id === downId
  logoutDown()
  let failedEnd, cancelled
  try {
    failedEnd = await linkSession.endRecoverySession()   // reports honestly
  } finally { logoutUp() }
  const chunksGoneAfterEnd = ![...wDown.jar.values()].some((c) => c.name.startsWith('st-recovery'))
  rec('LR-103b', 'when Auth cannot be reached, ending a recovery reports revoked:false, still removes every chunk of the recovery cookie, and leaves the ordinary session cookie untouched',
    readsChunks && failedEnd?.revoked === false && chunksGoneAfterEnd && wDown.session(ordinaryCookie)?.refresh_token === ordinaryDown.refresh_token,
    `chunks read ${readsChunks}; revoked ${failedEnd?.revoked}; cookies left ${wDown.names().join(',')}`)
  const stillValidAtAuth = await refreshWorks(recoveryDown.refresh_token)
  const gateStill = (await rpcAs('claim_my_legacy_identities', {}, recoveryDown.access_token)).json?.status === 'not_authenticated'
  rec('LR-103c', 'the failed revocation is not hidden: the session is still live at Auth (so nothing may say it was revoked), yet it reaches no member data because the database refuses a link-only token',
    stillValidAtAuth === true && gateStill, `refresh still works ${stillValidAtAuth}; claim ${gateStill ? 'not_authenticated' : 'ran'}`)
  // The Back control and a completed reset behave the same when revocation fails, and report what they can truthfully.
  const wDown2 = new Browser()
  await openLink(wDown2, (await recoveryToken(downEmail)).hash, 'recovery')
  splitIntoChunks(wDown2)
  stand(wDown2, '/auth/reset-password')
  logoutDown()
  try { cancelled = await redirectOf(() => actions.cancelRecovery()) } finally { logoutUp() }
  const wDown3 = new Browser()
  await openLink(wDown3, (await recoveryToken(downEmail)).hash, 'recovery')
  splitIntoChunks(wDown3)
  stand(wDown3, '/auth/reset-password')
  const pDown = password()
  logoutDown()
  let completedDown
  try { completedDown = await redirectOf(() => actions.resetPassword('', form({ password: pDown, confirmation: pDown }))) } finally { logoutUp() }
  const newPasswordWorks = (await signIn(downEmail, pDown)).status === 200
  rec('LR-103d', 'Back to sign in and a completed reset still end at sign in with the recovery cookie (all chunks) removed when revocation fails, and the new password works',
    cancelled?.redirect === '/auth/login' && completedDown?.redirect === '/auth/login?notice=password_updated' && wDown2.names().length === 0 && wDown3.onlyRemembers(downEmail) && newPasswordWorks,
    `${cancelled?.redirect}; ${completedDown?.redirect}; cookies ${wDown2.names().concat(wDown3.names()).join(',') || 'none'}; new password ${newPasswordWorks}`)

  // ---- LR-104 Bundle 2: a recovery session cannot claim or reconcile; a primary sign-in still does ------------------------------------------------
  const legacyId = psql(`insert into public.legacy_identities (legacy_name) values ('Recovery Claim Fixture') returning id`).split('\n')[0]
  const legacyEmail = `recover-legacy-${rand()}@example.test`, legacyTok = 'tok-' + rand(12)
  const legacyInvitation = addInvitation(legacyEmail, legacyTok)
  const legacy = await provision(legacyEmail, { token: legacyTok })
  // Mapped after the address is confirmed: confirming claims by itself (MIG-063), and this checks the sign-in paths.
  psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${legacyInvitation}', '${legacyId}')`)
  const markers = () => Number(one('select count(*) c from private.legacy_reconciliations').c)
  const markersBefore = markers()
  const wL = new Browser()
  const landedL = await openLink(wL, (await recoveryToken(legacyEmail)).hash, 'recovery')
  const recoveryL = wL.session('st-recovery')
  const claimViaRecovery = await rpcAs('claim_my_legacy_identities', {}, recoveryL.access_token)
  // Onboarding is the profile-setup page, which starts with getAuthenticatedUser and redirects to sign in without a member. The recovery cookie is not
  // even sent there; and in the worst case, the same session copied into the ordinary cookie is still not a member.
  const sentToSetup = wL.sent('/auth/setup-profile').map((c) => c.name)
  const wWorst = new Browser()
  wWorst.store(ordinaryCookie, 'base64-' + Buffer.from(JSON.stringify(recoveryL)).toString('base64url'), { path: '/' })
  stand(wWorst, '/auth/setup-profile')
  const setupUser = (await serverLib.getAuthenticatedUser()).user
  stand(wL, '/auth/reset-password')
  const mutation = await http(API, '/rest/v1/rpc/set_my_username', { method: 'POST', body: { p_username: 'recovery' + rand(3) }, token: recoveryL.access_token })
  await pause(1500)
  const stillUnclaimed = one(`select user_id from public.legacy_identities where id = '${legacyId}'`).user_id === null
  rec('LR-104a', 'a recovery session cannot claim a historical identity, schedule reconciliation, reach onboarding or run a member mutation: nothing is attached, no reconciliation marker is written',
    landedL === '/auth/reset-password' && claimViaRecovery.json?.status === 'not_authenticated' && stillUnclaimed && markers() === markersBefore && !sentToSetup.some((n) => n.startsWith('st-recovery')) && setupUser === null && mutation.status >= 400,
    `${claimViaRecovery.json?.status}; unclaimed ${stillUnclaimed}; markers ${markersBefore}->${markers()}; recovery cookie sent to setup ${sentToSetup.length > 0}; setup user ${setupUser?.id ?? null}; mutation ${mutation.status}`)
  const wL2 = new Browser()
  stand(wL2, '/auth/login')
  const legacyLogin = await redirectOf(() => actions.login('', form({ email: legacyEmail, password: legacy.pass, next: '/' })))
  await pause(2500)
  const claimedBy = one(`select user_id from public.legacy_identities where id = '${legacyId}'`).user_id
  rec('LR-104b', 'a legitimate password sign-in still claims the approved identity and starts the reconciliation (marker written), as accepted in Bundle 2',
    typeof legacyLogin.redirect === 'string' && claimedBy === legacy.signIn.id && markers() > markersBefore, `${legacyLogin.redirect}; claimed ${claimedBy === legacy.signIn.id}; markers ${markers()}`)

  // ---- LR-105 an existing primary session is preserved while an email confirmation link is used on the same browser -------------------------------
  const keepEmail = `keep-${rand()}@example.test`, keepTok = 'tok-' + rand(12)
  addInvitation(keepEmail, keepTok)
  const keep = await provision(keepEmail, { token: keepTok })
  const wK = new Browser()
  stand(wK, '/auth/login')
  await redirectOf(() => actions.login('', form({ email: keepEmail, password: keep.pass, next: '/' })))
  const keepBefore = wK.session(ordinaryCookie)
  const otherEmail = `confirm-other-${rand()}@example.test`, otherTok = 'tok-' + rand(12), otherPass = password()
  addInvitation(otherEmail, otherTok)
  await clearMail()
  await auth('/signup', { method: 'POST', body: { email: otherEmail, password: otherPass, data: { invite_token: otherTok } } })
  const otherUrl = new URL((await mailLink(otherEmail)).link)
  const signupLanding = await openLink(wK, otherUrl.searchParams.get('token'), 'email')
  const keepAfterSignup = wK.session(ordinaryCookie)
  // What the cookie bytes cannot show: the member is still really signed in after the other account's confirmation link.
  stand(wK, '/')
  const signupUser = await serverLib.getAuthenticatedUser()
  const signupApi = await request(wK, 'GET', '/api/profile', profileRoute)
  const signupHome = await request(wK, 'GET', '/')
  const keepSigned = await auth('/token?grant_type=password', { method: 'POST', body: { email: keepEmail, password: keep.pass } })
  const movedEmail = `keep-moved-${rand()}@example.test`
  await clearMail()
  await http(API, '/auth/v1/user', { method: 'PUT', token: keepSigned.json.access_token, body: { email: movedEmail } })
  for (const to of [keepEmail, movedEmail]) { const u = new URL((await mailLink(to)).link); await openLink(wK, u.searchParams.get('token'), 'email_change') }
  const keepAfterChange = wK.session(ordinaryCookie)
  stand(wK, '/')
  const keepUser = await serverLib.getAuthenticatedUser()
  const keepApi = await request(wK, 'GET', '/api/profile', profileRoute)
  const signedInAfterSignup = signupUser.user?.id === keep.signIn.id && signupApi.status === 200 && !(signupHome.gated && /^\/auth\/login/.test(signupHome.location ?? ''))
  const signedInAfterChange = keepUser.user?.id === keep.signIn.id && keepApi.status === 200
  rec('LR-105', 'another account\'s signup confirmation and this account\'s own email-change links, opened on a browser holding a primary session, leave that ordinary session cookie untouched (same tokens) AND the member really signed in: getAuthenticatedUser is the member, the protected API answers 200 and Home is not sent to sign in, after each',
    /email_confirmed/.test(signupLanding) && keepAfterSignup?.refresh_token === keepBefore?.refresh_token && keepAfterChange?.refresh_token === keepBefore?.refresh_token && signedInAfterSignup && signedInAfterChange,
    `${signupLanding}; same after signup ${keepAfterSignup?.refresh_token === keepBefore?.refresh_token}; same after change ${keepAfterChange?.refresh_token === keepBefore?.refresh_token}; after signup: user ${signupUser.user?.id === keep.signIn.id} api ${signupApi.status} home ${signupHome.gated ? 'redirected to ' + signupHome.location : 'served'} (a member without a finished profile is sent to setup, never to sign in); after change: user ${keepUser.user?.id === keep.signIn.id} api ${keepApi.status}`)

  // ---- LR-106 opening a link uses nothing; the button uses it once (FT-0013: mail scanners open links first) --------------------------------------
  const scanEmail = `scan-${rand()}@example.test`, scanTok = 'tok-' + rand(12), scanPass = password()
  addInvitation(scanEmail, scanTok)
  await clearMail()
  await auth('/signup', { method: 'POST', body: { email: scanEmail, password: scanPass, data: { invite_token: scanTok } } })
  const scanHash = new URL((await mailLink(scanEmail)).link).searchParams.get('token')
  const scanConfirmedAt = () => one(`select email_confirmed_at from auth.users where email = '${scanEmail}'`).email_confirmed_at
  const scanner = new Browser()
  const scans = []
  for (const method of ['GET', 'HEAD', 'GET']) scans.push(await request(scanner, method, `/auth/confirm?token_hash=${scanHash}&type=signup`))
  const untouched = scanConfirmedAt() === null && scanner.names().length === 0 && scans.every((scan) => !scan.gated)
  const pressed = await pressLink(new Browser(), scanHash, 'signup')
  const again = await pressLink(new Browser(), scanHash, 'signup')
  rec('LR-106a', 'opening a confirmation link repeatedly (a scanner) confirms nothing and sets no cookie; the button then confirms it, and pressing it again is refused',
    untouched && /email_confirmed/.test(pressed) && scanConfirmedAt() !== null && /link_invalid_or_expired/.test(again), `untouched ${untouched}; ${pressed}; ${again}`)
  const scanRecovery = await recoveryToken(scanEmail)
  const scannedRecovery = await request(new Browser(), 'GET', `/auth/confirm?token_hash=${scanRecovery.hash}&type=recovery`)
  const wScan = new Browser()
  const opened1 = await pressLink(wScan, scanRecovery.hash, 'recovery')
  const heldSession = wScan.session('st-recovery')?.refresh_token
  const opened2 = await pressLink(wScan, scanRecovery.hash, 'recovery')
  stand(wScan, '/auth/reset-password')
  const stillHeld = await linkSession.getRecoverySession()
  rec('LR-106b', 'a recovery link survives being opened by a scanner; a second press is refused and the recovery session the first press opened still reaches the reset form',
    !scannedRecovery.gated && opened1 === '/auth/reset-password' && /link_invalid_or_expired/.test(opened2) && Boolean(heldSession) && wScan.session('st-recovery')?.refresh_token === heldSession && Boolean(stillHeld.user),
    `${opened1}; ${opened2}; form ${Boolean(stillHeld.user)}`)
  const downLink = await recoveryToken(scanEmail)
  const fetchBeforeOutage = globalThis.fetch
  globalThis.fetch = async (input, init) => { if (String(input?.url ?? input).includes('/auth/v1/verify')) throw new TypeError('fetch failed'); return fetchBeforeOutage(input, init) }
  let duringOutage
  try { duringOutage = await pressLink(new Browser(), downLink.hash, 'recovery') } finally { globalThis.fetch = fetchBeforeOutage }
  const afterOutage = await pressLink(new Browser(), downLink.hash, 'recovery')
  rec('LR-106c', 'when Auth cannot be reached the member stays on the page and the same link works afterwards',
    /^stayed: .*Try again/.test(duringOutage) && afterOutage === '/auth/reset-password', `${duringOutage}; ${afterOutage}`)

  // ---- LR-110 V2.2 WS-A (FT-0354, FT-0353, DEC-718): signing out ends this device only; the email change uses Auth's own double confirmation ----
  const emailChange = await load('app/auth/email-change.ts')
  // Two devices of one member. Signing out of one must leave the other signed in (the defect: signOut() defaulted to the global scope).
  const devEmail = `devices-${rand()}@example.test`, devTok = 'tok-' + rand(12)
  addInvitation(devEmail, devTok)
  const devMember = await provision(devEmail, { token: devTok })
  const wPhone = new Browser(), wLaptop = new Browser()
  for (const device of [wPhone, wLaptop]) {
    stand(device, '/auth/login')
    await redirectOf(() => actions.login('', form({ email: devEmail, password: devMember.pass, next: '/' })))
  }
  const sPhone = wPhone.session(ordinaryCookie), sLaptop = wLaptop.session(ordinaryCookie)
  stand(wPhone, '/')
  const phoneOut = await redirectOf(() => actions.signOut())
  const phoneUserAfter = await userAs(sPhone.access_token)
  const laptopUserAfter = await userAs(sLaptop.access_token)
  const laptopPage = await request(wLaptop, 'GET', '/api/profile', profileRoute)
  const phoneRefreshAfter = await refreshWorks(sPhone.refresh_token)
  const laptopRefreshAfter = await refreshWorks(sLaptop.refresh_token)
  rec('LR-110a', 'signing out on one device ends that device only: its session and refresh token stop working, the same member\'s other device keeps its session, its pages and its refresh token',
    phoneOut.redirect === '/auth/login' && !wPhone.has('sb-') && phoneUserAfter !== 200 && !phoneRefreshAfter && laptopUserAfter === 200 && laptopPage.status === 200 && laptopRefreshAfter,
    `${phoneOut.redirect}; phone user ${phoneUserAfter}, refresh ${phoneRefreshAfter}; laptop user ${laptopUserAfter}, page ${laptopPage.status}, refresh ${laptopRefreshAfter}`)

  // The email change (the application's own server action), with the historical-claim boundaries of E-6.
  const holderEmail = `holder-${rand()}@example.test`, holderTok = 'tok-' + rand(12)
  addInvitation(holderEmail, holderTok)
  const holder = await provision(holderEmail, { token: holderTok })
  const changerEmail = `changer-${rand()}@example.test`, changerTok = 'tok-' + rand(12)
  addInvitation(changerEmail, changerTok)
  const changer = await provision(changerEmail, { token: changerTok })
  const targetEmail = `target-${rand()}@example.test`, targetTok = 'tok-' + rand(12)
  const targetInvitation = addInvitation(targetEmail, targetTok)
  const claimedLegacy = psql(`insert into public.legacy_identities (legacy_name) values ('Change Claimed ${rand(4)}') returning id`).split('\n')[0]
  const freeLegacy = psql(`insert into public.legacy_identities (legacy_name) values ('Change Free ${rand(4)}') returning id`).split('\n')[0]
  psql(`update public.legacy_identities set user_id = '${holder.signIn.id}', claimed_at = now() where id = '${claimedLegacy}'`)
  psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${targetInvitation}', '${claimedLegacy}'), ('${targetInvitation}', '${freeLegacy}')`)
  const snapshot = () => ({
    users: one('select count(*)::int c from auth.users').c,
    profiles: one('select count(*)::int c from public.profiles').c,
    admins: psql('select string_agg(user_id::text, \',\' order by user_id) from public.app_admins'),
    invitations: JSON.stringify(rows('select id, email, used_at, used_by, revoked_at from public.invitations order by id')),
    claimedByHolder: one(`select user_id from public.legacy_identities where id = '${claimedLegacy}'`).user_id,
    changerRow: JSON.stringify(rows(`select id, username, display_name from public.profiles where id = '${changer.signIn.id}'`)),
  })
  const wChanger = new Browser()
  stand(wChanger, '/auth/login')
  await redirectOf(() => actions.login('', form({ email: changerEmail, password: changer.pass, next: '/' })))
  stand(wChanger, '/')
  await clearMail()
  // ---- LR-185 two members on one browser (DR-554): the page made for the first acts for nobody once the second has signed in ----------------
  const nameOf = (id) => one(`select display_name from public.profiles where id = '${id}'`).display_name
  wChanger.page = holder.signIn.id // an old tab of the other member
  const strayEdit = await request(wChanger, 'PATCH', '/api/profile', profileRoute, form({ display_name: 'Wrong Tab' }))
  const strayEmail = await emailChange.requestEmailChange(null, form({ email: targetEmail }))
  wChanger.page = undefined // a page of before this release
  const unnamedEmail = await emailChange.requestEmailChange(null, form({ email: targetEmail }))
  const nobodyMoved = one(`select nullif(email_change, '') as new_email from auth.users where id = '${changer.signIn.id}'`).new_email === null
  rec('LR-185a', 'with real sessions of two members: a change from the first one\'s page is refused by the server (412, not 401), and neither profile changes',
    strayEdit.gated && strayEdit.status === 412 && [holder, changer].every((one) => nameOf(one.signIn.id) !== 'Wrong Tab'), `${strayEdit.status}`)
  rec('LR-185b', 'changing the sign-in email from that page, or from one that does not say whose it is, starts nothing, although the member has just signed in',
    [strayEmail, unnamedEmail].every((answer) => !answer.ok && /Reload it/.test(answer.message)) && nobodyMoved, `${strayEmail.message} | ${unnamedEmail.message}`)
  wChanger.page = changer.signIn.id
  const ownEdit = await request(wChanger, 'PATCH', '/api/profile', profileRoute, form({ display_name: 'Own Tab' }))
  rec('LR-185c', 'the member\'s own page saves as before, and the refusals did not end their session', ownEdit.status === 200 && nameOf(changer.signIn.id) === 'Own Tab', `${ownEdit.status} ${ownEdit.body?.slice(0, 80)}`)
  const before = snapshot()
  const started = await emailChange.requestEmailChange(null, form({ email: targetEmail.toUpperCase() }))
  const viewPending = await emailChange.readEmailChange()
  const stillOld = (await signIn(changerEmail, changer.pass)).status === 200
  rec('LR-110b', 'the email change starts from the signed-in session alone: Auth sends one link to each address, the account keeps the old address and shows the new one as pending, and the old address still signs in',
    started.ok && started.pending === targetEmail && viewPending.email === changerEmail.toLowerCase() && viewPending.pending === targetEmail && stillOld,
    JSON.stringify({ started, viewPending, stillOld }))
  // Nothing in Auth cancels a pending change: asking for the current address again leaves it pending; asking for another address replaces it.
  const toCurrent = await http(API, '/auth/v1/user', { method: 'PUT', token: (await signIn(changerEmail, changer.pass)).token, body: { email: changerEmail } })
  const afterCancelTry = one(`select nullif(email_change, '') as new_email from auth.users where id = '${changer.signIn.id}'`).new_email
  rec('LR-110c', 'Auth offers no cancel for a pending email change (asking for the current address leaves the request in place), so the application shows none',
    afterCancelTry === targetEmail, `PUT ${toCurrent.status}, pending after: ${afterCancelTry}`)
  // The two links finish the change; neither signs anyone in.
  const wLinks = new Browser()
  const changeLandings = []
  for (const to of [changerEmail, targetEmail]) {
    const url = new URL((await mailLink(to)).link)
    changeLandings.push(await openLink(wLinks, url.searchParams.get('token'), url.searchParams.get('type') ?? 'email_change'))
  }
  const after = snapshot()
  const newPasswordSignIn = (await signIn(targetEmail, changer.pass)).status === 200
  const oldSignIn = (await signIn(changerEmail, changer.pass)).status
  rec('LR-110d', 'after both links the account has the new address and the same id, signs in with it and no longer with the old one; no account was created, merged or removed and no session came from a link',
    /email_change_pending/.test(changeLandings[0]) && /email_changed/.test(changeLandings[1]) && one(`select email from auth.users where id = '${changer.signIn.id}'`).email === targetEmail &&
    newPasswordSignIn && oldSignIn !== 200 && after.users === before.users && after.profiles === before.profiles && after.changerRow === before.changerRow && wLinks.onlyRemembers(targetEmail),
    `${changeLandings.join(' , ')}; users ${before.users}->${after.users}; new ${newPasswordSignIn}; old ${oldSignIn}`)
  rec('LR-110e', 'changing the email transfers no claimed history, changes no administrator, and consumes or alters no invitation: an identity already claimed by another member stays with that member; the invitation rows and the administrator list are identical',
    after.claimedByHolder === before.claimedByHolder && after.admins === before.admins && after.invitations === before.invitations && one(`select count(*)::int c from public.app_admins where user_id = '${changer.signIn.id}'`).c === 0,
    `claimed stays ${after.claimedByHolder === holder.signIn.id}; admins same ${after.admins === before.admins}; invitations same ${after.invitations === before.invitations}`)
  const freeClaimedBy = one(`select user_id from public.legacy_identities where id = '${freeLegacy}'`).user_id
  rec('LR-110f', 'an approved, unclaimed identity on an open invitation for the new address is NOT claimed by the change: a confirmed address alone proves nothing (MIG-065, SEC-041, DEC-584), so an email change cannot bypass invitation authorization',
    freeClaimedBy === null, `free identity belongs to ${freeClaimedBy === null ? 'nobody' : freeClaimedBy === changer.signIn.id ? 'the changing member' : 'someone else'}`)
  // An address another account already uses is refused with wording that does not name it as taken, and nothing changes.
  stand(wChanger, '/')
  await redirectOf(() => actions.login('', form({ email: targetEmail, password: changer.pass, next: '/' })))
  stand(wChanger, '/')
  const usersBefore = snapshot().users
  const taken = await emailChange.requestEmailChange(null, form({ email: holderEmail }))
  rec('LR-110g', 'asking for an address another account already uses is refused with a neutral message, names nothing, and changes nothing',
    !taken.ok && /cannot be used/.test(taken.message) && !/taken|exists|already in use|registered/i.test(taken.message) && snapshot().users === usersBefore &&
    one(`select nullif(email_change, '') as new_email from auth.users where id = '${changer.signIn.id}'`).new_email === null && one(`select email from auth.users where id = '${holder.signIn.id}'`).email === holderEmail.toLowerCase(),
    JSON.stringify(taken))
  const sameAddress = await emailChange.requestEmailChange(null, form({ email: targetEmail }))
  const invalidAddress = await emailChange.requestEmailChange(null, form({ email: 'not-an-address' }))
  rec('LR-110h', 'the current address and a malformed address are refused with their own plain messages, before Auth is asked',
    !sameAddress.ok && /already your/.test(sameAddress.message) && !invalidAddress.ok && /valid email/.test(invalidAddress.message), `${sameAddress.message} | ${invalidAddress.message}`)
  // Without a session the action does nothing.
  stand(new Browser(), '/')
  const anonymous = await emailChange.requestEmailChange(null, form({ email: `nobody-${rand()}@example.test` }))
  rec('LR-110i', 'with no member session the email-change action refuses and sends nothing', !anonymous.ok && /Sign in again/.test(anonymous.message), anonymous.message)

  // ---- LR-186 a suspended member with an open session (DEC-1073): told so everywhere, let back in by lifting it, and never by an old session ----
  const wHeld = new Browser()
  stand(wHeld, '/auth/login')
  await redirectOf(() => actions.login('', form({ email: holderEmail, password: holder.pass, next: '/' })))
  const suspend = (until) => psql(`update auth.users set banned_until = ${until} where id = '${holder.signIn.id}'`)
  const callback = await load('app/auth/callback/route.ts')
  suspend("now() + interval '100 years'")
  const heldRead = await request(wHeld, 'GET', '/api/profile', profileRoute)
  const heldChange = await request(wHeld, 'PATCH', '/api/profile', profileRoute, form({ display_name: 'While Suspended' }))
  const heldSignIn = await request(wHeld, 'GET', '/auth/login')
  const heldPage = await request(wHeld, 'GET', '/auth/suspended')
  const said = [heldRead, heldChange].every((answer) => answer.status === 403 && /"code":"suspended"/.test(answer.body ?? ''))
  rec('LR-186a', 'a suspended member with an open session is answered "suspended", not "signed out": reading and changing alike; the sign-in page leads to the page that says so, and that one is reached without a circle',
    said && heldSignIn.location === '/auth/suspended' && heldPage.passed && nameOf(holder.signIn.id) !== 'While Suspended', `${heldRead.status} ${heldChange.status} ${heldSignIn.location}`)
  const formAnswers = []
  for (const pass of [holder.pass, 'not-the-password-1']) { stand(new Browser(), '/auth/login'); formAnswers.push((await redirectOf(() => actions.login('', form({ email: holderEmail, password: pass, next: '/' })))).returned) }
  stand(new Browser(), '/auth/login')
  const unknown = (await redirectOf(() => actions.login('', form({ email: `nobody-${rand()}@example.test`, password: password(), next: '/' })))).returned
  rec('LR-186b', 'the sign-in form tells nobody that an account is suspended: the right password, a wrong one and an unknown address get one answer', formAnswers.every((answer) => typeof answer === 'string' && answer === unknown), String(unknown))
  const fromProvider = await callback.GET(new NextRequest(new URL('/auth/callback?error=access_denied&error_code=user_banned&error_description=User+is+banned', origin)))
  rec('LR-186c', 'a refused sign-in with a provider leads to the same page', where(fromProvider.headers.get('location')) === '/auth/suspended', String(where(fromProvider.headers.get('location'))))
  suspend('null')
  const lifted = await request(wHeld, 'GET', '/api/profile', profileRoute)
  rec('LR-186d', 'once the suspension is lifted the member is answered again', lifted.status === 200, String(lifted.status))

  // ---- LR-111, LR-112 the codes in the same emails (FT-0380): they confirm and reset on the page that asked, and sign nobody in ----------
  /** The code Auth would put in the email, for an account that exists. Asking for it replaces the one before. */
  const codeFor = async (type, address, extra = {}) => {
    const answer = await http(API, '/auth/v1/admin/generate_link', { method: 'POST', key: ctx.SEC, token: ctx.SEC, body: { type, email: address, ...extra } })
    return String(answer.json?.email_otp ?? answer.json?.properties?.email_otp ?? '')
  }
  const other = (code) => (code[0] === '9' ? '1' : '9') + code.slice(1)
  const confirmed = (address) => one(`select email_confirmed_at from auth.users where email = '${address.toLowerCase()}'`).email_confirmed_at !== null
  const register = async (address, pass, token) => {
    addInvitation(address, token)
    await auth('/signup', { method: 'POST', body: { email: address, password: pass, data: { invite_token: token } } })
  }
  const preview = async (token) => (await http(API, '/rest/v1/rpc/invitation_preview', { method: 'POST', body: { p_token: token } })).json?.[0]
  const inviteToken = () => rand(32).toLowerCase()

  const codeEmail = `code-${rand()}@example.test`, codePass = password(), codeInvite = inviteToken()
  await register(codeEmail, codePass, codeInvite)
  const pendingSays = await preview(codeInvite)
  const code = await codeFor('signup', codeEmail, { password: codePass })
  const wCode = new Browser()
  stand(wCode, '/auth/signup')
  const wrongCode = await redirectOf(() => actions.confirmSignupCode(null, form({ email: codeEmail, code: other(code), password: codePass })))
  rec('LR-111a', 'a wrong confirmation code is refused, confirms nothing and leaves no cookie', /^\d{6}$/.test(code) && wrongCode.returned === 'refused' && !confirmed(codeEmail) && wCode.names().length === 0,
    `${JSON.stringify(wrongCode)}, ${code.length} digits`)
  const rightCode = await redirectOf(() => actions.confirmSignupCode(null, form({ email: codeEmail, code, password: codePass })))
  const codeSession = wCode.session(ordinaryCookie)
  rec('LR-111b', 'the right code with the password still on the page confirms the address and signs in by that password, on the way to setup; the member session carries the password method and never the code',
    /setup-profile/.test(rightCode.redirect ?? '') && confirmed(codeEmail) && methodsOf(codeSession.access_token).join() === 'password', `${rightCode.redirect} ${codeSession && methodsOf(codeSession.access_token)}`)
  const usedCode = await redirectOf(() => actions.confirmSignupCode(null, form({ email: codeEmail, code, password: codePass })))
  rec('LR-111c', 'a confirmation code works once', usedCode.returned === 'refused', JSON.stringify(usedCode))
  const laterEmail = `code-later-${rand()}@example.test`, laterPass = password()
  await register(laterEmail, laterPass, inviteToken())
  const wLater = new Browser()
  stand(wLater, '/auth/signup')
  const without = await redirectOf(async () => actions.confirmSignupCode(null, form({ email: laterEmail, code: await codeFor('signup', laterEmail, { password: laterPass }) })))
  rec('LR-111d', 'the code alone, without the password, confirms the address and signs nobody in: the member goes to sign in',
    without.redirect === '/auth/login?notice=email_confirmed' && confirmed(laterEmail) && !wLater.has('sb-'), `${without.redirect} ${wLater.names().join(',')}`)

  const freshInvite = inviteToken(), withdrawn = inviteToken(), lapsedInvite = inviteToken()
  addInvitation(`fresh-${rand()}@example.test`, freshInvite)
  addInvitation(`withdrawn-${rand()}@example.test`, withdrawn, { revoked: true })
  addInvitation(`lapsed-${rand()}@example.test`, lapsedInvite, { expired: true })
  const says = [pendingSays, await preview(codeInvite), await preview(freshInvite), await preview(withdrawn), await preview(lapsedInvite), await preview(inviteToken()), await preview('short')].map((row) => row?.state)
  const direct = await http(API, '/rest/v1/invitations?select=email', {})
  rec('LR-111e', 'signed out, an invitation link learns only what became of itself, and the invitations stay unreadable',
    says.join() === 'pending,used,valid,revoked,expired,invalid,invalid' && direct.status >= 400, `${says.join()}; table ${direct.status}`)

  const wReset = new Browser()
  stand(wReset, '/auth/reset-password')
  const fresh = password()
  const resetCode = await codeFor('recovery', codeEmail)
  const codeForm = (fields) => form({ email: codeEmail, password: fresh, confirmation: fresh, ...fields })
  const wrongReset = await redirectOf(() => actions.resetWithCode(null, codeForm({ code: other(resetCode) })))
  const mismatchedReset = await redirectOf(() => actions.resetWithCode(null, codeForm({ code: resetCode, confirmation: 'x' })))
  rec('LR-112a', 'a wrong reset code changes nothing, and two passwords that differ are refused before the code is spent',
    wrongReset.returned === 'refused' && /do not match/.test(String(mismatchedReset.returned)) && wReset.names().length === 0 && (await signIn(codeEmail, codePass)).status === 200, JSON.stringify([wrongReset, mismatchedReset]))
  const reset = await redirectOf(() => actions.resetWithCode(null, codeForm({ code: resetCode })))
  const [oldPassword, newPassword] = [await signIn(codeEmail, codePass), await signIn(codeEmail, fresh)]
  rec('LR-112b', 'the right code sets the new password and leaves no session behind: the member signs in with the new password, not the old one',
    reset.redirect === '/auth/login?notice=password_updated' && !wReset.has('sb-') && !wReset.has('st-recovery') && oldPassword.status >= 400 && newPassword.status === 200, `${reset.redirect} ${wReset.names().join(',')}`)
  const wSame = new Browser()
  stand(wSame, '/auth/reset-password')
  const same = await redirectOf(async () => actions.resetWithCode(null, codeForm({ code: await codeFor('recovery', codeEmail) })))
  const sameHome = await request(wSame, 'GET', '/')
  rec('LR-112c', 'when Auth refuses the new password after the code was spent, the reset page can ask for another: its session is the isolated recovery one, and opens nothing else',
    same.redirect === '/auth/reset-password?error=same_password' && wSame.has('st-recovery') && !wSame.has('sb-') && sameHome.gated, `${same.redirect} ${wSame.names().join(',')}`)
}
