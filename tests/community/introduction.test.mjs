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
        export const createSupabaseServerClient = async () => globalThis.introServerClient`,
      // The companion read (FT-0171) is covered in tests/companion/; here it stands for a read with nothing open.
      '@/lib/companion/read.server': 'export const readCompanionNav = async () => []',
      // app_admins is read with the secret-key client for the verified account only; here it answers from a fixture.
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.introAdminClient',
      'next/navigation': `export const usePathname = () => globalThis.introPath ?? '/'
        export const useRouter = () => ({ push() {}, refresh() {}, replace() {} })
        export const useSearchParams = () => new URLSearchParams()`,
      'next/dynamic': dynamicStub(JSON.stringify(react)),
      'next/link': `import { createElement } from ${JSON.stringify(react)}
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
const { getAccountShell } = await import('../../lib/auth/account.ts')
const client = await import('../../lib/introduction-client.ts')
const { isUsernameGatedRequest } = await import('../../lib/username-gate.ts')

const USER = '16000000-0000-4000-8000-000000000001'
const source = (path) => readFileSync(new URL(path, root), 'utf8')

// ---- The claim route ------------------------------------------------------------------------------------------------

/** A session double: profile setup, the username read and the claim RPC, recording what was asked. */
function session({ user = true, setup = true, appearance = false, username = 'sample_member', profileError = null, claim = { data: true, error: null } } = {}) {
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
    user: user ? { id: USER, user_metadata: { ...(setup && { profile_setup_complete: true }), ...(appearance && { appearance_step: true }) } } : null,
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
  assert.deepEqual([res.status, res.body, res.cache], [200, { status: 'claimed', chooseAppearance: true }, 'private, no-store'])
  assert.deepEqual(first.calls, ['read profiles', 'rpc claim_introduction'])
  assert.deepEqual((await post(session({ claim: { data: false, error: null } }))).body, { status: 'consumed' })
  // Appearance was chosen during required setup: the introduction does not ask again.
  assert.deepEqual((await post(session({ appearance: true }))).body, { status: 'claimed', chooseAppearance: false })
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
  const profileClient = (result) => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => { if (result instanceof Error) throw result; return result } }
    return chain
  }
  const shellClient = (claims, status, profile) => ({
    auth: { getClaims: async () => ({ data: claims ? { claims: { amr: [{ method: 'password', timestamp: 1 }], ...claims } } : null }) },
    from: (table) => (table === 'profiles' ? profileClient(profile) : statusClient(status).from(table)),
  })
  const sample = { data: { display_name: 'Sample Member', avatar_url: null, username: 'sample' }, error: null }
  // The read time is the server clock the navigation's first companion decision uses; the rest is compared exactly.
  const getShell = async () => {
    const { readAt, ...rest } = await getAccountShell()
    assert.ok(Number.isFinite(readAt) && Math.abs(Date.now() - readAt) < 60_000)
    return rest
  }
  globalThis.introServerClient = shellClient(null, { data: null, error: null }, sample)
  assert.deepEqual(await getShell(), { member: null, introduction: null, companion: [], isAdmin: null, exploreEnabled: false })
  globalThis.introServerClient = shellClient({ sub: USER, is_anonymous: true }, { data: null, error: null }, sample)
  assert.deepEqual(await getShell(), { member: null, introduction: null, companion: [], isAdmin: null, exploreEnabled: false })
  // The administrator flag (the detail pages' admin controls) comes with the member's row, from the verified account only.
  const adminClient = (answer) => ({ from: (table) => {
    assert.equal(table, 'app_admins')
    const chain = { select: () => chain, eq: (column, value) => { assert.deepEqual([column, value], ['user_id', USER]); return chain },
      maybeSingle: async () => answer }
    return chain
  } })
  const preferences = { theme_id: null, appearance_mode: 'system' }
  const member = { id: USER, displayName: 'Sample Member', avatarUrl: null, username: 'sample', profileHref: '/member/sample', preferences }
  globalThis.introServerClient = shellClient({ sub: USER }, { data: null, error: null }, sample)
  globalThis.introAdminClient = adminClient({ data: null, error: null })
  assert.deepEqual(await getShell(), { member, introduction: 'pending', companion: [], isAdmin: false, exploreEnabled: false })
  globalThis.introAdminClient = adminClient({ data: { user_id: USER }, error: null })
  assert.deepEqual(await getShell(), { member, introduction: 'pending', companion: [], isAdmin: true, exploreEnabled: false })
  // A failed check is not an answer: the page asks for itself.
  globalThis.introAdminClient = adminClient({ data: null, error: { message: 'unavailable' } })
  assert.deepEqual(await getShell(), { member, introduction: 'pending', companion: [], isAdmin: null, exploreEnabled: false })
  globalThis.introServerClient = shellClient({ sub: USER }, { data: { introduction_claimed_at: '2026-12-08T12:00:00Z' }, error: null }, new Error('profile read failed'))
  assert.deepEqual(await getShell(), { member: null, introduction: 'consumed', companion: [], isAdmin: null, exploreEnabled: false })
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
  const requests = stubFetch(t, () => json(200, { status: 'claimed', chooseAppearance: true }))
  const answers = await Promise.all([client.claimIntroduction(), client.claimIntroduction(), client.claimIntroduction()])
  const won = { outcome: 'claimed', chooseAppearance: true }
  assert.deepEqual(answers, [won, won, won])
  assert.deepEqual(await client.claimIntroduction(), won)
  assert.deepEqual(requests, [{ url: '/api/profile/introduction', method: 'POST' }])
})

