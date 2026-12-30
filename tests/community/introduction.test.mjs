// MAINT-16 one-time introduction (DEC-277, DEC-278): the claim route, the status read, the browser claim, the dialog and
// the gate that decides when it appears. Synthetic fixtures only; no network and no Supabase. The database side
// (MIG-044) is in tests/db/features/introduction-database.mjs (run by tests/db/baseline.test.mjs) and LR-83 in
// tests/local-auth/localreg.mjs (concurrent claims on a real stack).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { StrictMode, act, createElement, useState } from 'react'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel } from '../helpers/database/migration-source.mjs'

const root = new URL('../../', import.meta.url)
const react = import.meta.resolve('react')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      'server-only': '',
      // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
      '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
      '@/lib/supabase/server': `export const getAuthenticatedUser = async () => globalThis.introSession
        export const createSupabaseServerClient = async () => globalThis.introServerClient
        import { hasPrimaryCredential } from "${new URL('../../lib/auth/session-kind.ts', import.meta.url).href}"
        export const claimedMember = async () => { const supabase = globalThis.introServerClient; const { data } = await supabase.auth.getClaims(); const c = data?.claims; return c?.sub && c.is_anonymous !== true && hasPrimaryCredential(c) ? { supabase, userId: c.sub } : null }`,
      // The companion read (FT-0171) is covered in tests/companion/; here it stands for a read with nothing open.
      '@/lib/companion/read.server': 'export const readCompanionNav = async () => []',
      // app_admins is read with the secret-key client for the verified account only; here it answers from a fixture.
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.introAdminClient',
      'next/navigation': `export const usePathname = () => globalThis.introPath ?? '/'
        export const useRouter = () => ({ push() {}, refresh() {}, replace() {} })
        export const useSearchParams = () => new URLSearchParams()`,
      'next/dynamic': dynamicStub(JSON.stringify(react)),
      // The stamp is drawn on a canvas, which jsdom has not; what is asked for is what counts here.
      '@/components/passport/VenueStampArt': `import { createElement } from ${JSON.stringify(react)}
        export const VenueStampArt = ({ stamp }) => createElement('i', { 'data-stamp': stamp.name, 'data-planned': String(stamp.planned) })`,
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    if (specifier.startsWith('./') && context.parentURL?.startsWith(root.href) && existsSync(new URL(specifier + '.tsx', context.parentURL))) {
      return { shortCircuit: true, url: new URL(specifier + '.tsx', context.parentURL).href }
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const route = await import('../../app/api/profile/introduction/route.ts')
const { readIntroductionStatus } = await import('../../lib/introduction.ts')
const { getAccountIdentity, getAccountShell } = await import('../../lib/auth/account.ts')
const client = await import('../../lib/introduction-client.ts')
const { isUsernameGatedRequest } = await import('../../lib/username-gate.ts')

const USER = '16000000-0000-4000-8000-000000000001'
const source = (path) => readFileSync(new URL(path, root), 'utf8')

// ---- The claim route ------------------------------------------------------------------------------------------------

/** A session double: profile setup, the username read and the claim RPC, recording what was asked. */
function session({ user = true, setup = true, username = 'sample_member', profileError = null, claim = { data: true, error: null } } = {}) {
  const calls = []
  const query = (table) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => {
        calls.push(`read ${table}`)
        if (profileError) return { data: null, error: profileError }
        return { data: username === null ? { username: null } : { username }, error: null }
      },
    }
    return chain
  }
  return {
    calls,
    user: user ? { id: USER, user_metadata: { ...(setup && { profile_setup_complete: true }) } } : null,
    supabase: {
      from: query,
      rpc: async (fn) => { calls.push(`rpc ${fn}`); return claim },
    },
  }
}
const post = async (s) => {
  globalThis.introSession = s
  const res = await route.POST()
  return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') }
}

test('the route: a signed-out request is refused and nothing is read or written', async () => {
  const s = session({ user: false })
  const res = await post(s)
  assert.equal(res.status, 401)
  assert.deepEqual(s.calls, [])
  assert.equal(res.cache, 'private, no-store')
})

test('the route: required onboarding comes first (no setup, or no username, writes nothing)', async () => {
  const noSetup = session({ setup: false })
  assert.deepEqual((await post(noSetup)).body, { status: 'not-ready' })
  assert.deepEqual(noSetup.calls, [])
  const noUsername = session({ username: null })
  assert.deepEqual((await post(noUsername)).body, { status: 'not-ready' })
  assert.deepEqual(noUsername.calls, ['read profiles'], 'no claim before a username exists')
})

test('the route: the first claim is "claimed", every later one "consumed"', async () => {
  const first = session({ claim: { data: true, error: null } })
  const res = await post(first)
  assert.deepEqual([res.status, res.body, res.cache], [200, { status: 'claimed' }, 'private, no-store'])
  assert.deepEqual(first.calls, ['read profiles', 'rpc claim_introduction'])
  assert.deepEqual((await post(session({ claim: { data: false, error: null } }))).body, { status: 'consumed' })
})

test('the route: any failure is a bare 503, never "claimed"', async (t) => {
  t.mock.method(console, 'error', () => {})
  for (const s of [
    session({ profileError: { code: 'XX000' } }),
    session({ claim: { data: null, error: { code: 'PGRST202', message: 'function not found' } } }),
    session({ claim: { data: 'yes', error: null } }),
  ]) {
    const res = await post(s)
    assert.equal(res.status, 503)
    assert.deepEqual(res.body, { error: 'Introduction unavailable' })
  }
})

test('the route accepts POST only and takes no input', () => {
  assert.deepEqual(Object.keys(route).filter((k) => /^[A-Z]+$/.test(k)), ['POST'])
  assert.equal(route.POST.length, 0)
})

