// Shared harness for the route-level rendering suites (route-*.test.mjs).
//
// Renders the actual client pages in jsdom with a stubbed fetch, so every state is reached through the page's own data
// loading rather than a hand-built component. No network and no Supabase are used. Importing this module registers the
// module-loader hooks (stubs for Next.js and server-only modules, TypeScript transpilation) for the importing test file;
// each suite is its own process, so the hooks never cross suites. Only helpers that more than one suite uses live here.
import assert from 'node:assert/strict'
import { dynamicStub } from './dynamic-stub.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { transpileTsx, stubResolution } from '../app/tsx-loader.mjs'

export const root = new URL('../../../', import.meta.url)

const reactUrl = JSON.stringify(import.meta.resolve('react')) // data: stubs cannot resolve bare specifiers

const stubs = {
  'server-only': '',
  'next/navigation': `
    import { useSyncExternalStore } from ${reactUrl}
    const follow = (path) => { if (window.location.pathname.startsWith('/profile/settings') && path.startsWith('/profile/settings')) window.history.pushState(null, '', path) };
    const router = { push(path) { (globalThis.routeStatesPushed ??= []).push(path); follow(path) }, replace(path) { (globalThis.routeStatesReplaced ??= []).push(path); follow(path) }, refresh() { globalThis.routeStatesRefreshed = (globalThis.routeStatesRefreshed ?? 0) + 1 }, back() {}, prefetch(path, options) { (globalThis.routeStatesPrefetched ??= []).push([path, options?.kind]) } } // stable, like Next's: pages list it as an effect dependency
    export const useRouter = () => router
    export const unstable_rethrow = (error) => { if (String(error?.digest).startsWith('NEXT_REDIRECT')) throw error }
    export const usePathname = () => useSyncExternalStore(subscribe, () => globalThis.routeStatesPath ?? window.location.pathname, () => globalThis.window?.location.pathname ?? '/')
    // Like Next's app router (next/dist/client/components/app-router.js): every history entry it owns carries __NA; a
    // pushState or replaceState whose data carries __NA or _N is taken for the router's own write and does NOT update
    // the query string it hands out; any other write, and Back or Forward, does.
    const install = () => {
      if (window.routerSearch !== undefined) return
      window.routerSearch = window.location.search
      window.History.prototype.replaceState.call(window.history, { ...window.history.state, __NA: true }, '')
      window.addEventListener('popstate', () => { window.routerSearch = window.location.search })
      for (const method of ['pushState', 'replaceState']) {
        const native = window.History.prototype[method]
        window.history[method] = function (data, unused, url) {
          if (data?.__NA || data?._N) return native.call(this, data, unused, url)
          native.call(this, { ...data, __NA: true }, unused, url)
          window.dispatchEvent(new window.Event('popstate'))
        }
      }
    }
    const subscribe = (change) => {
      install()
      window.addEventListener('popstate', change)
      return () => window.removeEventListener('popstate', change)
    }
    export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => globalThis.routeStatesSearch ?? window.routerSearch ?? window.location.search, () => globalThis.routeStatesSearch ?? ''))
    export const redirect = (path) => { throw new Error('redirect:' + path) }`,
  '@/components/PressLink': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, prefetch, onNavigate, onClick, ...rest }) {
      const click = (event) => {
        onClick?.(event)
        if (event.defaultPrevented || !onNavigate) return
        event.preventDefault()
        onNavigate({ preventDefault() {} })
      }
      return createElement('a', { href: String(href), onClick: click, ...rest }, children)
    }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt, onError }) { return createElement('img', { src: String(src), alt, onError }) }`,
  'next/dynamic': dynamicStub(reactUrl),
  // The bundler turns these into font files; here the name is enough.
  'next/font/google': 'const font = (family) => () => ({ className: "", variable: "", style: { fontFamily: family } }); export const Barlow_Condensed = font("Barlow Condensed"), Zilla_Slab = font("Zilla Slab"), Anton = font("Anton"), Archivo = font("Archivo"), Courier_Prime = font("Courier Prime"), Covered_By_Your_Grace = font("Covered By Your Grace"), DM_Mono = font("DM Mono"), Instrument_Serif = font("Instrument Serif"), Newsreader = font("Newsreader"), Reenie_Beanie = font("Reenie Beanie"), Syne = font("Syne"), B612_Mono = font("B612 Mono"), Sacramento = font("Sacramento")',
  '@/components/ui/toast': 'const showToast = (toast) => { (globalThis.routeStatesToasts ??= []).push(toast) }; export const useToast = () => ({ showToast })',
  '@/components/PWAFeatures': 'export const PWAFeatures = () => null',
  '@/app/auth/actions': 'export const signOut = async () => globalThis.routeSignOut?.()',
  // Only the Registration Settings server-render test uses these.
  '@/lib/admin': 'const ask = async () => ({ access: { administrator: true, permissions: [] }, ...(globalThis.routeStatesAccess ?? { ok: true, userId: "fixture-admin" }) }); export const isAdministrator = async () => false; export const requireAdmin = ask, requirePermission = ask',
  // The reset page reads the isolated recovery session, not the ordinary one (AUTH-D02).
  '@/lib/supabase/link-session': 'export const getRecoverySession = async () => ({ user: globalThis.routeStatesRecovery ?? null })\nexport const createLinkOnlyClient = () => ({ auth: {} })',
  // A server component: the browser suites render what is inside it, which then reads its data itself (tests/ui/page-answers.test.mjs covers given answers).
  '@/lib/page-answers.server': 'export const PageAnswers = ({ children }) => children',
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'const supabase = { rpc: async (name, args) => globalThis.routeStatesRpc(name, args) }; export const getAuthenticatedUser = async () => ({ supabase, user: globalThis.routeStatesUser ?? null }); export const createSupabaseServerClient = async () => supabase; export const readAsMember = async () => ({ supabase, user: null })',
}

const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/')

const withExtension = (url) => {
  for (const extension of ['.tsx', '.ts', '.mjs', '.js', '/index.tsx', '/index.ts']) {
    if (existsSync(fileURLToPath(url + extension))) return url + extension
  }
  return url
}

registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    // The authentication form's server actions: only their identity matters when it renders, unless a test answers for one.
    if (specifier === './actions' && /\/app\/auth\/(?:AuthForm|ResendEmail|EnterCode)\.tsx$/.test(context.parentURL ?? '')) {
      return stubResolution({ actions: 'const answer = (name) => async (_, form) => globalThis.routeAuthActions?.[name]?.(form) ?? ""; export const forgotPassword = answer("forgotPassword"), login = answer("login"), resetPassword = answer("resetPassword"), cancelRecovery = answer("cancelRecovery"), signup = answer("signup"), startOAuth = answer("startOAuth"), resendEmail = answer("resendEmail"), confirmSignupCode = answer("confirmSignupCode"), resetWithCode = answer("resetWithCode")' }, 'actions')
    }
    // The setup forms' server actions, the same way.
    if (specifier === './actions' && /\/app\/auth\/(?:setup-profile|username)\/[A-Z]\w*\.tsx$/.test(context.parentURL ?? '')) {
      return stubResolution({ actions: 'const answer = (name) => async (_, form) => globalThis.routeAuthActions?.[name]?.(form) ?? ""; export const saveProfile = answer("saveProfile"), claimUsername = answer("claimUsername")' }, 'actions')
    }
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL && inRepo(context.parentURL) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(/^next\/(server|headers)$/.test(specifier) ? `${specifier}.js` : specifier, context)
  },
  load(url, context, next) {
    // A component may read a repository JSON file (the version in package.json); the bundler handles it, so the harness does too.
    if (inRepo(url) && url.endsWith('.json')) {
      const data = JSON.parse(readFileSync(fileURLToPath(url), 'utf8'))
      const named = Object.keys(data).filter((key) => /^[A-Za-z_$][\w$]*$/.test(key) && !/^(?:private|public|package|interface|implements|protected|static|let|yield|await|enum|default|class|const|export|import|new|null|true|false|this|var|void|with|function|return|delete|in|of|if|do|for|try|case|else|switch|typeof|throw|super|while|break|catch|finally|continue|debugger|extends|instanceof)$/.test(key)).map((key) => `export const ${key} = data[${JSON.stringify(key)}]`)
      return { format: 'module', shortCircuit: true, source: `const data = ${JSON.stringify(data)}\nexport default data\n${named.join('\n')}\n` }
    }
    if (!inRepo(url) || !/[.]tsx?$/.test(url)) return next(url, context)
    return transpileTsx(url, { es2022: true })
  },
})

export const profile = { id: 'fixture-member', display_name: 'Fixture Member', avatar_url: null, is_admin: false }

export const json = (body, status = 200) => Response.json(body, { status })

export const pending = () => new Promise(() => {})

/** Mounts a page in jsdom; `routes` maps a pathname to a handler (given the request init and URL) returning a Response (or a pending promise); `storage` seeds localStorage before the first render. */
export async function mount(t, loadPage, routes, run, storage = {}, viewportWidth = 390) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  const { window } = dom
  window.HTMLElement.prototype.scrollIntoView ??= () => {}
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value)
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
  const mediaListeners = new Set()
  const globals = {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, NodeFilter: window.NodeFilter,
    IS_REACT_ACT_ENVIRONMENT: true, getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    matchMedia: (query) => ({
      get matches() { const width = /^\(min-width: (560|760|960)px\)$/.exec(query)?.[1]; return width !== undefined && viewportWidth >= Number(width) },
      addEventListener(_event, listener) { mediaListeners.add(listener) },
      removeEventListener(_event, listener) { mediaListeners.delete(listener) },
      addListener(listener) { mediaListeners.add(listener) },
      removeListener(listener) { mediaListeners.delete(listener) },
    }),
    IntersectionObserver: Observer, ResizeObserver: Observer, MutationObserver: window.MutationObserver,
    localStorage: window.localStorage, sessionStorage: window.sessionStorage, CustomEvent: window.CustomEvent, Event: window.Event,
  }
  const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  window.matchMedia = globals.matchMedia

  const requests = []
  const quiet = console.error
  console.error = () => {}
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push(url.pathname)
    const handler = routes[url.pathname]
    if (!handler) return url.pathname === '/api/profile' ? json(profile) : json({})
    return handler instanceof Response ? handler.clone() : handler(init, url)
  })

  const { createRoot } = await import('react-dom/client')
  const Page = (await loadPage()).default ?? (await loadPage())
  const container = window.document.getElementById('root')
  const reactRoot = createRoot(container)
  const dispose = async () => {
    await act(() => reactRoot.unmount())
    console.error = quiet
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    window.close()
  }
  const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)) }) }
  /** Settles until `check` holds: a long list draws its first screen at once and the rest straight after (use-progressive-reveal.ts). */
  const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await settle() }
  try {
    await act(async () => { reactRoot.render(createElement(Page)) })
    await settle()
    return await run({
    container, requests, settle, until, window,
    text: () => container.textContent.replace(/\s+/g, ' '),
    has: (selector) => container.querySelector(selector) !== null,
    async resize(width) {
      await act(async () => {
        viewportWidth = width
        for (const listener of [...mediaListeners]) listener()
      })
      await settle()
    },
    async click(label) {
      const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label)
      assert.ok(button, `no "${label}" button in: ${container.textContent.replace(/\s+/g, ' ').slice(0, 300)}`)
      await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
      await settle()
    },
    })
  } finally {
    await dispose()
  }
}

export const failure = () => json({ error: 'Internal server error' }, 500)

export const page = (path) => () => import(new URL(path, root).href)
/** A page as it is while everything is on except `off`. Without this a page has what members always had, and nothing that is given out one by one. */
export const withFeatures = (loadPage, off = []) => async () => {
  const [{ default: Page }, { FeatureVisibilityProvider }] = [await loadPage(), await import(new URL('components/features/FeatureVisibility.tsx', root).href)]
  return { default: () => createElement(FeatureVisibilityProvider, { initial: {}, off }, createElement(Page)) }
}

export const alertText = (view) => view.container.querySelector('[role="alert"]')?.textContent ?? ''

export const none = { shows: [], pagination: { hasNext: false } }

/** Selects a Radix tab (Radix activates on mouse down). */
export const selectTab = async (view, name, within = view.container) => {
  const trigger = [...within.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.trim() === name)
  assert.ok(trigger, `no "${name}" tab`)
  const { act } = await import('react')
  await act(async () => { trigger.dispatchEvent(new view.window.MouseEvent('mousedown', { bubbles: true, button: 0 })) })
  await view.settle()
}

export const selectedTab = (view, within = view.container) => within.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim()

export const SERIES_A = { id: '30000000-0000-4000-8000-00000000000a', name: 'Winter Tour', type: 'tour', description: null, artwork_url: null }

export const listShow = (id, title, day, extra = {}) => ({
  id, title, date_time: `2099-01-${day}T01:00:00Z`, time_local: '20:00', city: 'Boston', venue: 'Hall', myStatus: null,
  rsvps: { going: [], maybe: [], not_going: [] }, ...extra,
})

export const upcomingFixture = [
  listShow('10000000-0000-4000-8000-000000000a01', 'Night One', '10', { series_id: SERIES_A.id, series: SERIES_A }),
  listShow('10000000-0000-4000-8000-000000000a02', 'Loose Show', '11'),
  listShow('10000000-0000-4000-8000-000000000a03', 'Night Two', '12', { series_id: SERIES_A.id, series: SERIES_A }),
]

export const cards = (view) => [...view.container.querySelectorAll('article.show-row')].map((card) => card.querySelector('.show-title')?.textContent.replace('Past', '').trim())

export const shows = { '/api/shows/upcoming': json(upcomingFixture), '/api/shows/past': json(none) }

/** `props`: what the server page hands to the component, such as what this person may do. */
export function adminPage(path, registrationSearch = '?tab=invitations', props = {}) {
  return async () => {
    const id = path.includes('/registration/') ? 'registration' : path.includes('/audit/') ? 'audit-log' : 'secret-badges'
    const { settingsHref, registrationTabFromSearch } = await import(new URL('lib/settings-sections.ts', root).href)
    window.history.replaceState(null, '', settingsHref(id) + (id === 'registration' ? registrationSearch : ''))
    const Workspace = (await page('components/settings/SettingsWorkspace.tsx')()).default
    if (id === 'registration') {
      const { RegistrationMembersTabs } = await import(new URL(path, root).href)
      const { useSearchParams } = await import('next/navigation')
      function Content() {
        const tab = registrationTabFromSearch(Object.fromEntries(useSearchParams()))
        return createElement(RegistrationMembersTabs, { tab, memberCount: 3, policy: 'Registration mode options', members: 'Member directory' })
      }
      return { default: () => createElement(Workspace, null, createElement(Content)) }
    }
    const Content = (await page(path)()).default
    return { default: () => createElement(Workspace, null, createElement(Content, props)) }
  }
}

export const memberProfile = { ...profile, username: 'fixture', bio: 'Synthetic bio.' }
/** A member who may administer one thing (V2.3.6): not an administrator. */
export const delegateProfile = (...permissions) => ({ ...memberProfile, permissions })

export const adminProfile = { ...memberProfile, is_admin: true }

export async function type(view, field, value) {
  const prototype = field.tagName === 'TEXTAREA' ? view.window.HTMLTextAreaElement.prototype : view.window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
  await act(async () => {
    setter.call(field, value)
    field.dispatchEvent(new view.window.Event('input', { bubbles: true }))
  })
}