test('the browser claim: consumed, errors, odd answers and timeouts never present, and are not retried', async (t) => {
  for (const [label, answer, expected] of [
    ['consumed', () => json(200, { status: 'consumed', chooseAppearance: true }), 'consumed'],
    ['503', () => json(503, { error: 'Introduction unavailable' }), 'failed'],
    ['401', () => json(401, { error: 'Unauthorized' }), 'failed'],
    ['network', () => { throw new TypeError('Failed to fetch') }, 'failed'],
    ['not JSON', () => new Response('<html>', { status: 200 }), 'failed'],
    ['unexpected status', () => json(200, { status: 'yes' }), 'failed'],
  ]) {
    client.resetIntroductionClientForTests()
    const requests = stubFetch(t, answer)
    assert.deepEqual(await client.claimIntroduction(), { outcome: expected, chooseAppearance: false }, label)
    assert.equal((await client.claimIntroduction()).outcome, expected, label + ' (second call)')
    assert.equal(requests.length, 1, label + ': one request')
    t.mock.restoreAll()
  }
  client.resetIntroductionClientForTests()
  stubFetch(t, (init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))))
  assert.equal((await client.claimIntroduction(20)).outcome, 'failed', 'a slow claim is abandoned')
})

test('the browser claim: only unfinished onboarding may be asked again', async (t) => {
  client.resetIntroductionClientForTests()
  let answer = 'not-ready'
  const requests = stubFetch(t, () => json(200, { status: answer }))
  assert.equal((await client.claimIntroduction()).outcome, 'not-ready')
  answer = 'claimed'
  assert.equal((await client.claimIntroduction()).outcome, 'claimed')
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

test('the dialog: appearance first, then six steps; Back and Continue, progress, focus, and Get started', async (t) => {
  // No request leaves the test: the optional preference controls ask for their current values and are told they are unavailable.
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(json(404, {})))
  await withDom(async ({ doc, render, click, button, dialog }) => {
    // First imported with a document present: Radix decides at load time whether layout effects run.
    const { WelcomeIntroduction, INTRODUCTION_STEPS, introductionSteps } = await import('../../components/introduction/WelcomeIntroduction.tsx')
    assert.deepEqual(INTRODUCTION_STEPS.map((s) => s.id), ['appearance', 'welcome', 'shows', 'today', 'music', 'collection', 'finish'])
    assert.deepEqual(introductionSteps(false).map((s) => s.id), INTRODUCTION_STEPS.slice(1).map((s) => s.id))
    let closed = 0
    function Harness() {
      const [open, setOpen] = useState(true)
      return createElement(WelcomeIntroduction, { open, chooseAppearance: true, onClose: () => { closed += 1; setOpen(false) } })
    }
    await render(createElement(Harness))
    const title = () => doc.getElementById(dialog().getAttribute('aria-labelledby'))?.textContent
    const states = () => [...dialog().querySelectorAll('.intro-progress-track li')].map((li) => li.dataset.state[0]).join('')

    assert.equal(title(), 'Choose your look', 'appearance is the first step, and the dialog is named by its heading')
    assert.match(doc.getElementById(dialog().getAttribute('aria-describedby')).textContent, /light, dark or system/)
    assert.ok(dialog().querySelector('fieldset legend'), 'the first step embeds the appearance picker')
    assert.match(dialog().textContent, /Color theme/)
    assert.match(dialog().textContent, /Step 1 of 7/)
    assert.equal(states(), 'cuuuuuu')
    assert.equal(button('Back'), undefined, 'no Back on the first step')
    assert.equal(doc.activeElement, button('Continue'), 'focus starts on Continue')
    assert.ok(button('Skip introduction'), 'Skip at the first step')
    assert.equal(dialog().querySelector('[data-slot="dialog-close"]'), null, 'Skip is the only close control')

    await click('Continue')
    assert.equal(title(), 'Welcome to Show Tracker')
    assert.match(dialog().textContent, /Step 2 of 7/)
    assert.equal(states(), 'dcuuuuu')
    assert.equal(dialog().querySelector('[aria-live="polite"]').textContent, 'Step 2 of 7: Welcome to Show Tracker')
    assert.ok(button('Back') && button('Skip introduction'))

    await click('Back')
    assert.equal(title(), 'Choose your look')
    assert.equal(doc.activeElement, button('Continue'), 'Back disappears on the first step: focus moves to Continue')

    const seen = [title()]
    for (let i = 1; i < 7; i++) {
      await click('Continue')
      seen.push(title())
      // Later steps are a heading, a sentence and a few points (the last has controls instead); appearance is not asked again.
      const points = dialog().querySelectorAll('.intro-points li').length
      if (i < 6) assert.ok(points >= 2 && points <= 4, `${title()}: ${points} points`)
      assert.equal(dialog().querySelector('img, [inert]'), null, 'no picture of the interface')
      assert.doesNotMatch(dialog().textContent, /Color theme/, 'appearance is not repeated')
    }
    assert.deepEqual(seen, INTRODUCTION_STEPS.map((s) => s.title))
    assert.match(dialog().textContent, /Step 7 of 7/)
    assert.equal(states(), 'ddddddc')
    assert.equal(button('Continue'), undefined)
    assert.equal(closed, 0)
    await click('Get started')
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

test('the dialog: a member who chose their look during setup starts at the welcome step', async () => {
  const { WelcomeIntroduction } = await import('../../components/introduction/WelcomeIntroduction.tsx')
  await withDom(async ({ render, dialog }) => {
    await render(createElement(WelcomeIntroduction, { open: true, onClose() {} }))
    assert.match(dialog().textContent, /Step 1 of 6/)
    assert.match(dialog().textContent, /Welcome to Show Tracker/)
    assert.doesNotMatch(dialog().textContent, /Color theme|Choose your look/)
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

test('replay (FT-0308): offered only after the introduction was consumed; a viewing without the appearance or install step, never a claim or a request', async (t) => {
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
    assert.equal(title(), 'Welcome to Show Tracker', 'the first step is the welcome, not the appearance choice')
    assert.match(dialog().textContent, /Step 1 of 6/)
    assert.doesNotMatch(dialog().textContent, /Color theme/, 'no appearance picker: the member\'s look is untouched')
    for (let i = 0; i < 5; i++) await click('Continue')
    assert.match(dialog().textContent, /Step 6 of 6/)
    assert.equal(title(), 'Install the app and finish', 'the last step is the finish, with no install block in a replay')
    await click('Skip introduction')
    assert.equal(dialog(), null, 'closing just closes it')
    assert.equal(doc.activeElement, opener, 'focus returns to the control that opened it')

    await click('Replay the tour')
    assert.match(dialog().textContent, /Step 1 of 6/, 'every viewing starts again at the first step')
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

// ---- Required setup: appearance first --------------------------------------------------------------------------------

test('required setup starts with appearance; the second step keeps what was typed and Back returns', async (t) => {
  const requests = stubFetch(t, () => json(500, {}))
  await withDom(async ({ doc, render, click }) => {
    const { OnboardingFlow } = await import('../../app/auth/OnboardingFlow.tsx')
    await render(createElement(OnboardingFlow, { title: 'Set up your profile', description: 'About you.' },
      createElement('input', { id: 'typed' })))
    const heading = () => doc.querySelector('h1').textContent
    const [first, second] = doc.querySelectorAll('.auth-step')
    assert.equal(heading(), 'Choose your look')
    assert.match(doc.body.textContent, /Step 1 of 2/)
    assert.deepEqual([first.hidden, second.hidden], [false, true])
    assert.match(first.textContent, /Appearance mode[\s\S]*Color theme/)

    await click('Continue')
    assert.equal(heading(), 'Set up your profile')
    assert.match(doc.body.textContent, /Step 2 of 2/)
    assert.deepEqual([first.hidden, second.hidden], [true, false])
    assert.equal(doc.activeElement, doc.querySelector('h1'), 'focus moves to the new heading')
    doc.getElementById('typed').value = 'kept'

    await click('Back to appearance')
    assert.deepEqual([first.hidden, second.hidden], [false, true])
    await click('Continue')
    assert.equal(doc.getElementById('typed').value, 'kept')
    assert.deepEqual(requests, [], 'Continue writes nothing: an existing preference is left alone')
  })
  for (const page of ['app/auth/setup-profile/page.tsx', 'app/auth/username/page.tsx']) assert.match(source(page), /<OnboardingFlow /, page)
  assert.match(source('app/auth/username/actions.ts'), /updateUser\(\{ data: \{ appearance_step: true \} \}\)/)
  assert.match(source('components/ThemeProvider.tsx'), /path === '\/auth\/username'/, 'the username screen loads and saves the member’s appearance')
})

// ---- Source guards --------------------------------------------------------------------------------------------------

const introductionSources = ['lib/introduction.ts', 'lib/introduction-client.ts', 'app/api/profile/introduction/route.ts',
  'components/introduction/IntroductionGate.tsx', 'components/introduction/WelcomeIntroduction.tsx',
  'components/introduction/ReplayIntroduction.tsx', 'app/auth/OnboardingFlow.tsx']

test('no client-side storage, cookie or analytics: the account-level claim is the only state', () => {
  for (const path of introductionSources) {
    const text = source(path)
    assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie|cookies\(\)|analytics|track\(|gtag|sendBeacon/i, path)
  }
  // FT-0308: a replay is only a viewing. The dialog itself knows nothing of claims; the replay control never claims, saves or resets.
  assert.doesNotMatch(source('components/introduction/WelcomeIntroduction.tsx'), /introduction-client|claimIntroduction|fetch\(/)
  assert.doesNotMatch(source('components/introduction/ReplayIntroduction.tsx'), /claimIntroduction|finishIntroduction|fetch\(|\/api\/|useRouter/)
  assert.match(source('app/layout.tsx'), /introduction === 'pending' && <IntroductionGate \/>/, 'only a never-offered account mounts the gate')
})

test('the copy describes implemented member features only', async () => {
  const { INTRODUCTION_STEPS } = await import('../../components/introduction/WelcomeIntroduction.tsx')
  const copy = INTRODUCTION_STEPS.map((s) => [s.title, s.description, ...s.points.flatMap((p) => [p.title, p.text])].join(' ')).join(' ')
  assert.doesNotMatch(copy, /\bAI\b|artificial|assistant|journal|administrat|admin|subscri|quiet hours|changes to shows|every record|all of your|migrated|imported|rebuilt|new design/i)
  // Named features exist under these names in the application.
  for (const [said, path, implemented] of [
    [/Going, Maybe or Not going/, 'lib/rsvp-display.ts', /'going' \| 'maybe' \| 'not_going'/],
    [/I went/, 'components/ShowRsvp.tsx', /I went/],
    [/Artists Seen/, 'components/ArtistsSeen.tsx', /Artists Seen/],
    [/ticket as secured or not yet/, 'lib/tickets.ts', /secured: 'Ticket secured', not_yet: 'Ticket not yet secured'/],
    [/groups and members/, 'lib/global-search.ts', /series: Array[\s\S]*members: Array/],
    [/Calendar to browse by month or week/, 'components/home/AlsoComingUp.tsx', /\/shows\?view=calendar/],
    [/month or week/, 'components/ShowCalendar.tsx', /ShowCalendarWeek/],
    [/guest count/, 'components/GuestQuestion.tsx', /Bringing any guests/],
    [/artists and sets you actually saw/, 'components/ArtistsSeen.tsx', /the rows are sets, not artists/],
    [/tab for it appears in the navigation[\s\S]*who’s going[\s\S]*schedule[\s\S]*checklist[\s\S]*how to get there/, 'components/companion/ConcertDay.tsx', /Who’s going[\s\S]*Schedule[\s\S]*Checklist[\s\S]*Getting there/],
    [/Notifications keeps badges you earn, show changes and reminders/, 'components/AccountMenu.tsx', /Notifications/],
    [/badges you earn/, 'lib/notifications/categories.ts', /id: 'achievements'[\s\S]*status: 'active'/],
    [/which sets you saw/, 'lib/notifications/categories.ts', /say which sets you saw/],
        [/how many you’ve been to together/, 'components/MemberProfileView.tsx', /together/],
    [/Settings, in your account menu/, 'components/AccountMenu.tsx', /href="\/profile\/settings"/],
        [/Replay the tour/, 'components/introduction/ReplayIntroduction.tsx', /Replay the tour/],
    [/tours and festivals/, 'lib/series.ts', /tour: 'Tour', festival: 'Festival'/],
    [/My Shows[\s\S]*Merch[\s\S]*Badges[\s\S]*Recap/, 'components/ProfileTabs.tsx', /'My Shows'[\s\S]*'Badges'[\s\S]*'Recap'[\s\S]*'Merch'/],
    [/hidden until you choose to reveal it/, 'app/profile/ProfilePage.tsx', /Spending is concealed by default/],
    [/All time/, 'components/recap/RecapAllTime.tsx', /All time/],
  ]) {
    assert.match(copy, said, `the copy says ${said}`)
    assert.match(source(path), implemented, `${said} is implemented (${path})`)
  }
})

// ---- The optional preference controls (FT-0328) -----------------------------------------------------------------------------

test('the preference controls show the current values and write only when the member changes one; skipping and finishing write nothing', async (t) => {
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
      return createElement(WelcomeIntroduction, { open, initialStep: 2, onClose: () => setOpen(false) })
    }
    await render(createElement(Harness))
    assert.match(dialog().textContent, /Concert Day, Festival Mode and notifications/)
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

    await click('Continue')
    await click('Continue')
    assert.match(dialog().textContent, /Your collection, Recap and privacy/)
    assert.match(dialog().textContent, /Your name on show artwork and Discord reminders/, 'the name preference explains both artwork and Discord')
    assert.match(dialog().textContent, /Hidden by default|Always shown/, 'the spending preference shows its current choice')
    assert.equal(writes.length, 1, 'opening the privacy step writes nothing')
    await click('Continue')
    assert.match(dialog().textContent, /Install the app and finish/)
    assert.equal(doc.querySelector('[role="dialog"] button[type="button"]') !== null, true)
    await click('Get started')
    assert.equal(writes.length, 1, 'finishing writes nothing beyond the one change the member made')
    assert.ok(reads.includes('/api/profile/attendance-name-sharing') && reads.includes('/api/profile/expense-visibility'))
  })
})