// ---- The status read and the shell ----------------------------------------------------------------------------------

const statusClient = (result) => ({
  from: (table) => {
    assert.equal(table, 'member_preferences')
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => { if (result instanceof Error) throw result; return result } }
    return chain
  },
})

test('the status: no row or no claim is pending, a claim is consumed, any failure is unknown', async () => {
  assert.equal(await readIntroductionStatus(statusClient({ data: null, error: null }), USER), 'pending')
  assert.equal(await readIntroductionStatus(statusClient({ data: { introduction_claimed_at: null }, error: null }), USER), 'pending')
  assert.equal(await readIntroductionStatus(statusClient({ data: { introduction_claimed_at: '2026-12-08T12:00:00Z' }, error: null }), USER), 'consumed')
  // Before MIG-044 the column does not exist: the read fails and nothing is offered.
  assert.equal(await readIntroductionStatus(statusClient({ data: null, error: { code: '42703' } }), USER), 'unknown')
  assert.equal(await readIntroductionStatus(statusClient(new Error('offline')), USER), 'unknown')
})

test('the shell: one verified session; identity and status fail independently; no session reads nothing', async () => {
  // The shell reads the member's own profile row (name, photo, username for the community profile address) and the introduction status.
  // Both come joined in one call; when that call is refused, each is asked for by itself.
  let asked
  const profileClient = (result, status) => {
    let joined = false
    const answer = async () => { if (result instanceof Error) throw result; return joined ? { ...result, data: result.data && { ...result.data, preferences: status.data } } : result }
    const chain = { select: (columns) => { joined = columns.includes('member_preferences('); return chain }, eq: () => chain, 
      maybeSingle: () => ({ then: (ok, bad) => answer().then(ok, bad), overrideTypes: () => (status.error ? Promise.resolve({ data: null, error: status.error }) : answer()) }) }
    return chain
  }
  let access = { data: null, error: null }
  const shellClient = (claims, status, profile) => ({
    // What the member may administer is asked on their own session (V2.3.6).
    rpc: async (name) => (name === 'my_admin_access' ? access : { data: null, error: null }),
    auth: { getClaims: async () => ({ data: claims ? { claims: { amr: [{ method: 'password', timestamp: 1 }], ...claims } } : null }) },
    from: (table) => { asked.push(table); return table === 'profiles' ? profileClient(profile, status) : statusClient(status).from(table) },
  })
  const sample = { data: { display_name: 'Sample Member', avatar_url: null, username: 'sample' }, error: null }
  // The read time is the server clock the navigation's first companion decision uses; the rest is compared exactly.
  const getShell = async () => {
    asked = []
    const { readAt, ...rest } = await getAccountShell()
    assert.ok(Number.isFinite(readAt) && Math.abs(Date.now() - readAt) < 60_000)
    return rest
  }
  globalThis.introServerClient = shellClient(null, { data: null, error: null }, sample)
  assert.deepEqual(await getShell(), { member: null, introduction: null, companion: [], access: null, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: { stubs: false, festivals: false }, links: { music: 'spotify', maps: 'google' } })
  globalThis.introServerClient = shellClient({ sub: USER, is_anonymous: true }, { data: null, error: null }, sample)
  assert.deepEqual(await getShell(), { member: null, introduction: null, companion: [], access: null, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: { stubs: false, festivals: false }, links: { music: 'spotify', maps: 'google' } })
  // What they may administer (the detail pages' controls) comes with the member's row, from the verified account only.
  const none = { administrator: false, permissions: [] }
  const preferences = { theme_id: null, appearance_mode: 'system' }
  const member = { id: USER, displayName: 'Sample Member', avatarUrl: null, username: 'sample', profileHref: '/member/sample', preferences }
  globalThis.introServerClient = shellClient({ sub: USER }, { data: null, error: null }, sample)
  access = { data: { administrator: false, permissions: [] }, error: null }
  assert.deepEqual(await getShell(), { member, introduction: 'pending', companion: [], access: none, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: { stubs: false, festivals: false }, links: { music: 'spotify', maps: 'google' } })
  assert.deepEqual(asked, ['profiles'], 'one call answers both')
  // The optional features the member hid come in the same call; what this version does not know is left out (FT-0384).
  globalThis.introServerClient = shellClient({ sub: USER }, { data: { introduction_claimed_at: null, feature_visibility: { spending: false, merch: true, later: false, goals: 'no' } }, error: null }, sample)
  assert.deepEqual((await getShell()).features, { spending: false, merch: true })
  assert.deepEqual(asked, ['profiles'])
  // Whether there is a Journal and a Studio is asked beside it (MIG-158), in one question; an answer that cannot be read means no.
  for (const [on, expected] of [
    [['journal', 'studio'], { journal: true, studio: true, studioParts: { stubs: false, festivals: false } }],
    [['studio', 'ticket_stubs'], { journal: false, studio: true, studioParts: { stubs: true, festivals: false } }],
    [['studio', 'dream_festivals'], { journal: false, studio: true, studioParts: { stubs: false, festivals: true } }],
    // A Studio with nothing in it is no page.
    [['studio'], { journal: false, studio: false, studioParts: { stubs: false, festivals: false } }],
  ]) {
    globalThis.introServerClient = { ...shellClient({ sub: USER }, { data: null, error: null }, sample), rpc: async (name) => ({ data: name === 'my_features' ? Object.fromEntries(on.map((id) => [id, 'on'])) : null, error: null }) }
    const { journal, studio, studioParts } = await getShell()
    assert.deepEqual({ journal, studio, studioParts }, expected)
  }
  globalThis.introServerClient = shellClient({ sub: USER }, { data: null, error: null }, sample)
  // The page for a missing address is part of every full load and names the member too: it asks the very same question, which one render answers once.
  asked = []
  assert.deepEqual(await getAccountIdentity(), member)
  assert.deepEqual(asked, ['profiles'], 'the joined call, which the shell has already made')
  assert.match(source('lib/auth/account.ts'), /getAccountIdentity[\s\S]{0,500}readIdentityAndIntroduction\(/)
  access = { data: { administrator: true, permissions: [] }, error: null }
  assert.deepEqual(await getShell(), { member, introduction: 'pending', companion: [], access: { administrator: true, permissions: [] }, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: { stubs: false, festivals: false }, links: { music: 'spotify', maps: 'google' } })
  // A permission comes along; a name this version does not know is left out.
  access = { data: { administrator: false, permissions: ['badges.manage', 'later.manage'] }, error: null }
  assert.deepEqual((await getShell()).access, { administrator: false, permissions: ['badges.manage'] })
  // A failed check is not an answer: the page asks for itself.
  access = { data: null, error: { message: 'unavailable' } }
  assert.deepEqual(await getShell(), { member, introduction: 'pending', companion: [], access: null, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: { stubs: false, festivals: false }, links: { music: 'spotify', maps: 'google' } })
  globalThis.introServerClient = shellClient({ sub: USER }, { data: { introduction_claimed_at: '2026-12-08T12:00:00Z' }, error: null }, new Error('profile read failed'))
  assert.deepEqual(await getShell(), { member: null, introduction: 'consumed', companion: [], access: null, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: { stubs: false, festivals: false }, links: { music: 'spotify', maps: 'google' } })
  globalThis.introServerClient = shellClient({ sub: USER }, { data: null, error: { message: 'preferences read failed' } }, sample)
  assert.deepEqual(await getShell(), { member, introduction: 'unknown', companion: [], access: null, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: { stubs: false, festivals: false }, links: { music: 'spotify', maps: 'google' } })
})

// ---- The browser claim ----------------------------------------------------------------------------------------------

/** Replaces fetch for one test; `answer` is called per request. */
function stubFetch(t, answer) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, method: init?.method })
    return answer(init)
  })
  return requests
}
const json = (status, body) => new Response(JSON.stringify(body), { status })

