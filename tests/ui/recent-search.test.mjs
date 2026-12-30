// Recently viewed pages in the global search: at most five, newest first, one per page, per account, clearable, and validated on read.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const react = import.meta.resolve('react') // before the hooks: inside them this would resolve through itself
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
      'next/image': `import image from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)}; export default image.default`,
      'next/navigation': 'export const usePathname = () => "/"',
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const lib = await import('../../lib/recent-search.ts')
const { createRoot } = await import('react-dom/client')

const item = (type, n, over = {}) => ({ type, id: `id-${n}`, name: `Name ${n}`, context: 'ctx', imageUrl: null, href: `/${type}/slug-${n}`, ...over })

test('the list keeps five, newest first, and a page opened again moves to the front once', () => {
  let list = []
  for (let n = 1; n <= 7; n += 1) list = lib.pushRecent(list, item('shows', n))
  assert.deepEqual(list.map((entry) => entry.id), ['id-7', 'id-6', 'id-5', 'id-4', 'id-3'])
  list = lib.pushRecent(list, item('shows', 4, { name: 'Renamed' }))
  assert.deepEqual(list.map((entry) => entry.id), ['id-4', 'id-7', 'id-6', 'id-5', 'id-3'])
  assert.equal(list[0].name, 'Renamed')
  // The same id under another kind is another page.
  assert.equal(lib.pushRecent(list, item('venues', 4)).length, 5)
  assert.equal(lib.pushRecent(list, item('venues', 4))[0].type, 'venues')
})

test('what is read back is validated: wrong kinds, foreign addresses, bad images and junk are dropped', () => {
  const raw = JSON.stringify([
    item('shows', 1),
    item('shows', 2, { href: 'https://evil.example/shows/x' }),
    item('shows', 3, { href: '/artists/slug-3' }),
    item('artists', 4, { imageUrl: 'https://evil.example/a.png' }),
    { type: 'members', id: 'm', name: 'N', context: '', imageUrl: null, href: '/member/x' },
    'junk', null, 7,
  ])
  const list = lib.parseRecent(raw)
  assert.deepEqual(list.map((entry) => entry.id), ['id-1', 'id-4'])
  assert.equal(list[1].imageUrl, null, 'an untrusted image host is not kept')
  for (const bad of [null, '', 'not json', '{}', '"x"']) assert.deepEqual(lib.parseRecent(bad), [])
})

test('each account has its own key, and sign-out removes the shared prefix', () => {
  assert.notEqual(lib.recentStorageKey('a'), lib.recentStorageKey('b'))
  assert.ok(lib.recentStorageKey('a').startsWith(lib.RECENT_KEY_PREFIX))
  const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  // The account menu and Settings both sign out through the shared path (FT-0354), which clears the list.
  assert.match(source('lib/member-session.ts'), /clearAllRecentlyViewed\(\)/)
  assert.match(source('lib/sign-out-client.ts'), /forgetMember\(\)/)
  for (const file of ['components/ShowDetail.tsx', 'components/ArtistDetail.tsx', 'components/VenueDetail.tsx']) assert.match(source(file), /useRecordRecentlyViewed\(/, file)
})

test('the search shows only this account\'s recent pages when the field is empty, and Clear removes only this account\'s list', async () => {
  const env = installDom({ html: '<div id="root"></div>' })
  const { window } = env
  window.localStorage.setItem(lib.recentStorageKey('mine'), JSON.stringify([item('shows', 1, { name: 'My Show' }), item('artists', 2, { name: 'My Artist' })]))
  window.localStorage.setItem(lib.recentStorageKey('theirs'), JSON.stringify([item('venues', 3, { name: 'Their Venue' })]))
  const { RecentlyViewedProvider } = await import('../../components/search/RecentlyViewed.tsx')
  const { SearchPanel } = await import('../../components/GlobalSearch.tsx')
  const root = createRoot(window.document.getElementById('root'))
  await act(async () => { root.render(createElement(RecentlyViewedProvider, { accountId: 'mine' }, createElement(SearchPanel, { load: async () => [] }))) })
  const text = () => window.document.body.textContent
  assert.match(text(), /Recently viewed/)
  assert.match(text(), /My Show/)
  assert.match(text(), /My Artist/)
  assert.doesNotMatch(text(), /Their Venue/)
  const clear = [...window.document.querySelectorAll('button')].find((button) => /^Clear/.test(button.textContent))
  await act(async () => { clear.click() })
  assert.doesNotMatch(text(), /My Show/)
  assert.equal(window.localStorage.getItem(lib.recentStorageKey('mine')), null)
  assert.ok(window.localStorage.getItem(lib.recentStorageKey('theirs')))
  await act(async () => { root.unmount() })
  env.restore?.()
})