test('the browser claim: one request per page lifetime, shared by every caller (Strict Mode, remounts, tabs of code)', async (t) => {
  client.resetIntroductionClientForTests()
  const requests = stubFetch(t, () => json(200, { status: 'claimed' }))
  const answers = await Promise.all([client.claimIntroduction(), client.claimIntroduction(), client.claimIntroduction()])
  assert.deepEqual(answers, ['claimed', 'claimed', 'claimed'])
  assert.equal(await client.claimIntroduction(), 'claimed')
  assert.deepEqual(requests, [{ url: '/api/profile/introduction', method: 'POST' }])
})

test('the browser claim: consumed, errors, odd answers and timeouts never present, and are not retried', async (t) => {
  for (const [label, answer, expected] of [
    ['consumed', () => json(200, { status: 'consumed' }), 'consumed'],
    ['503', () => json(503, { error: 'Introduction unavailable' }), 'failed'],
    ['401', () => json(401, { error: 'Unauthorized' }), 'failed'],
    ['network', () => { throw new TypeError('Failed to fetch') }, 'failed'],
    ['not JSON', () => new Response('<html>', { status: 200 }), 'failed'],
    ['unexpected status', () => json(200, { status: 'yes' }), 'failed'],
  ]) {
    client.resetIntroductionClientForTests()
    const requests = stubFetch(t, answer)
    assert.equal(await client.claimIntroduction(), expected, label)
    assert.equal(await client.claimIntroduction(), expected, label + ' (second call)')
    assert.equal(requests.length, 1, label + ': one request')
    t.mock.restoreAll()
  }
  client.resetIntroductionClientForTests()
  stubFetch(t, (init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))))
  assert.equal(await client.claimIntroduction(20), 'failed', 'a slow claim is abandoned')
})

test('the browser claim: only unfinished onboarding may be asked again', async (t) => {
  client.resetIntroductionClientForTests()
  let answer = 'not-ready'
  const requests = stubFetch(t, () => json(200, { status: answer }))
  assert.equal(await client.claimIntroduction(), 'not-ready')
  answer = 'claimed'
  assert.equal(await client.claimIntroduction(), 'claimed')
  assert.equal(requests.length, 2)
})

test('the introduction is eligible exactly where the onboarding gate applies', () => {
  for (const path of ['/auth/login', '/auth/signup', '/auth/setup-profile', '/auth/username', '/auth/callback', '/auth/confirm',
    '/auth/forgot-password', '/auth/reset-password', '/auth/verify-email', '/dev/ui-kit', '/offline', '/api/profile/introduction']) {
    assert.equal(isUsernameGatedRequest('GET', path), false, path)
  }
  for (const path of ['/', '/shows', '/music', '/profile', '/profile/recap', '/artists/sample-act']) {
    assert.equal(isUsernameGatedRequest('GET', path), true, path)
  }
})

// ---- The dialog and the gate (jsdom) --------------------------------------------------------------------------------

async function withDom(fn) {
  const { window, restore } = installDom()
  Object.assign(globalThis, {
    CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })
  const { createRoot } = await import('react-dom/client')
  const doc = window.document
  const reactRoot = createRoot(doc.getElementById('root'))
  const settle = (ms = 20) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
  const render = async (element) => { await act(async () => reactRoot.render(element)); await settle() }
  const button = (name) => [...doc.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === name)
  const click = async (name) => { const b = button(name); assert.ok(b, `button ${name}`); await act(async () => b.click()); await settle() }
  const dialog = () => doc.querySelector('[role="dialog"]')
  try {
    await fn({ window, doc, render, settle, button, click, dialog })
  } finally {
    await act(async () => reactRoot.unmount())
    // Radix returns focus on a timer after unmounting: let it run while the document still exists.
    await new Promise((resolve) => setTimeout(resolve, 50))
    restore()
  }
}

test('the dialog: five steps; Back and Continue, progress, focus, and Go to Home', async (t) => {
  // No request leaves the test: the member's own settings ask for their current values and are told they are unavailable.
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(json(404, {})))
  await withDom(async ({ doc, render, click, button, dialog }) => {
    // First imported with a document present: Radix decides at load time whether layout effects run.
    const { WelcomeIntroduction, INTRODUCTION_STEPS } = await import('../../components/introduction/WelcomeIntroduction.tsx')
    assert.deepEqual(INTRODUCTION_STEPS.map((s) => s.id), ['plans', 'night', 'music', 'history', 'yours'])
    let closed = 0
    function Harness() {
      const [open, setOpen] = useState(true)
      return createElement(WelcomeIntroduction, { open, onClose: () => { closed += 1; setOpen(false) } })
    }
    await render(createElement(Harness))
    const title = () => doc.getElementById(dialog().getAttribute('aria-labelledby'))?.textContent
    const states = () => [...dialog().querySelectorAll('.intro-progress-track li')].map((li) => li.dataset.state[0]).join('')

    assert.equal(title(), 'Say Going, and Home builds around it', 'the dialog is named by its heading')
    assert.match(doc.getElementById(dialog().getAttribute('aria-describedby')).textContent, /your next one leads Home/)
    assert.match(dialog().textContent, /Step 1 of 5/)
    assert.equal(states(), 'cuuuu')
    assert.equal(button('Back'), undefined, 'no Back on the first step')
    assert.equal(doc.activeElement, button('Continue'), 'focus starts on Continue')
    assert.ok(button('Skip introduction'), 'Skip at the first step')
    assert.equal(dialog().querySelector('[data-slot="dialog-close"]'), null, 'Skip is the only close control')

    await click('Continue')
    assert.equal(title(), 'On the night, it’s all in one place')
    assert.match(dialog().textContent, /Step 2 of 5/)
    assert.equal(states(), 'dcuuu')
    assert.equal(dialog().querySelector('.intro-body > [aria-live="polite"]').textContent, 'Step 2 of 5: On the night, it’s all in one place')

    await click('Back')
    assert.equal(title(), 'Say Going, and Home builds around it')
    assert.equal(doc.activeElement, button('Continue'), 'Back disappears on the first step: focus moves to Continue')

    const seen = [title()]
    let notes = dialog().querySelectorAll('.intro-note').length
    for (let i = 1; i < 5; i++) {
      await click('Continue')
      seen.push(title())
      notes += dialog().querySelectorAll('.intro-note').length
      assert.ok(button('Skip introduction'), 'Skip on every step')
      assert.equal(dialog().querySelectorAll('[role="group"][aria-label^="Sample to try"]').length, 1, 'something to try, named as a sample')
      assert.equal(dialog().querySelector('img'), null, 'nothing to download')
      assert.equal(/Color theme/.test(dialog().textContent), i === 4, 'the look is the last step')
      assert.equal(/Your settings · saved to your account/.test(dialog().textContent), i === 1 || i === 4, 'the member’s own settings are headed as theirs')
    }
    assert.equal(notes, 1, 'the note about the samples appears once')
    assert.deepEqual(seen, INTRODUCTION_STEPS.map((s) => s.title))
    assert.match(dialog().textContent, /Step 5 of 5/)
    assert.equal(states(), 'ddddc')
    assert.equal(button('Continue'), undefined)
    assert.equal(closed, 0)
    await click('Go to Home')
    assert.equal(closed, 1)
    assert.equal(dialog(), null)
  })
})

test('the appearance choices keep keyboard focus while a choice saves', async (t) => {
  await withDom(async ({ window, doc, render, settle }) => {
    const { ThemeProvider } = await import('../../components/ThemeProvider.tsx')
    const { AppearancePicker } = await import('../../components/AppearancePicker.tsx')
    const saved = { theme_id: 'monochrome', appearance_mode: 'system' }
    let finishSave
    t.mock.method(globalThis, 'fetch', (url, init) => (init?.method === 'PATCH'
      ? new Promise((resolve) => { finishSave = () => resolve(json(200, { ...saved, ...JSON.parse(init.body) })) })
      : Promise.resolve(json(200, saved))))
    window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    await render(createElement(ThemeProvider, { initialPreferences: saved }, createElement(AppearancePicker, { variant: 'compact' })))
    const choice = doc.querySelector('input[type="radio"][value="crimson"]')
    choice.focus()
    await act(async () => choice.click())
    assert.ok(choice.closest('fieldset').disabled, 'the group is disabled while saving')
    // A browser moves focus off a control that becomes disabled; jsdom does not, so do it as the browser would.
    const elsewhere = doc.body.appendChild(doc.createElement('button'))
    elsewhere.focus()
    elsewhere.remove()
    assert.equal(doc.activeElement, doc.body)
    await act(async () => finishSave())
    await settle()
    assert.equal(doc.activeElement, choice, 'focus returns to the control in use')
  })
})

test('the dialog: Skip at the first and a middle step, and Escape, close it once; an outside click does not', async () => {
  const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')
  for (const [label, steps, action] of [['Skip on step 1', 0, 'skip'], ['Skip on step 4', 3, 'skip'], ['Escape on step 2', 1, 'escape']]) {
    await withDom(async ({ window, doc, render, click, settle, dialog }) => {
      let closed = 0
      function Harness() {
        const [open, setOpen] = useState(true)
        return createElement('div', null,
          createElement('main', { id: 'main-content', tabIndex: -1 }),
          createElement(WelcomeIntroduction, { open, onClose: () => { closed += 1; setOpen(false) } }))
      }
      await render(createElement(Harness))
      for (let i = 0; i < steps; i++) await click('Continue')
      await act(async () => doc.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true })))
      await settle()
      assert.ok(dialog(), `${label}: an outside click leaves it open`)
      if (action === 'skip') await click('Skip introduction')
      else {
        await act(async () => doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
        await settle()
      }
      assert.equal(closed, 1, label)
      assert.equal(dialog(), null, label)
      assert.equal(doc.activeElement?.id, 'main-content', `${label}: focus returns to the main content, not the body`)
    })
  }
})

test('replay (FT-0308): offered only after the introduction was consumed; the same five steps without the install offer, never a claim or a write', async (t) => {
  await import('../../components/introduction/WelcomeIntroduction.tsx')
  const { ReplayIntroduction } = await import('../../components/introduction/ReplayIntroduction.tsx')
  const { IntroductionStatusProvider } = await import('../../components/introduction/IntroductionStatus.tsx')
  const requests = stubFetch(t, () => json(200, { status: 'claimed' }))
  const withStatus = (status) => createElement(IntroductionStatusProvider, { status }, createElement(ReplayIntroduction))

  client.resetIntroductionClientForTests()
  await withDom(async ({ render, button }) => {
    for (const status of ['pending', 'unknown', null]) {
      await render(withStatus(status))
      assert.equal(button('Replay the tour'), undefined, `no replay while the status is ${status}`)
    }
  })

  await withDom(async ({ doc, render, click, button, dialog, window }) => {
    const storage = []
    for (const name of ['localStorage', 'sessionStorage']) {
      for (const method of ['setItem', 'removeItem', 'clear']) {
        const original = window[name]?.[method]
        if (original) window[name][method] = (...args) => { storage.push(`${name}.${method}`); return original.apply(window[name], args) }
      }
    }
    await render(withStatus('consumed'))
    const opener = button('Replay the tour')
    assert.ok(opener, 'a member who has been through the introduction can replay it')
    opener.focus()

    await click('Replay the tour')
    const title = () => doc.getElementById(dialog().getAttribute('aria-labelledby'))?.textContent
    assert.equal(title(), 'Say Going, and Home builds around it')
    assert.match(dialog().textContent, /Step 1 of 5/)
    for (let i = 0; i < 4; i++) await click('Continue')
    assert.match(dialog().textContent, /Step 5 of 5/)
    assert.equal(title(), 'Make it yours')
    assert.doesNotMatch(dialog().textContent, /Install Show Tracker/, 'no install offer in a replay')
    assert.equal(button('Go to Home'), undefined, 'a replay ends where it was opened')
    await click('Done')
    assert.equal(dialog(), null, 'closing just closes it')
    assert.equal(doc.activeElement, opener, 'focus returns to the control that opened it')

    await click('Replay the tour')
    assert.match(dialog().textContent, /Step 1 of 5/, 'every viewing starts again at the first step')
    await click('Skip introduction')

    // The optional controls read the member's current values to show them (GET only); a replay never claims, saves or resets anything.
    assert.deepEqual(requests.filter((request) => request.method && request.method !== 'GET'), [], 'a replay writes nothing: nothing is claimed, saved or reset')
    assert.ok(requests.every((request) => !/introduction/.test(request.url)), 'a replay never claims the introduction')
    assert.deepEqual(storage, [], 'a replay writes nothing to browser storage')
  })

  // Shown to the member's own session once they closed the introduction in this page lifetime, before a reload reads the status again.
  client.resetIntroductionClientForTests()
  client.finishIntroduction()
  await withDom(async ({ render, button }) => {
    await render(withStatus('pending'))
    assert.ok(button('Replay the tour'))
  })
  client.resetIntroductionClientForTests()
})

test('the gate: claims only on application pages, presents only a "claimed" answer, once, even under Strict Mode', async (t) => {
  const { IntroductionGate } = await import('../../components/introduction/IntroductionGate.tsx')
  let answer = 'claimed'
  const requests = stubFetch(t, () => json(200, { status: answer }))

  // Onboarding and authentication pages: no request, nothing shown.
  client.resetIntroductionClientForTests()
  await withDom(async ({ render, dialog }) => {
    for (const path of ['/auth/setup-profile', '/auth/username', '/auth/login', '/auth/reset-password']) {
      globalThis.introPath = path
      await render(createElement(StrictMode, null, createElement(IntroductionGate)))
      assert.equal(dialog(), null, path)
    }
    assert.equal(requests.length, 0)

    // Onboarding finished: the next page claims once (Strict Mode runs the effect twice) and opens the dialog.
    globalThis.introPath = '/'
    await render(createElement(StrictMode, null, createElement(IntroductionGate)))
    assert.equal(requests.length, 1)
    assert.ok(dialog(), 'shown after a claimed answer')
  })

  // A remount after closing (the shell switching between onboarding and application pages) shows nothing.
  await withDom(async ({ render, click, dialog }) => {
    globalThis.introPath = '/shows'
    await render(createElement(IntroductionGate))
    assert.ok(dialog(), 'same page lifetime: the claimed introduction is still to be shown')
    await click('Skip introduction')
    assert.equal(dialog(), null)
  })
  await withDom(async ({ render, dialog }) => {
    await render(createElement(IntroductionGate))
    assert.equal(dialog(), null, 'finished: never again in this page lifetime')
  })
  assert.equal(requests.length, 1, 'and never another request')

  // Already consumed elsewhere, or a failed claim: nothing.
  for (const outcome of ['consumed', 'error']) {
    client.resetIntroductionClientForTests()
    answer = outcome
    await withDom(async ({ render, dialog }) => {
      await render(createElement(IntroductionGate))
      assert.equal(dialog(), null, outcome)
    })
  }
})

test('the gate: an unfinished onboarding is asked again after the next route change', async (t) => {
  const { IntroductionGate } = await import('../../components/introduction/IntroductionGate.tsx')
  client.resetIntroductionClientForTests()
  const answers = ['not-ready', 'claimed']
  const requests = stubFetch(t, () => json(200, { status: answers[Math.min(requests.length - 1, 1)] }))
  await withDom(async ({ render, dialog }) => {
    globalThis.introPath = '/'
    await render(createElement(IntroductionGate))
    assert.equal(dialog(), null)
    globalThis.introPath = '/shows'
    await render(createElement(IntroductionGate))
    assert.equal(requests.length, 2)
    assert.ok(dialog())
  })
})

test('the gate waits while another dialog is open, then presents', async (t) => {
  const { IntroductionGate } = await import('../../components/introduction/IntroductionGate.tsx')
  client.resetIntroductionClientForTests()
  stubFetch(t, () => json(200, { status: 'claimed' }))
  await withDom(async ({ doc, render, settle }) => {
    const other = doc.createElement('div')
    other.setAttribute('role', 'dialog')
    other.dataset.state = 'open'
    other.id = 'other-dialog'
    doc.body.append(other)
    globalThis.introPath = '/'
    await render(createElement(IntroductionGate))
    assert.equal(doc.querySelectorAll('[role="dialog"]').length, 1, 'not over another dialog')
    other.remove()
    await settle(1100)
    assert.ok(doc.querySelector('[role="dialog"].intro-dialog'), 'shown once the other dialog closed')
  })
})

// ---- Source guards --------------------------------------------------------------------------------------------------

const introductionSources = ['lib/introduction.ts', 'lib/introduction-client.ts', 'app/api/profile/introduction/route.ts',
  'components/introduction/IntroductionGate.tsx', 'components/introduction/WelcomeIntroduction.tsx',
  'components/introduction/ReplayIntroduction.tsx', 'components/introduction/WelcomeSamples.tsx', 'lib/welcome/sample.ts']

test('the last step: which optional features are shown, all of them until the member says otherwise, saved by the route Settings uses', async () => {
  const sent = [], original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'PATCH') { sent.push([url, JSON.parse(init.body)]); return Response.json({ features: { [JSON.parse(init.body).feature]: JSON.parse(init.body).visible } }) }
    return Response.json({})
  }
  try {
    await withDom(async ({ doc, render, click, dialog }) => {
      const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')
      const { FeatureVisibilityProvider } = await import('../../components/features/FeatureVisibility.tsx')
      await render(createElement(FeatureVisibilityProvider, { initial: {} }, createElement(WelcomeIntroduction, { open: true, onClose() {} })))
      assert.match(dialog().textContent, /Shows you mark Going can appear in your own calendar/, 'the calendar is mentioned in the first step, and only there')
      for (let i = 0; i < 4; i++) await click('Continue')
      assert.doesNotMatch(dialog().textContent, /your own calendar/)
      const switches = () => [...doc.querySelectorAll('.intro-features [role="switch"]')]
      assert.deepEqual(switches().map((node) => [doc.querySelector(`label[for="${node.id}"]`).textContent, node.getAttribute('aria-checked')]),
        [['Spending', 'true'], ['Merch', 'true'], ['Goals', 'true'], ['Bucket list', 'true']])
      assert.match(dialog().textContent, /nothing is deleted.*Settings → Features/)
      assert.deepEqual(sent, [], 'passing by changes nothing')
      const press = async (index) => { await act(async () => switches()[index].click()); await act(() => new Promise((resolve) => setTimeout(resolve, 20))) }
      assert.match(dialog().textContent, /ILLENIUM hoodie/)
      await press(1)
      assert.doesNotMatch(dialog().textContent, /ILLENIUM hoodie/, 'the example leaves out what is hidden')
      await press(0)
      assert.doesNotMatch(dialog().textContent, /Amount hidden|Reveal/)
      await press(0)
      assert.match(dialog().textContent, /Amount hidden/, 'and back again')
      assert.deepEqual(sent.map(([url, body]) => [url, body.feature, body.visible]), [['/api/profile/features', 'merch', false], ['/api/profile/features', 'spending', false], ['/api/profile/features', 'spending', true]])
    })
  } finally { globalThis.fetch = original }
})

test('no client-side storage, cookie or analytics: the account-level claim is the only state', () => {
  for (const path of introductionSources) {
    const text = source(path)
    assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie|cookies\(\)|analytics|track\(|gtag|sendBeacon/i, path)
  }
  // FT-0308: a replay is only a viewing. The dialog itself knows nothing of claims; the replay control never claims, saves or resets.
  assert.doesNotMatch(source('components/introduction/WelcomeIntroduction.tsx'), /introduction-client|claimIntroduction|fetch\(/)
  // DEC-827: nothing tried in the welcome can reach the server. The samples import drawings, controls and their own sample data only.
  const imported = [...source('components/introduction/WelcomeSamples.tsx').matchAll(/from '([^']+)'/g)].map(([, path]) => path)
  assert.deepEqual(imported.filter((path) => !/^(?:react|lucide-react|@\/components\/ui\/|@\/components\/features\/FeatureVisibility$|@\/components\/artwork\/|@\/lib\/artwork\/generated-show-art$|@\/lib\/welcome\/sample$|next\/dynamic$|@\/components\/achievements\/(?:AchievementMedal|MedalPlace)$|@\/lib\/achievements\/(?:cabinet|medal-svg)$|@\/lib\/passport-stamps$)/.test(path)), [])
  assert.doesNotMatch(source('components/introduction/WelcomeSamples.tsx') + source('lib/welcome/sample.ts'), /fetch\(|\/api\/|use server/)
  assert.doesNotMatch(source('components/introduction/ReplayIntroduction.tsx'), /claimIntroduction|finishIntroduction|fetch\(|\/api\/|useRouter/)
  assert.match(source('app/layout.tsx'), /introduction === 'pending' && <IntroductionGate \/>/, 'only a never-offered account mounts the gate')
})

test('the copy describes implemented member features only', async () => {
  const { INTRODUCTION_STEPS } = await import('../../components/introduction/WelcomeIntroduction.tsx')
  const copy = INTRODUCTION_STEPS.map((s) => [s.title, s.description, ...s.also.map((a) => a.text)].join(' ')).join(' ')
  assert.doesNotMatch(copy, /\bAI\b|artificial|assistant|journal|administrat|admin|subscri|quiet hours|changes to shows|every record|all of your|migrated|imported|rebuilt|new design/i)
  // Named features exist under these names in the application.
  for (const [said, path, implemented] of [
    [/Say Going/, 'lib/rsvp-display.ts', /'going' \| 'maybe' \| 'not_going'/],
    [/by list or calendar/, 'components/home/AlsoComingUp.tsx', /\/shows\?view=calendar/],
    [/Tours and festivals have pages/, 'lib/series.ts', /tour: 'Tour', festival: 'Festival'/],
    [/Concert tab opens with your ticket, the times and a checklist/, 'components/companion/ConcertDay.tsx', /Schedule[\s\S]*Checklist/],
    [/Reminders, and word when a time or venue changes/, 'components/AccountMenu.tsx', /Notifications/],
    [/tick who you saw/, 'components/ArtistsSeen.tsx', /Artists Seen/],
    [/badges, goals and Recap/, 'components/ProfileTabs.tsx', /'Badges'[\s\S]*'Recap'/],
    [/amounts are hidden until you reveal them/, 'components/FinancialPrivacy.tsx', /Concealed by default/],
    [/Replay this welcome any time in Settings/, 'components/introduction/ReplayIntroduction.tsx', /Replay the tour/],
  ]) {
    assert.match(copy, said, `the copy says ${said}`)
    assert.match(source(path), implemented, `${said} is implemented (${path})`)
  }
})

// ---- The optional preference controls (FT-0328) -----------------------------------------------------------------------------

test('the member’s own settings show their current values and write only when changed; the samples, skipping and finishing write nothing', async (t) => {
  const writes = []
  const reads = []
  const settings = { quietEnabled: true, quietStart: '22:00', quietEnd: '08:00', timezone: 'America/New_York', reminderLead: 'evening_before', lockScreenDetails: true }
  const leads = [{ id: 'evening_before', label: 'The evening before', summary: '6:00 PM the day before' }, { id: 'morning_of', label: 'The morning of the show', summary: '9:00 AM on the day' }, { id: 'off', label: 'No reminders', summary: 'Never' }]
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const method = init.method ?? 'GET'
    if (method !== 'GET') {
      writes.push({ url, method, body: JSON.parse(init.body) })
      if (url === '/api/notifications/preferences') return json(200, { settings: { ...settings, ...JSON.parse(init.body).settings }, reminderLeads: leads, categories: [] })
      return json(200, { share_attendance_names: false })
    }
    reads.push(url)
    if (url === '/api/notifications/preferences') return json(200, { settings, reminderLeads: leads, categories: [] })
    if (url === '/api/profile/attendance-name-sharing') return json(200, { share_attendance_names: false })
    if (url === '/api/profile/expense-visibility') return json(200, { show_expenses: false })
    if (url === '/api/notifications/push') return json(200, { configured: false, publicKey: null, devices: [] })
    return json(404, {})
  })
  await withDom(async ({ doc, render, click, dialog, settle, window }) => {
    const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')
    function Harness() {
      const [open, setOpen] = useState(true)
      return createElement(WelcomeIntroduction, { open, initialStep: 1, onClose: () => setOpen(false) })
    }
    await render(createElement(Harness))
    assert.match(dialog().textContent, /On the night/)
    let select = dialog().querySelector('select')
    assert.equal(select.value, 'evening_before', 'the member\'s actual saved reminder timing is shown, not the default')
    await click('Continue')
    await click('Back')
    assert.deepEqual(writes, [], 'moving between steps writes nothing')
    select = dialog().querySelector('select')
    assert.equal(select.value, 'evening_before', 'coming back shows the same saved value')

    // Changing it writes exactly the one setting, keeping the member's other notification settings as they were.
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, 'off')
      select.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await settle()
    assert.equal(writes.length, 1)
    assert.deepEqual(writes[0].body.settings, { ...settings, reminderLead: 'off' })

    for (let i = 0; i < 3; i++) await click('Continue')
    assert.match(dialog().textContent, /Make it yours/)
    await click('Go to Home')
    assert.equal(writes.length, 1, 'finishing writes nothing beyond the one change the member made')
  })
})

// ---- The samples (DEC-827 to DEC-829) ---------------------------------------------------------------------------------------

test('everything in the samples can be tried, is remembered while the welcome is open, and sends nothing', async (t) => {
  const requests = stubFetch(t, () => json(404, {}))
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-20T12:00:00') })
  await withDom(async ({ doc, render, click, button, dialog }) => {
    const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')
    await render(createElement(WelcomeIntroduction, { open: true, onClose() {} }))
    const text = () => dialog().textContent.replace(/\s+/g, ' ')
    const pressed = (name) => button(name).getAttribute('aria-pressed')

    assert.match(text(), /Your next show leads Home/)
    await click('Going: ILLENIUM')
    assert.match(text(), /In 107 days.*Ticket: not yet/, 'the countdown is counted from today')
    await click('Going: Electric Forest')
    assert.deepEqual([pressed('Going: ILLENIUM'), pressed('Going: Electric Forest')], ['false', 'true'])

    await click('Continue')
    assert.match(text(), /8:00 PM ?Doors/)
    await click('Earplugs')
    assert.equal(pressed('Earplugs'), 'true')
    await act(async () => [...dialog().querySelectorAll('input[type="radio"]')].find((input) => input.parentElement.textContent === 'Festival Mode').click())
    await click('Martin Garrix1:47 AM')
    assert.match(text(), /1 set in your plan/)

    await click('Continue')
    assert.match(text(), /Still to see/)
    await click('Martin Garrix')
    assert.match(text(), /You saw 1 of 3\. That’s your first Martin Garrix\./)
    assert.match(text(), /Seen at EDC Las Vegas/, 'the bucket list follows')

    await click('Continue')
    // The member's real drawings: the Passport's stamps, the medals and their engraved backs, and an empty place with its ring.
    const stamps = () => [...dialog().querySelectorAll('[data-stamp]')].map((stamp) => `${stamp.dataset.stamp}: ${stamp.dataset.planned === 'true' ? 'outline' : 'ink'}`)
    assert.deepEqual(stamps(), ['Big Night Live: ink', 'MGM Music Hall at Fenway: ink', 'Legend Valley: ink', 'Roadrunner: outline'])
    assert.match(text(), /Roadrunner, Boston, not yet/)
    await click('After a first show at Roadrunner')
    assert.equal(stamps()[3], 'Roadrunner: ink')
    assert.match(text(), /Inked: a new venue/)
    await act(async () => [...dialog().querySelectorAll('input[type="radio"]')].find((input) => input.parentElement.textContent === 'Badges').click())
    assert.deepEqual([...dialog().querySelectorAll('.achievement-medal-art')].map((image) => image.getAttribute('src').split('/').pop()), ['first_show-earned.webp', 'festival_debut-earned.webp'])
    assert.equal(dialog().querySelectorAll('.cab-well[data-empty] .cab-mark').length, 2)
    assert.equal(dialog().querySelectorAll('.cab-ring').length, 1)
    await click('Debut')
    assert.match(dialog().querySelector('.sample-engraving').textContent, /Big Night Live/)
    await click('Debut')
    assert.equal(dialog().querySelector('.sample-engraving'), null, 'and back to the front')
    for (const tab of ['Badges', 'Goals', 'Recap']) {
      await act(async () => [...dialog().querySelectorAll('input[type="radio"]')].find((input) => input.parentElement.textContent === tab).click())
    }
    assert.match(text(), /SUBTRONICS · MARTIN GARRIX/, 'who was ticked in step 3 is on the lineup')

    await click('Continue')
    assert.doesNotMatch(text(), /\$62/, 'amounts start hidden')
    await click('Reveal amounts')
    assert.match(text(), /\$62/)
    for (let i = 0; i < 4; i++) await click('Back')
    assert.equal(pressed('Going: Electric Forest'), 'true', 'going back finds it as it was')
    assert.equal(doc.defaultView.localStorage.length + doc.defaultView.sessionStorage.length, 0)
    assert.deepEqual([...new Set(requests.map(({ url }) => url))].sort(), ['/api/notifications/preferences', '/api/notifications/push'], 'only the member’s own settings are read')
    assert.deepEqual(requests.filter(({ method }) => method && method !== 'GET'), [])
  })
})

test('the facts: nothing past is shown as a plan, on the day they were checked or on any later one', async (t) => {
  const { UPCOMING, PAST, FACTS_CHECKED, TIMETABLE, countdownTo, stillAhead } = await import('../../lib/welcome/sample.ts')
  // The release checklist runs this with the release date: WELCOME_FACTS_DAY=yyyy-mm-dd.
  const day = process.env.WELCOME_FACTS_DAY ?? FACTS_CHECKED
  for (const event of Object.values(UPCOMING)) assert.ok(stillAhead(event, day), `${event.title} (${event.first}) has started by ${day}: choose events still to come, and check them`)
  for (const event of Object.values(PAST)) assert.ok((event.last ?? event.first) < FACTS_CHECKED, `${event.title} was still to come when it was called history`)
  assert.equal(TIMETABLE.sets.length, 3)
  assert.equal(countdownTo(UPCOMING.roadrunner, '2027-05-06'), 'Tomorrow')
  assert.equal(countdownTo(UPCOMING.roadrunner, '2027-05-07'), null)

  // Long after the release, an old copy leaves past events out instead of counting down to them.
  stubFetch(t, () => json(404, {}))
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-05-20T12:00:00') })
  await withDom(async ({ render, click, button, dialog }) => {
    const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')
    await render(createElement(WelcomeIntroduction, { open: true, onClose() {} }))
    assert.equal(button('Going: ILLENIUM'), undefined)
    assert.ok(button('Going: Electric Forest'))
    await click('Continue')
    assert.doesNotMatch(dialog().textContent, /ILLENIUM/)
    assert.match(dialog().textContent, /EDC Las Vegas 2026/)
  })
  t.mock.timers.setTime(new Date('2028-01-01T12:00:00').getTime())
  await withDom(async ({ render, dialog }) => {
    const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')
    await render(createElement(WelcomeIntroduction, { open: true, onClose() {} }))
    assert.match(dialog().textContent, /Say Going, and Home builds around it/)
    assert.doesNotMatch(dialog().textContent, /EDC|Electric Forest|In \d+ days/)
  })
})
